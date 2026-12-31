import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import { directorySize, isAtomicTemporary, lstat } from "@toonflow/file";
import { useAccounts, userIdSchema } from "@toonflow/multi-tenant-scaffold";
import { openSpaceStore } from "./tables";

// 账号单独设置的空间上限（MB）：null 表示用默认上限，0 表示不限制。
export const storageLimitSchema = z.number().int().min(0).max(1048576).nullable();
// 默认上限（MB）：没有单独设置的账号都用它，0 表示不限制。
export const defaultStorageLimitSchema = z.number().int().min(0).max(1048576);
export const storageLimitListSchema = z.strictObject({ userIds: z.array(z.uuid()).max(100) });

export type SpaceOptions = {
  /** 枚举账号拥有的有效项目和个人素材库，目录归属由工作区判定。 */
  directories(userId: string): Promise<string[]>;
};
export type SpaceService = ReturnType<typeof createSpace>;
// 只有宿主在解析并校验工作区后才能传入这些绝对路径。
type WriteChange = ({ bytes: number } | { source: string }) & { replace?: string };

const access = { public: [], shared: [], user: ["/own/storage"], unaudited: ["/storage/limits"] };
function fail(message: string, status: number): never { throw Object.assign(new Error(message), { status }); }

const directorySizeOf = (path: string) => directorySize(path, name => !isAtomicTemporary(name));
async function fileSize(path: string) {
  const info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return;
    throw error;
  });
  return info?.isFile() ? info.size : 0;
}

export function createSpace(dataDirectory: string, options: SpaceOptions) {
  const database = () => openSpaceStore(dataDirectory);
  const accounts = useAccounts(dataDirectory).directory;
  // 无上限的写入不持有租约。展示和配额都从共享目录取得当前用量，不跨请求复用进程内快照。
  async function usage(userId: string) {
    const paths = await options.directories(userId);
    let bytes = 0;
    for (let i = 0; i < paths.length; i += 4) {
      const sizes = await Promise.all(paths.slice(i, i + 4).map(directorySizeOf));
      for (const size of sizes) bytes += size;
    }
    return bytes;
  }
  // 实际生效的上限：账号单独设置的优先，否则用默认上限；0 表示不限制。
  async function storageLimit(userId: string) {
    const id = userIdSchema.parse(userId);
    const db = await database();
    const [limits, defaultLimit] = await Promise.all([db?.getStorageLimits([id]), db?.getDefaultStorageLimit() ?? 0]);
    const personal = limits?.[0]?.storageLimitMb ?? null;
    return { personal, defaultLimit, effective: personal ?? defaultLimit };
  }
  // 在已知上传、解压或生成结果的实际字节数后、正式落盘前取得写权。调用方在 finally 中结束。
  async function beginWrite(userId: string, change: WriteChange) {
    const id = userIdSchema.parse(userId);
    if (!(await storageLimit(id)).effective) return;
    const db = await database() ?? fail("空间管理暂不可用", 503);
    const token = randomUUID();
    const deadline = Date.now() + 15000;
    const duration = 120000;
    while (!await db.acquire(id, token, Date.now(), Date.now() + duration)) {
      if (Date.now() >= deadline) fail("当前账号的文件正在写入，请稍后重试", 409);
      await wait(40 + Math.floor(Math.random() * 40));
    }
    let lost = false;
    const timer = setInterval(() => {
      void db.renew(id, token, Date.now() + duration).then(ok => { if (!ok) lost = true; }, () => { lost = true; });
    }, duration / 4);
    timer.unref();
    const release = async () => {
      clearInterval(timer);
      await db.renew(id, token, 0);
    };
    try {
      const previous = change.replace ? await fileSize(change.replace) : 0;
      const incoming = "bytes" in change ? change.bytes
        : (await lstat(change.source)).isDirectory() ? await directorySizeOf(change.source) : await fileSize(change.source);
      if (!Number.isSafeInteger(incoming) || incoming < 0) fail("文件大小无效", 400);
      const delta = incoming - previous;
      const used = delta > 0 ? await usage(id) : 0;
      const { effective } = await storageLimit(id);
      if (lost) fail("空间管理暂不可用", 503);
      if (delta > 0 && effective > 0 && used + delta > effective * 1024 * 1024) {
        fail("账号剩余空间不足，请释放项目或素材库空间，或联系管理员", 413);
      }
      return Object.assign(release, { verify: (transaction: unknown) => db.verify(transaction, id, token) });
    } catch (error) {
      await release();
      throw error;
    }
  }
  return {
    name: "space",
    access,
    async prepare() { await database(); },
    beginWrite,
    directorySizeOf,
    storageLimit,
    /** 一批账号的空间上限：默认上限，以及其中单独设置过的账号各自的上限（账号空间列表用）。 */
    async storageLimits(userIds: string[]) {
      const ids = storageLimitListSchema.parse({ userIds }).userIds;
      const db = await database();
      const [limits, defaultLimit] = await Promise.all([db?.getStorageLimits(ids), db?.getDefaultStorageLimit() ?? 0]);
      return { defaultLimit, limits: Object.fromEntries((limits ?? []).map(limit => [limit.userId, limit.storageLimitMb!])) };
    },
    /** 默认上限（MB）：没有单独设置的账号都用它，0 表示不限制。 */
    async defaultStorageLimit() { return { storageLimitMb: await (await database())?.getDefaultStorageLimit() ?? 0 }; },
    // ACT: 只有一个数字，后保存的覆盖先保存的，不做版本校验。
    async setDefaultStorageLimit(limit: number) {
      const value = defaultStorageLimitSchema.parse(limit);
      await (await database() ?? fail("请先设置超级管理员账号", 409)).setDefaultStorageLimit(value);
      return { storageLimitMb: value };
    },
    // limit 为 null 时恢复使用默认上限；只对成员账号生效。
    async setStorageLimit(userId: string, limit: number | null) {
      const id = userIdSchema.parse(userId);
      const value = storageLimitSchema.parse(limit);
      const db = await database() ?? fail("账号不存在", 404);
      if ((await accounts.find(id))?.role !== "user") fail("账号不存在", 404);
      await db.setStorageLimit(id, value);
      return storageLimit(id);
    },
    /** 新建项目、写文件、克隆、发起生成前调用：超过空间上限时拒绝。回收站里的项目不计入。 */
    async assertStorageAvailable(userId: string) {
      const { effective } = await storageLimit(userId);
      if (effective > 0 && await usage(userId) >= effective * 1024 * 1024) fail("账号空间已满，请释放项目或素材库空间，或联系管理员", 413);
    },
    /** 某个成员已用的字节数（不含回收站）与上限；与 setStorageLimit 一样只认成员账号，不存在或不是成员时 404。 */
    async userStorage(userId: string) {
      const id = userIdSchema.parse(userId);
      if ((await accounts.find(id))?.role !== "user") fail("账号不存在", 404);
      const [usedBytes, limit] = await Promise.all([usage(id), storageLimit(id)]);
      return { usedBytes, ...limit };
    },
  };
}
