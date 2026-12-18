import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { changed, columnTypes, count, createIndex, engine, like, openModule, sql } from "@toonflow/multi-tenant-scaffold";
import type { Kysely, Selectable, SqlBool } from "@toonflow/multi-tenant-scaffold";
import type { ModuleSchema } from "@toonflow/multi-tenant-scaffold";

// 项目模块自己的表、迁移和查询。
type Tables = {
  // 项目登记：项目编号是项目的身份，文件夹是「项目存储位置/账号编号/项目名」，所以同一账号下项目名不能重复。
  // nameKey 是比较名称用的键（不分大小写），同一账号下唯一。
  // deletedAt 不为 0 表示项目在回收站里：成员看不到也打不开，文件原位保留（名称仍占着），管理员可以恢复或彻底删除。
  multiTenantProject: {
    id: string; ownerUserId: string; name: string; nameKey: string; createdAt: number; updatedAt: number; deletedAt: number;
    ownerVersion: number; transferToken: string | null; transferUntil: number; sharingId: string | null;
  };
  multiTenantProjectFolderLease: { ownerUserId: string; token: string; expiresAt: number };
};

type Verify = (transaction: unknown) => Promise<void>;
type FolderLeaseOptions = { moving?: { id: string; token: string }; signal?: AbortSignal };
const folderLeaseDuration = 120000;
function conflict(): never { throw Object.assign(new Error("项目或共享权限已变更，请刷新后重试"), { status: 409 }); }
const projectColumns = ["id", "ownerUserId", "name", "nameKey", "createdAt", "updatedAt", "deletedAt", "ownerVersion", "transferUntil", "sharingId"] as const;
export type ProjectRecord = Pick<Selectable<Tables["multiTenantProject"]>, typeof projectColumns[number]>;
// 只允许归属和实际目录一致的登记。无法确认目录时拒绝操作，避免误读或修改同名文件夹。
const namedProject = sql<SqlBool>`nameKey is not null and storageOwnerId is null and storageName is null`;
export type ListProjectOptions = { search: string; status: "all" | "active" | "deleted"; page: number; pageSize: number };

