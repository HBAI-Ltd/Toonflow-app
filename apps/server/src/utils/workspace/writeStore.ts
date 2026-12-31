import { createHash, randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import { isStoragePath, readFile, stat, withFileAccess, writeAtomic } from "@toonflow/file";
import { columnTypes, engine, openModule, type Kysely, type ModuleSchema } from "@toonflow/multi-tenant-scaffold";

// 工作区自身的提交保护。空间策略可选，文件的条件写入和回执不依赖该策略是否安装。
type Tables = {
  multiTenantFileWriter: { userId: string; attempt: string };
  multiTenantFileReceipt: { id: string; request: string; target: string; revision: string; committed: number };
  multiTenantFileTree: { projectId: string; revision: string };
  multiTenantFileIdentity: { target: string; generation: string };
};
const schema: ModuleSchema = {
  name: "fileWrites",
  migrations: dialect => ({
    "0001FileCommit": {
      async up(db) {
        const type = columnTypes(dialect);
        await db.schema.createTable("multiTenantFileWriter")
          .addColumn("userId", type.varchar(36), column => column.primaryKey())
          .addColumn("attempt", type.varchar(36), column => column.notNull())
          .$call(engine(dialect)).execute();
        await db.schema.createTable("multiTenantFileReceipt")
          .addColumn("id", type.varchar(64), column => column.primaryKey())
          .addColumn("request", type.varchar(64), column => column.notNull())
          .addColumn("target", type.varchar(64), column => column.notNull())
          .addColumn("revision", type.varchar(64), column => column.notNull())
          .addColumn("committed", "integer", column => column.notNull())
          .$call(engine(dialect)).execute();
        await db.schema.createIndex("multiTenantFileReceiptTarget")
          .on("multiTenantFileReceipt").columns(["target", "committed"]).execute();
      },
    },
    "0002FileTreeRevision": {
      async up(db) {
        const type = columnTypes(dialect);
        await db.schema.createTable("multiTenantFileTree")
          .addColumn("projectId", type.varchar(36), column => column.primaryKey())
          .addColumn("revision", type.varchar(36), column => column.notNull())
          .$call(engine(dialect)).execute();
      },
    },
    "0003FileIdentity": {
      async up(db) {
        const type = columnTypes(dialect);
        await db.schema.createTable("multiTenantFileIdentity")
          .addColumn("target", type.varchar(64), column => column.primaryKey())
          .addColumn("generation", type.varchar(36), column => column.notNull())
          .$call(engine(dialect)).execute();
      },
    },
  }),
};

let root: string | undefined;
export async function prepareFileWrites(dataDirectory: string) {
  await openModule<Tables>(dataDirectory, schema);
  root = dataDirectory;
}

// 文件提交和协作连接可能在不同实例。每个项目只保留最新标记，不存储文件名或正文。
export async function fileTreeRevisions(projects: string[]) {
  const database = root && await openModule<Tables>(root, schema);
  if (!database || !projects.length) return [];
  return database.db.selectFrom("multiTenantFileTree").selectAll().where("projectId", "in", projects).execute();
}

export type WriteOperation = {
  operationId?: string;
  project: string;
  file: string;
  path: string;
  exclusive: boolean;
  expected?: string;
  identity?: string;
  parentIdentity?: string;
  revision: string;
  // 同一增量在新版本上重算会产生不同的完整文件。幂等按增量认领，已提交时沿用原回执。
  canvas?: { fingerprint: string; error?: unknown; committed?: string };
};
export type WritePermit = ((success: boolean) => Promise<void>) & { verify?(transaction: unknown): Promise<void> };
type VerifyOwner = (transaction: Kysely<Tables>) => Promise<void>;
const hash = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");

// 内容摘要无法区分同名重建。只记录已移走的路径，目录变动一次即可使其所有子项的旧快照失效。
export function identityKey(project: string, file: string, path: string) {
  const name = root ? file : resolve(path);
  const folded = !isStoragePath(path) && (process.platform === "win32" || process.platform === "darwin");
  return hash(JSON.stringify([root ? project : "", folded ? name.toLowerCase() : name]));
}

async function openLocalIdentities() {
  const { default: conf } = await import("@/utils/conf");
  const path = resolve(dirname(conf.path), "workspaceIdentities.json");
  const text = await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return "{}";
    throw error;
  });
  const values = z.record(z.string().regex(/^[a-f0-9]{64}$/), z.uuid()).parse(JSON.parse(text));
  return { path, values };
}

