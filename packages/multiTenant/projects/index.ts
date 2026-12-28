import { randomUUID } from "node:crypto";
import { dirname, relative, resolve } from "node:path";
import { z } from "zod";
import { lstat, mkdir, readdir, realpathAfterStat, rename, rm } from "@toonflow/file";
import { isDuplicate, useAccounts, userIdSchema } from "@toonflow/multi-tenant-scaffold";
import { openProjectStore } from "./tables";
import type { ListProjectOptions, ProjectRecord } from "./tables";

export type { ListProjectOptions } from "./tables";

// 项目登记管归属、名称与回收站。成员的工作区与可单独停用的后台管理共用这份登记。
// 表、查询和迁移在 tables.ts。项目文件夹是「项目存储位置/账号编号/项目名」：存储位置由宿主通过 root() 告诉这里（本机目录或文件存储里的路径），
// 读写都经 @toonflow/file；所以同一账号下项目名不能重复，改名会连文件夹一起改名。
// 定制时整包替换：保持 createProjects 的参数与返回对象（ProjectService）不变即可。
export const projectIdSchema = z.uuid();
// 项目名就是文件夹名：不能有控制字符和 Windows 文件名里不允许的 \ / : * ? " < > |，不能以点结尾，也不能是 CON、NUL 这类设备名。
export const projectNameSchema = z.string().trim().min(1).max(80)
  .regex(/^[^\u0000-\u001f\u007f\\/:*?"<>|]+$/, "项目名称不能包含 \\ / : * ? \" < > | 这些字符")
  .refine(value => !value.endsWith("."), "项目名称不能以点结尾")
  .refine(value => !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(value), "项目名称不能使用系统保留的名称");
export const projectListSchema = z.object({
  search: z.string().trim().max(80),
  status: z.enum(["all", "active", "deleted"]),
  page: z.number().int().min(1).max(100000000),
  pageSize: z.number().int().min(1).max(100),
});
// 历史迁移同时创建了工作区和个人配额表。即使只安装空间管理，也须登记这份原始数据结构。
export async function prepareProjectSchema(dataDirectory: string) {
  await openProjectStore(dataDirectory);
}

export type ProjectService = ReturnType<typeof createProjects>;
export type ProjectsOptions = {
  /** 项目文件的根位置：每个项目在其下的「账号编号/项目名」文件夹里。 */
  root(): string;
  canUseSharedProject?(userId: string, ownerUserId: string, sharingId: string, transaction?: unknown): Promise<boolean>;
  /** 彻底删除项目时，删完项目文件、移除登记之前调用，清理宿主自己存放的项目数据（例如生成任务记录）。 */
  purgeData?(projectId: string): Promise<void>;
  /**
   * 改名要搬文件夹、移入回收站后成员就看不到、彻底删除要删文件夹，这三处之前调用：项目里还有正在进行、会往文件夹里写的工作（生成、对话）时报错，由宿主判断。
   * action 区分是改名、移入回收站还是彻底删除，用来给出对应的说明。
   */
  assertIdle?(project: { id: string; directory: string }, action: "rename" | "trash" | "purge"): Promise<void>;
};

// 后台项目管理只供管理员使用，成员工作区的访问规则由宿主独立登记。
const access = { public: [], shared: [], user: [], unaudited: [] };

function fail(message: string, status: number): never { throw Object.assign(new Error(message), { status }); }
const notFound = () => fail("项目不存在或已删除", 404);
const nameTaken = () => fail("已有同名项目，请换一个名称", 409);
// 比较项目名用的键：不分大小写，不分全角半角，避免不分大小写的磁盘上两个项目落到同一个文件夹。
const nameKey = (name: string) => name.normalize("NFKC").toLowerCase();
const exists = (path: string) => lstat(path).then(() => true, (error: NodeJS.ErrnoException) => {
  if (error.code === "ENOENT") return false;
  throw error;
});

export function createProjects(dataDirectory: string, options: ProjectsOptions) {
  const database = () => openProjectStore(dataDirectory);
  // 账号是否存在与角色、账号名、按账号名搜索，都从基座的账号目录取。
  const accounts = useAccounts(dataDirectory).directory;
  const location = (project: Pick<ProjectRecord, "ownerUserId" | "name">) => resolve(options.root(), project.ownerUserId, project.name);
  async function accessProject(userId: string, id: string, transaction?: unknown) {
    if (!projectIdSchema.safeParse(id).success) return notFound();
    const project = await (await database())?.getProject(id, transaction);
    if (!project || project.deletedAt) return notFound();
    if (project.ownerUserId !== userId && (!project.sharingId ||
      !await options.canUseSharedProject?.(userId, project.ownerUserId, project.sharingId, transaction))) return notFound();
    if (project.transferUntil > Date.now()) fail("项目正在变更，请稍后重试", 409);
    return project;
  }
  async function list(userId: string) {
    const db = await database();
    return db ? (await db.listProjects(userId)).map(({ id, name, createdAt, updatedAt }) => ({ id, name, createdAt, updatedAt })) : [];
  }
  // 素材库和项目的账号目录分开，项目改名或共享都不会影响素材库。统计空间时不创建目录。
  async function assetDirectory(userId: string, create: false): Promise<string | undefined>;
  async function assetDirectory(userId: string): Promise<string>;
  async function assetDirectory(userId: string, create = true) {
    const root = options.root();
    const directory = resolve(root, "personalAssets", userIdSchema.parse(userId));
    // 云端项目根可能尚未建立。逐层核对真实目录，避免沿链接创建或扫描其他账号的文件。
    for (const path of [root, dirname(directory), directory]) {
      let info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
      if (!info) {
        if (!create) return;
        await mkdir(path, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "EEXIST") throw error;
        });
        info = await lstat(path);
      }
      if (!info.isDirectory() || relative(path, await realpathAfterStat(path))) fail("个人素材库目录无效", 403);
    }
    return directory;
  }
  // 用量包含本人正常项目和个人素材库，团队共享项目仍由项目所有者承担。
  async function directories(userId: string) {
    const db = await database();
    if (!db) return [];
    const paths = (await db.listProjects(userId)).map(location);
    const assets = await assetDirectory(userId, false);
    if (assets) paths.push(assets);
    return paths;
  }
  // 在这个账号的目录下建项目文件夹：名称已被占用（登记里有，或磁盘上已有同名文件夹）时依次试“名称 2”“名称 3”……
  // 只建文件夹不登记：新建项目紧接着登记，克隆写完文件才登记。
  async function prepareFolder(userId: string, preferred = "未命名项目", signal?: AbortSignal) {
    const db = await database() ?? fail("请先设置超级管理员账号", 409);
    if (!await accounts.find(userId)) fail("账号不存在", 404);
    const base = projectNameSchema.parse(preferred);
    const parent = resolve(options.root(), userId);
    signal?.throwIfAborted();
    await mkdir(parent, { recursive: true, mode: 0o700 });
    return db.withFolderLease(userId, async verify => {
      // 导入和克隆写完才登记。已建目录也按同一规则占名，不必持有租约等待整个项目写完。
      const taken = await db.nameKeys(userId);
      for (const entry of await readdir(parent)) taken.add(nameKey(entry));
      // ACT: 最多试 1000 个编号；同一账号下同名的项目比这还多时报错，需要换个名称。
      for (let index = 1; index <= 1000; index++) {
        const suffix = index === 1 ? "" : ` ${index}`;
        const name = projectNameSchema.safeParse(`${base.slice(0, 80 - suffix.length)}${suffix}`);
        if (!name.success || taken.has(nameKey(name.data))) continue;
        const directory = resolve(parent, name.data);
        await verify();
        signal?.throwIfAborted();
        try { await mkdir(directory, { mode: 0o700 }); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
          throw error;
        }
        return { name: name.data, directory };
      }
      return nameTaken();
    }, { signal });
  }
  // 把已经建好文件夹的项目登记到这个账号名下。
  async function register(userId: string, id: string, name: string, verify?: (transaction: unknown) => Promise<void>) {
    const now = Date.now();
    const value = projectNameSchema.parse(name);
    const project = { id: projectIdSchema.parse(id), ownerUserId: userId, name: value, nameKey: nameKey(value), createdAt: now, updatedAt: now };
    const db = await database() ?? fail("请先设置超级管理员账号", 409);
    try { await db.createProject(project, verify); }
    catch (error) {
      if (isDuplicate(error)) nameTaken();
      throw error;
    }
    return { id: project.id, name: project.name, createdAt: project.createdAt, updatedAt: project.updatedAt };
  }
  return {
    name: "projects",
    access,
    /** 启动时调用：把本模块的表升级到最新；还没有数据源时什么都不做。 */
    async prepare() { await database(); },
    list,
    directories,
    assetDirectory,
    async withAssetLease<T>(userId: string, change: (verify: () => Promise<void>) => Promise<T>) {
      const db = await database() ?? fail("个人素材库暂不可用", 503);
      // 复用目录租约表，单独用 36 位的素材库键，避免与先占用配额再建目录的项目导入互相等待。
      const key = "lib:" + userIdSchema.parse(userId).replaceAll("-", "");
      return db.withFolderLease(key, change);
    },
    /** 按编号取登记；编号无效或不存在时返回 undefined。归属与回收站由调用方核对。 */
    async get(id: string) {
      if (!projectIdSchema.safeParse(id).success) return undefined;
      return (await database())?.getProject(id);
    },
    location,
    accessProject,
    async sharedProjects(userId: string, ownerUserId: string, sharingId: string | null) {
      return (await database() ?? notFound()).sharedProjects(userId, ownerUserId, sharingId);
    },
    async setSharing(ownerUserId: string, id: string, shared: boolean, verify: (trx: unknown) => Promise<string>) {
      await (await database() ?? notFound()).setSharing(ownerUserId, projectIdSchema.parse(id), shared, verify);
    },
    async payer(userId: string, id: string) {
      const project = await accessProject(userId, id);
      return {
        async verifyPayer(transaction: unknown) {
          const current = await accessProject(userId, id, transaction);
          if (current.ownerVersion !== project.ownerVersion) fail("项目已变更，请重新打开", 409);
          // 账务用实际发起人核对成员累计限额，不能把队长当成操作人。
          return { userId, projectId: id };
        },
      };
    },
    async verifyWrite(transaction: unknown, userId: string, projectId: string, directory?: string) {
      const project = await accessProject(userId, projectId, transaction);
      // 转码期间项目可能已改名，原目录也可能已分配给另一个项目。
      if (directory && location(project) !== directory) fail("项目已变更，请重新打开", 409);
    },
    /** 克隆用：先建好文件夹（名称被占用时自动加编号），写完文件再 register。 */
    prepareFolder,
    register,
    /** 新建项目：没给名称时叫“未命名项目”，被占用时自动加编号。 */
    async create(userId: string, name?: string) {
      const folder = await prepareFolder(userId, name);
      return register(userId, randomUUID(), folder.name);
    },
    // 改名从检查目标到更新登记或回搬，都与建目录共用账号租约。
    async rename(userId: string, id: string, name: string) {
      const projectId = projectIdSchema.parse(id);
      const value = projectNameSchema.parse(name);
      const db = await database() ?? notFound();
      const project = await db.getProject(projectId);
      if (!project || project.ownerUserId !== userId || project.deletedAt) return notFound();
      if (value === project.name) return { id: projectId, name: value };
      const from = location(project);
      const key = nameKey(value);
      const parent = resolve(options.root(), userId);
      const to = resolve(parent, value);
      const token = randomUUID();
      if (!await db.freeze(project, token)) fail("项目正在变更，请稍后重试", 409);
      let completed = false;
      try {
        await db.withFolderLease(userId, async verify => {
          // 只改大小写时允许命中自己的原目录，不能覆盖另一个同名目录。
          if (key !== project.nameKey && ((await db.nameKeys(userId)).has(key) || await exists(to))) nameTaken();
          if ((await readdir(parent)).some(entry => entry !== project.name && nameKey(entry) === key)) nameTaken();
          await options.assertIdle?.({ id: projectId, directory: from }, "rename");
          await verify();
          await rename(from, to).catch((error: NodeJS.ErrnoException) => error.code === "ENOENT" ? notFound() : Promise.reject(error));
          try {
            await verify();
            if (!await db.renameProject(projectId, userId, value, key, Date.now(), token)) notFound();
            completed = true;
          } catch (error) {
            // 提交结果不确定或租约易主时不能凭路径回搬其他请求的文件。
            await verify();
            await rename(to, from);
            if (isDuplicate(error)) nameTaken();
            throw error;
          }
        }, { moving: { id: projectId, token } });
      } catch (error) {
        if (!completed) throw error;
        console.error("项目改名已完成，释放目录租约失败", error);
      } finally { if (!completed) await db.unfreeze(projectId, token); }
      return { id: projectId, name: value };
    },
    // 成员删除自己的项目：只是移入回收站，文件原位保留，管理员可以恢复或彻底删除。
    // 项目里还有进行中的生成或对话时先拒绝：移入回收站后成员看不到这个项目，结果却照常写进去、照常扣费。
    async trash(userId: string, id: string) {
      const projectId = projectIdSchema.parse(id);
      const db = await database() ?? notFound();
      const project = await db.getProject(projectId);
      if (!project || project.ownerUserId !== userId || project.deletedAt) return notFound();
      // ACT: 生成那边已在登记为执行中之后、请求上游之前再核对项目（generation.ts 的 beforeSubmit）。剩下的空隙在这里“先检查、后标记”之间：
      // 检查之后才登记、又赶在标记之前核对完的生成会漏过（本进程内约一次数据库更新，跨实例还要加上读任务记录的时间）。
      // 对话的检查排在生成之前，它的空隙还要加上读任务记录的时间。要彻底关上，需改成先标记、再检查、忙时撤回标记。
      await options.assertIdle?.({ id: projectId, directory: location(project) }, "trash");
      if (!await db.setProjectDeleted(projectId, userId, true, Date.now())) notFound();
    },
    // 后台的项目列表：全部账号的项目（含回收站里的）与各自的占用空间。
    async listAll(input: ListProjectOptions, measure?: (directory: string) => Promise<number>) {
      const query = projectListSchema.parse(input);
      const db = await database();
      if (!db) return { items: [], total: 0, page: query.page, pageSize: query.pageSize };
      // 搜索框既可以填项目名也可以填账号名：账号名先向账号模块查出账号编号，再按归属筛选。
      const result = await db.listAllProjects(query, query.search ? await accounts.search(query.search) : []);
      const names = await accounts.names(result.items.map(project => project.ownerUserId));
      const items = [];
      // 单页最多 100 个项目，限制同时遍历的目录数，结果保持数据库顺序。
      for (let i = 0; i < result.items.length; i += 4) {
        items.push(...await Promise.all(result.items.slice(i, i + 4).map(async project => ({
          id: project.id, name: project.name, ownerUserId: project.ownerUserId, ownerName: names.get(project.ownerUserId) ?? "",
          createdAt: project.createdAt, updatedAt: project.updatedAt, deletedAt: project.deletedAt, size: await measure?.(location(project)),
        }))));
      }
      return { items, total: result.total, page: query.page, pageSize: query.pageSize };
    },
    async restore(id: string, verify?: (transaction: unknown) => Promise<void>, owner?: string) {
      const projectId = projectIdSchema.parse(id);
      const db = await database() ?? fail("项目不存在或不在回收站里", 404);
      if (!await db.setProjectDeleted(projectId, owner, false, Date.now(), verify)) fail("项目不存在或不在回收站里", 404);
    },
    // 彻底删除：只对回收站里的项目生效。先删文件和宿主的项目数据，再移除登记；中途失败时登记仍在回收站里，可以重试。
    // 项目里还有进行中的生成或对话时先拒绝，免得它们在文件夹删掉后又把文件夹和任务记录建回来。回收站里的项目打不开，不会再有新的生成或对话。
    async purge(id: string) {
      const projectId = projectIdSchema.parse(id);
      const db = await database();
      const project = db ? await db.getProject(projectId) : undefined;
      if (!db || !project?.deletedAt) fail("项目不存在或不在回收站里", 404);
      const path = location(project);
      await options.assertIdle?.({ id: project.id, directory: path }, "purge");
      await rm(path, { recursive: true, force: true });
      await options.purgeData?.(project.id);
      if (!await db.removeProject(project.id)) fail("项目不存在或不在回收站里", 404);
    },
  };
}