// 已发布的建表迁移保持不变。历史上同时创建的两张上限表只由空间模块继续读写。
const schema: ModuleSchema = {
  name: "projects",
  migrations: dialect => ({
    "0001Baseline": {
      async up(db) {
        const type = columnTypes(dialect);
        await db.schema.createTable("multiTenantProject")
          .addColumn("id", type.varchar(36), column => column.primaryKey())
          .addColumn("ownerUserId", type.varchar(36), column => column.notNull())
          .addColumn("name", type.name(200), column => column.notNull())
          .addColumn("createdAt", "bigint", column => column.notNull())
          .addColumn("updatedAt", "bigint", column => column.notNull())
          .addColumn("deletedAt", "bigint", column => column.notNull().defaultTo(0))
          .$call(engine(dialect)).execute();
        await createIndex(db, "multiTenantProjectOwnerCreatedAt", "multiTenantProject", ["ownerUserId", "createdAt"]);
        await db.schema.createTable("multiTenantProjectQuota")
          .addColumn("userId", type.varchar(36), column => column.primaryKey())
          .addColumn("storageLimitMb", "integer")
          .$call(engine(dialect)).execute();
      },
    },
    // 默认上限原来放在平台设置模块的站点设置里，挪回项目模块自己保存。
    "0002DefaultStorageLimit": {
      async up(db) {
        await db.schema.createTable("multiTenantProjectSettings")
          .addColumn("id", "integer", column => column.primaryKey())
          .addColumn("defaultStorageLimitMb", "integer", column => column.notNull())
          .$call(engine(dialect)).execute();
      },
    },
    // 项目文件夹改成按「账号编号/项目名」存放：加上比较名称用的键，同一账号下不能重名。之前建的项目这一列为空，不参与比较。
    "0003FolderByName": {
      async up(db) {
        await db.schema.alterTable("multiTenantProject").addColumn("nameKey", columnTypes(dialect).name(200)).execute();
        await db.schema.createIndex("multiTenantProjectOwnerNameKey").unique().on("multiTenantProject").columns(["ownerUserId", "nameKey"]).execute();
      },
    },
    // 文件不跨目录搬迁。首次交接时固定原存储位置，之后按项目编号授权，展示名称独立变更。
    "0004ProjectOwnership": {
      async up(db) {
        const type = columnTypes(dialect);
        const project = () => db.schema.alterTable("multiTenantProject");
        await project().addColumn("storageOwnerId", type.varchar(36)).execute();
        await project().addColumn("storageName", type.name(200)).execute();
        await project().addColumn("ownerVersion", "integer", c => c.notNull().defaultTo(0)).execute();
        await project().addColumn("transferToken", type.varchar(36)).execute();
        await project().addColumn("transferUntil", "bigint", c => c.notNull().defaultTo(0)).execute();
        await db.schema.createTable("multiTenantProjectTransfer")
          .addColumn("id", type.varchar(36), c => c.primaryKey())
          .addColumn("scope", type.name(128), c => c.notNull())
          .addColumn("projectId", type.varchar(36), c => c.notNull())
          .addColumn("projectName", type.name(200), c => c.notNull())
          .addColumn("ownerVersion", "integer", c => c.notNull())
          .addColumn("fromUserId", type.varchar(36), c => c.notNull())
          .addColumn("toUserId", type.varchar(36), c => c.notNull())
          .addColumn("createdAt", "bigint", c => c.notNull())
          .addColumn("expiresAt", "bigint", c => c.notNull())
          .addColumn("acceptedAt", "bigint", c => c.notNull())
          .addColumn("canceledAt", "bigint", c => c.notNull())
          .$call(engine(dialect)).execute();
        await createIndex(db, "multiTenantTransferInbox", "multiTenantProjectTransfer", ["toUserId", "createdAt"]);
        await createIndex(db, "multiTenantTransferOutbox", "multiTenantProjectTransfer", ["fromUserId", "createdAt"]);
      },
    },
    "0005ProjectBindings": {
      async up(db) {
        const type = columnTypes(dialect);
        const table = (await db.introspection.getTables()).find(item => item.name.toLowerCase() === "multitenantproject");
        for (const column of ["groupId", "expenseAccountId"]) {
          if (!table?.columns.some(item => item.name.toLowerCase() === column.toLowerCase())) {
            await db.schema.alterTable("multiTenantProject").addColumn(column, type.varchar(36)).execute();
          }
        }
        await createIndex(db, "multiTenantProjectGroupId", "multiTenantProject", ["groupId", "ownerUserId"]);
      },
    },
    "0006ProjectSharing": {
      async up(db) {
        const table = (await db.introspection.getTables()).find(item => item.name.toLowerCase() === "multitenantproject");
        if (!table?.columns.some(column => column.name.toLowerCase() === "sharingid")) {
          await db.schema.alterTable("multiTenantProject").addColumn("sharingId", columnTypes(dialect).varchar(36)).execute();
        }
        await createIndex(db, "multiTenantProjectSharing", "multiTenantProject", ["sharingId", "ownerUserId"]);
      },
    },
    "0007ProjectFolderLease": {
      async up(db) {
        const type = columnTypes(dialect);
        await db.schema.createTable("multiTenantProjectFolderLease")
          .addColumn("ownerUserId", type.varchar(36), column => column.primaryKey())
          .addColumn("token", type.varchar(36), column => column.notNull())
          .addColumn("expiresAt", "bigint", column => column.notNull())
          .$call(engine(dialect)).execute();
      },
    },
  }),
};