let localStore: ReturnType<typeof openLocalIdentities> | undefined;
function localIdentities() {
  return localStore ??= openLocalIdentities().catch(cause => {
    localStore = undefined;
    throw Object.assign(new Error("无法读取工作区的文件变更记录，未继续操作", { cause }), { status: 503 });
  });
}

export async function withLocalMutation(paths: string[], write: () => Promise<void>) {
  const store = await localIdentities();
  // 单机也可能有重启后自动重连的浏览器。先持久化新标记，再移动文件，移动完成前读者仍拿到旧标记。
  return withFileAccess([store.path + ".lock"], "write", async () => {
    const next = { ...store.values };
    for (const path of paths) next[identityKey("", "", path)] = randomUUID();
    await writeAtomic(store.path, JSON.stringify(next), { mode: 0o600 });
    try {
      await write();
    } catch (error) {
      await writeAtomic(store.path, JSON.stringify(store.values), { mode: 0o600 });
      throw error;
    }
    store.values = next;
  });
}

export async function fileIdentity(project: string, file: string, path: string, transaction?: Kysely<Tables>) {
  const generations: string[] = [];
  if (root) {
    if (!file) return "";
    const db = transaction ?? (await openModule<Tables>(root, schema))?.db;
    if (!db) throw Object.assign(new Error("文件提交记录暂不可用"), { status: 503 });
    const parts = file.split("/");
    const keys = parts.map((_, index) => identityKey(project, parts.slice(0, index + 1).join("/"), path));
    for (let offset = 0; offset < keys.length; offset += 500) {
      const rows = await db.selectFrom("multiTenantFileIdentity").select("generation")
        .where("target", "in", keys.slice(offset, offset + 500)).execute();
      for (const row of rows) generations.push(row.generation);
    }
  } else {
    const { values } = await localIdentities();
    for (let current = path; current !== dirname(current); current = dirname(current)) {
      const generation = values[identityKey(project, file, current)];
      if (generation) generations.push(generation);
    }
  }
  return generations.length ? hash(generations.sort().join(",")) : "";
}

export async function verifyParent(project: string, file: string, path: string, expected: string, db?: Kysely<Tables>) {
  const parent = file.split("/").slice(0, -1).join("/");
  if (await fileIdentity(project, parent, dirname(path), db) !== expected) {
    throw Object.assign(new Error("上级文件夹已变更，请重新选择新建位置"), { status: 409, code: "ESTALE" });
  }
}

export async function verifyIdentity(operation: WriteOperation, db?: Kysely<Tables>) {
  const { project, file, path, expected, identity, parentIdentity } = operation;
  if (parentIdentity !== undefined) await verifyParent(project, file, path, parentIdentity, db);
  if (expected && await fileIdentity(project, file, path, db) !== (identity ?? "")) {
    throw Object.assign(new Error("原文件已移动或被替换，未覆盖当前位置的文件"), { status: 409, code: "ESTALE" });
  }
}

