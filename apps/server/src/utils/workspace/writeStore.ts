import { createHash, randomUUID } from "node:crypto";
import { readFile, stat } from "@toonflow/file";
import { columnTypes, engine, openModule, type Kysely, type ModuleSchema } from "@toonflow/multi-tenant-scaffold";

// 工作区自身的提交保护。空间策略可选，文件的条件写入和回执不依赖该策略是否安装。
type Tables = {
  multiTenantFileWriter: { userId: string; attempt: string };
  multiTenantFileReceipt: { id: string; request: string; target: string; revision: string; committed: number };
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
  }),
};

let root: string | undefined;
export async function prepareFileWrites(dataDirectory: string) {
  await openModule<Tables>(dataDirectory, schema);
  root = dataDirectory;
}

export type WriteOperation = {
  operationId?: string;
  project: string;
  file: string;
  path: string;
  exclusive: boolean;
  expected?: string;
  revision: string;
};
export type WritePermit = ((success: boolean) => Promise<void>) & { verify?(transaction: unknown): Promise<void> };
type VerifyOwner = (transaction: unknown) => Promise<void>;
const hash = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");

// 同账号最终提交只允许一个实例进入。SQLite 使用 BEGIN IMMEDIATE，MySQL 对同一行的写锁保持到事务结束。
// 上传、下载、转码、空间扫描都在进入前完成。这里的回调只操作文件，不能再从宿主取得第二个数据库连接。
async function serialized<T>(userId: string, action: (db: Kysely<Tables>) => Promise<T>) {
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
      return action(trx);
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

function receipt(userId: string, operation: WriteOperation) {
  const { project, file, operationId, expected, exclusive, revision } = operation;
  const target = hash(JSON.stringify([userId, project, file]));
  const id = hash(JSON.stringify([userId, operationId]));
  const request = hash(JSON.stringify([target, expected, exclusive, revision]));
  return { id, request, target, revision, committed: 0 };
}

async function currentRevision(path: string) {
  try { return hash(await readFile(path)); }
  catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return;
    throw cause;
  }
}

// 先持久化意图，再落文件。崩溃留下未确认的意图时，须按同一目标的内容摘要核对，不能直接重写。
// 已确认的回执保留原版本，即使文件后来再次编辑，原操作号重试也不会覆盖新内容。
export function prepareOperation(userId: string, operation: WriteOperation, verify: VerifyOwner) {
  return serialized(userId, async db => {
    await verify(db);
    const row = receipt(userId, operation);
    const existing = operation.operationId && await db.selectFrom("multiTenantFileReceipt").selectAll().where("id", "=", row.id).executeTakeFirst();
    if (existing && existing.request !== row.request) {
      throw Object.assign(new Error("操作号已经用于其他文件或内容"), { status: 409, code: "ESTALE" });
    }
    if (existing && existing.committed) return true;
    const pending = await db.selectFrom("multiTenantFileReceipt").select("revision")
      .where("target", "=", row.target).where("committed", "=", 0).executeTakeFirst();
    if (pending) {
      const actual = await currentRevision(operation.path);
      if (actual) {
        await db.updateTable("multiTenantFileReceipt").set({ committed: 1 })
          .where("target", "=", row.target).where("revision", "=", actual).where("committed", "=", 0).execute();
        if (existing && actual === row.revision) return true;
      }
    }
    if (operation.operationId && !existing) {
      if (operation.exclusive && await stat(operation.path).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      })) throw Object.assign(new Error("已存在同名文件或目录"), { status: 409, code: "EEXIST" });
      if (operation.expected && await currentRevision(operation.path) !== operation.expected) {
        throw Object.assign(new Error("文件版本已变化，请重新载入磁盘版本或另存副本"), { status: 409, code: "ESTALE" });
      }
      await db.insertInto("multiTenantFileReceipt").values(row).execute();
    }
    return false;
  });
}

export function commitFile(userId: string, permit: WritePermit | undefined, write: () => Promise<void>, verify?: VerifyOwner, operation?: WriteOperation) {
  return serialized(userId, async db => {
    await verify?.(db);
    await permit?.verify?.(db);
    const row = operation?.operationId && receipt(userId, operation);
    if (row) {
      const saved = await db.selectFrom("multiTenantFileReceipt").selectAll().where("id", "=", row.id).executeTakeFirstOrThrow();
      if (saved.committed) return false;
    }
    await write();
    if (row) await db.updateTable("multiTenantFileReceipt").set({ committed: 1 }).where("id", "=", row.id).execute();
    return true;
  });
}