export async function openProjectStore(dataDirectory: string) {
  const database = await openModule<Tables>(dataDirectory, schema);
  if (!database) return;
  const { db, locked } = database;
  const projects = db.selectFrom("multiTenantProject").where(namedProject);
  const active = (id: string, owner: string) => db.updateTable("multiTenantProject")
    .where(namedProject).where("id", "=", id).where("ownerUserId", "=", owner).where("deletedAt", "=", 0);
  return {
    // 两个模块各自加载，SQLite 也通过同一行协调建目录与改名。文件操作不占用数据库事务。
    async withFolderLease<T>(ownerUserId: string, change: (verify: () => Promise<void>) => Promise<T>, { moving, signal }: FolderLeaseOptions = {}) {
      const token = randomUUID();
      const deadline = Date.now() + 15000;
      const insert = db.insertInto("multiTenantProjectFolderLease").values({ ownerUserId, token, expiresAt: 0 });
      await (database.mysql ? insert.onDuplicateKeyUpdate({ ownerUserId }) : insert.onConflict(c => c.column("ownerUserId").doNothing())).execute();
      const lease = db.updateTable("multiTenantProjectFolderLease").where("ownerUserId", "=", ownerUserId);
      let expiresAt: number;
      while (true) {
        signal?.throwIfAborted();
        const now = Date.now();
        expiresAt = now + folderLeaseDuration;
        if (changed(await lease.set({ token, expiresAt }).where("expiresAt", "<=", now).executeTakeFirst())) break;
        if (now >= deadline) throw Object.assign(new Error("该账号正在变更项目目录，请稍后重试"), { status: 409 });
        await wait(100, undefined, { signal });
      }
      const owned = lease.where("token", "=", token);
      // 云端改名可能逐个复制大量对象。移动前和移动期间同时核对目录租约及原项目的冻结令牌。
      async function renew() {
        const now = Date.now();
        // 同一毫秒内也要实际改变值，避免 MySQL 返回零行。
        expiresAt = Math.max(expiresAt + 1, now + folderLeaseDuration);
        if (!changed(await owned.set({ expiresAt }).where("expiresAt", ">", now).executeTakeFirst())) conflict();
        if (moving && !changed(await active(moving.id, ownerUserId).set({ transferUntil: expiresAt })
          .where("transferToken", "=", moving.token).where("transferUntil", ">", now).executeTakeFirst())) conflict();
      }
      let renewing: Promise<void> | undefined;
      function verify() {
        return renewing ??= renew().finally(() => { renewing = undefined; });
      }
      const timer = setInterval(() => {
        void verify().catch(error => console.warn("项目目录租约续期失败", error));
      }, folderLeaseDuration / 4);
      timer.unref();
      let result: T;
      let released: number;
      try { result = await change(verify); }
      finally {
        clearInterval(timer);
        await renewing?.catch(() => {});
        released = changed(await owned.set({ expiresAt: 0 }).where("expiresAt", ">", Date.now()).executeTakeFirst());
      }
      if (!released) throw Object.assign(new Error("项目目录变更许可已失效，请重试"), { status: 409 });
      return result;
    },
    async createProject(project: Pick<ProjectRecord, "id" | "ownerUserId" | "name" | "nameKey" | "createdAt" | "updatedAt">, verify?: Verify) {
      await db.transaction().execute(async trx => {
        await verify?.(trx);
        await trx.insertInto("multiTenantProject").values({ ...project, deletedAt: 0,
          ownerVersion: 0, transferToken: null, transferUntil: 0, sharingId: null }).execute();
      });
    },
    async sharedProjects(userId: string, ownerUserId: string, sharingId: string | null) {
      let query = projects.select(["id", "name", "sharingId"]).where("ownerUserId", "=", ownerUserId).where("deletedAt", "=", 0);
      if (userId !== ownerUserId) {
        if (!sharingId) return [];
        query = query.where("sharingId", "=", sharingId);
      }
      const rows = await query.orderBy("createdAt", "desc").orderBy("id").execute();
      return rows.map(row => ({ id: row.id, name: row.name, shared: !!sharingId && row.sharingId === sharingId }));
    },
    async setSharing(ownerUserId: string, id: string, shared: boolean, verify: (trx: unknown) => Promise<string>) {
      // 与写文件、生成预占一致，先锁项目，再由团队模块锁团队并核对队长和版本。
      await db.transaction().execute(async trx => {
        const project = await locked(trx.selectFrom("multiTenantProject").select(["sharingId", "transferUntil"])
          .where(namedProject).where("id", "=", id).where("ownerUserId", "=", ownerUserId).where("deletedAt", "=", 0)).executeTakeFirst();
        if (!project || project.transferUntil > Date.now()) conflict();
        const sharingId = await verify(trx);
        if (shared === (project.sharingId === sharingId)) conflict();
        await trx.updateTable("multiTenantProject").set({ sharingId: shared ? sharingId : null }).where("id", "=", id).execute();
      });
    },
    // 改名期间冻结项目。进程中断后自动解冻，过期持有者不能提交。
    async freeze(project: ProjectRecord, token: string) {
      const now = Date.now();
      return changed(await active(project.id, project.ownerUserId).set({ transferToken: token, transferUntil: now + folderLeaseDuration })
        .where("ownerVersion", "=", project.ownerVersion).where("transferUntil", "<=", now).executeTakeFirst()) === 1;
    },
    async unfreeze(id: string, token: string) {
      await db.updateTable("multiTenantProject").set({ transferToken: null, transferUntil: 0 })
        .where("id", "=", id).where("transferToken", "=", token).execute();
    },
    /** 这个账号名下（含回收站里的）全部项目名称的比较键。 */
    async nameKeys(ownerUserId: string) {
      return new Set((await db.selectFrom("multiTenantProject").select("nameKey").where("ownerUserId", "=", ownerUserId).where("nameKey", "is not", null).execute())
        .map(row => row.nameKey));
    },
    async getProject(id: string, transaction?: unknown) {
      const trx = transaction as Kysely<Tables> | undefined;
      const query = (trx ?? db).selectFrom("multiTenantProject").select(projectColumns).where(namedProject).where("id", "=", id);
      return (trx ? locked(query) : query).executeTakeFirst();
    },
    // 只返回没有进回收站的项目。
    async listProjects(ownerUserId: string) {
      return projects.select(projectColumns).where("ownerUserId", "=", ownerUserId).where("deletedAt", "=", 0)
        .orderBy("createdAt", "desc").orderBy("id", "asc").execute();
    },
    async renameProject(id: string, ownerUserId: string, name: string, nameKey: string, at: number, token: string) {
      return changed(await active(id, ownerUserId).set(eb => ({ name, nameKey, updatedAt: at, ownerVersion: eb("ownerVersion", "+", 1),
        transferToken: null, transferUntil: 0 })).where("transferToken", "=", token).where("transferUntil", ">", at).executeTakeFirst()) === 1;
    },
    // deleted 为真时移入回收站（限定归属），为假时恢复；状态没有变化时返回 false。
    async setProjectDeleted(id: string, ownerUserId: string | undefined, deleted: boolean, at: number, verify?: Verify) {
      return db.transaction().execute(async trx => {
        await verify?.(trx);
        let query = trx.updateTable("multiTenantProject").set(eb => ({ deletedAt: deleted ? at : 0, ownerVersion: eb("ownerVersion", "+", 1),
          sharingId: null }))
          .where(namedProject).where("id", "=", id).where("transferUntil", "<=", at).where("deletedAt", deleted ? "=" : "<>", 0);
        if (ownerUserId !== undefined) query = query.where("ownerUserId", "=", ownerUserId);
        return changed(await query.executeTakeFirst()) === 1;
      });
    },
    // 全部账号的项目：按项目名搜索，或归属在 ownerUserIds 里（调用方按账号名查出的账号编号）。只看回收站时按删除时间倒序，其余按更新时间倒序。
    async listAllProjects(options: ListProjectOptions, ownerUserIds: string[]) {
      const filtered = projects.where(eb => eb.and([
        ...options.status === "all" ? [] : [eb("deletedAt", options.status === "active" ? "=" : "<>", 0)],
        ...options.search ? [eb.or([like("name", options.search), ...ownerUserIds.length ? [eb("ownerUserId", "in", ownerUserIds)] : []])] : [],
      ]));
      const total = await count(filtered.select(eb => eb.fn.countAll().as("value")));
      const items = await filtered.select(projectColumns).orderBy(options.status === "deleted" ? "deletedAt" : "updatedAt", "desc").orderBy("id", "asc")
        .limit(options.pageSize).offset((options.page - 1) * options.pageSize).execute();
      return { items, total };
    },
    // 只能移除已经在回收站里的项目登记。
    async removeProject(id: string) {
      return changed(await db.deleteFrom("multiTenantProject").where(namedProject).where("id", "=", id).where("deletedAt", "<>", 0).executeTakeFirst()) === 1;
    },
  };
}