// 同账号最终提交只允许一个实例进入。SQLite 使用 BEGIN IMMEDIATE，MySQL 对同一行的写锁保持到事务结束。
// 上传、下载、转码、空间扫描都在进入前完成。这里的回调只操作文件，不能再从宿主取得第二个数据库连接。
async function serialized<T>(userId: string, action: (db: Kysely<Tables>, mysql: boolean) => Promise<T>) {
  const database = root && await openModule<Tables>(root, schema);
  if (!database) throw Object.assign(new Error("文件提交记录暂不可用"), { status: 503 });
  const { db, mysql } = database;
  let entered = false;
  try {
    return await db.transaction().execute(async trx => {
      const attempt = randomUUID();
      const insert = trx.insertInto("multiTenantFileWriter").values({ userId, attempt });
      await (mysql ? insert.onDuplicateKeyUpdate({ attempt })
        : insert.onConflict(conflict => conflict.column("userId").doUpdateSet({ attempt }))).execute();
      entered = true;
      return action(trx, mysql);
    });
  } catch (cause) {
    const error = cause as { code?: string; status?: number };
    if (error.status || (entered && error.code?.startsWith("E") && !error.code.startsWith("ER_"))) throw cause;
    if (!entered && ["SQLITE_BUSY", "SQLITE_LOCKED", "ER_LOCK_WAIT_TIMEOUT", "ER_LOCK_DEADLOCK"].includes(error.code ?? "")) {
      throw Object.assign(new Error("文件正在使用，请等待操作完成"), { status: 409, code: "EBUSY" });
    }
    throw Object.assign(new Error("暂时无法核对文件提交状态，请使用原操作号重试"), { status: 503 });
  }
}

async function receipt(userId: string, operation: WriteOperation, db: Kysely<Tables>) {
  const { project, file, operationId, expected, exclusive, revision } = operation;
  // 没有身份限制的历史请求仍能认领原回执。显式选择的上级目录即使标记为空，也区别于自动创建目录。
  const scope = operation.parentIdentity !== undefined ? ["parent", operation.parentIdentity] : operation.identity ? ["file", operation.identity] : [];
  const ownerTarget = hash(JSON.stringify([userId, project, file, ...scope]));
  const localWindows = process.platform === "win32" && !isStoragePath(operation.path);
  // 待确认回执只能与同一代文件的落盘内容比对，不能借新建同文文件确认旧操作。
  const generation = expected ? operation.identity : await fileIdentity(project, file, operation.path, db);
  const target = hash(JSON.stringify([project, localWindows ? file.toLowerCase() : file, ...(generation ? [generation] : [])]));
  const id = hash(JSON.stringify([userId, operationId]));
  const request = hash(JSON.stringify(operation.canvas
    ? [ownerTarget, "canvas", operation.canvas.fingerprint]
    : [ownerTarget, expected, exclusive, revision]));
  return { id, request, target, revision, committed: 0 };
}

export class CanvasRevisionConflict extends Error {
  readonly status = 409;
  readonly code = "ECANVASBUSY";
  constructor(readonly source: "disk" | "receipt") { super("画布正在被频繁保存，请稍后重试"); }
}

function checkRevision(operation: WriteOperation, actual?: string) {
  if (!operation.expected || actual === operation.expected) return;
  if (operation.canvas && actual !== undefined) throw new CanvasRevisionConflict("disk");
  throw Object.assign(new Error("文件版本已变化，请重新载入磁盘版本或另存副本"), { status: 409, code: "ESTALE" });
}

async function currentRevision(path: string) {
  try { return hash(await readFile(path)); }
  catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return;
    throw cause;
  }
}

function existingFile(path: string) {
  return stat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
}

// 先持久化意图，再落文件。崩溃留下未确认的意图时，须按同一目标的内容摘要核对，不能直接重写。
// 已确认的回执保留原版本，即使文件后来再次编辑，原操作号重试也不会覆盖新内容。
export function prepareOperation(userId: string, operation: WriteOperation, verify: VerifyOwner) {
  return serialized(userId, async db => {
    await verify(db);
    const row = await receipt(userId, operation, db);
    const existing = operation.operationId && await db.selectFrom("multiTenantFileReceipt").selectAll().where("id", "=", row.id).executeTakeFirst();
    if (existing && existing.request !== row.request) {
      throw Object.assign(new Error("操作号已经用于其他文件或内容"), { status: 409, code: "ESTALE" });
    }
    if (existing && existing.committed === 1) {
      if (operation.canvas) operation.canvas.committed = existing.revision;
      return true;
    }
    await verifyIdentity(operation, db);
    if (existing && existing.target !== row.target) throw Object.assign(new Error("操作目标已变更，请重新打开文件"), { status: 409, code: "ESTALE" });
    const pending = await db.selectFrom("multiTenantFileReceipt").select("revision")
      .where("target", "=", row.target).where("committed", "=", 0).executeTakeFirst();
    const actual = pending || operation.expected ? await currentRevision(operation.path) : undefined;
    if (pending && actual) {
      // 崩溃恢复时只有唯一候选可以认领。多笔相同内容的操作不能互相充当成功回执。
      const matches = await db.selectFrom("multiTenantFileReceipt").select("id")
        .where("target", "=", row.target).where("revision", "=", actual).where("committed", "=", 0).limit(2).execute();
      if (matches.length === 1) {
        const match = matches[0]!;
        await db.updateTable("multiTenantFileReceipt").set({ committed: 1 }).where("id", "=", match.id).execute();
        if (existing && existing.id === match.id) {
          if (operation.canvas) operation.canvas.committed = actual;
          return true;
        }
      }
    }
    if (operation.operationId) {
      if (operation.exclusive && await existingFile(operation.path)) throw Object.assign(new Error("已存在同名文件或目录"), { status: 409, code: "EEXIST" });
      // 重放成功的操作先认回执。真正的字段冲突即使碰上其他提交也不能重新合并。
      if (operation.canvas && "error" in operation.canvas) throw operation.canvas.error;
      checkRevision(operation, actual);
      if (!existing) await db.insertInto("multiTenantFileReceipt").values(row).execute();
      else if (existing.committed !== 0 || existing.revision !== row.revision) {
        await db.updateTable("multiTenantFileReceipt").set({ revision: row.revision, committed: 0 }).where("id", "=", row.id).execute();
      }
    }
    return false;
  });
}

export function commitFile(userId: string, permit: WritePermit | undefined, write: () => Promise<void>, verify?: VerifyOwner,
  { operation, treeProject, replace, moved }: { operation?: WriteOperation; treeProject?: string; replace?: string; moved?: string[] } = {}) {
  return serialized(userId, async (db, mysql) => {
    await verify?.(db);
    await permit?.verify?.(db);
    const row = operation && await receipt(userId, operation, db);
    if (row && operation?.operationId) {
      const saved = await db.selectFrom("multiTenantFileReceipt").selectAll().where("id", "=", row.id).executeTakeFirstOrThrow();
      if (saved.committed === 1) {
        if (operation.canvas) operation.canvas.committed = saved.revision;
        return false;
      }
      if (saved.target !== row.target) throw Object.assign(new Error("操作目标已变更，请重新打开文件"), { status: 409, code: "ESTALE" });
      // 准备与提交之间还经过空间配额检查，必须在项目事务中再次核对磁盘和本次写入意图。
      if (operation.canvas) {
        checkRevision(operation, await currentRevision(operation.path));
        if (saved.committed !== 0 || saved.revision !== row.revision) throw new CanvasRevisionConflict("receipt");
      }
    }
    if (operation) await verifyIdentity(operation, db);
    for (const target of moved ?? []) {
      const generation = randomUUID();
      const insert = db.insertInto("multiTenantFileIdentity").values({ target, generation });
      await (mysql ? insert.onDuplicateKeyUpdate({ generation })
        : insert.onConflict(conflict => conflict.column("target").doUpdateSet({ generation }))).execute();
    }
    // 允许覆盖的写入也可能新建文件，在项目锁内判断。标记随失败回滚，回执重放不重复通知。
    if (treeProject && (!replace || !await existingFile(replace))) {
      const revision = randomUUID();
      const insert = db.insertInto("multiTenantFileTree").values({ projectId: treeProject, revision });
      await (mysql ? insert.onDuplicateKeyUpdate({ revision })
        : insert.onConflict(conflict => conflict.column("projectId").doUpdateSet({ revision }))).execute();
    }
    await write();
    if (row) {
      // 0 待确认，1 已提交，2 已被另一笔提交排除，重试必须重新校验条件。
      // 与获胜回执一起提交，防止下一笔请求把竞争失败的同文操作也判为成功。
      if (operation?.operationId) await db.updateTable("multiTenantFileReceipt").set({ committed: 1 }).where("id", "=", row.id).execute();
      await db.updateTable("multiTenantFileReceipt").set({ committed: 2 })
        .where("target", "=", row.target).where("committed", "=", 0).execute();
    }
    return true;
  });
}
