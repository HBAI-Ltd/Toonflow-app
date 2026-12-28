import { sql } from "kysely";
import type { Kysely, Selectable } from "kysely";
import { columnTypes, engine } from "./columns";
import { connectTo, databaseConnectionSchema, databaseTarget } from "./connection";
import type { DatabaseConnection } from "./connection";
import { migrate, openModule } from "./database";
import type { ModuleSchema } from "./database";
import { changed, count, flag, fromJson, like, numeric, toJson } from "./queries";
import type { Flag, NullableJson } from "./queries";
import { sameDatabase } from "./transfer";

// 账号的表、迁移和查询，只有基座的 accounts.ts 读写。模块要账号信息时用账号目录（useAccounts(...).directory），不读这几张表。
type Role = "admin" | "user";
type Tables = {
  multiTenantUser: {
    id: string; userName: string; userNameKey: string; passwordHash: string; role: Role; failedAttempts: number; lockedUntil: number;
    settings: NullableJson; settingsRevision: number; disabled: Flag; authVersion: number; createdAt: number; lastLoginAt: number;
  };
  multiTenantWebSession: { tokenHash: string; userId: string; role: Role; expiresAt: number; authVersion: number };
  // 设置单行：是否允许自助注册。
  multiTenantAuthSettings: { id: number; registrationEnabled: Flag };
};

export type UserRecord = Omit<Selectable<Tables["multiTenantUser"]>, "settings" | "disabled"> & { settings: Record<string, unknown> | null; disabled: boolean };
export type WebSessionRecord = Tables["multiTenantWebSession"];
export type ManagedAccount = Pick<UserRecord, "id" | "userName" | "disabled" | "createdAt" | "lastLoginAt">;
export type ListAccountOptions = { search: string; page: number; pageSize: number; status: "all" | "enabled" | "disabled" };

const schema: ModuleSchema = {
  // 迁移记录表沿用建表时的名字（multiTenantAuthMigration），已有的数据库不用重建。
  name: "auth",
  migrations: dialect => ({
    "0001Baseline": {
      async up(db) {
        const type = columnTypes(dialect);
        await db.schema.createTable("multiTenantUser")
          .addColumn("id", type.varchar(36), column => column.primaryKey())
          .addColumn("userName", type.name(64), column => column.notNull())
          .addColumn("userNameKey", type.name(64), column => column.notNull().unique())
          .addColumn("passwordHash", type.varchar(255), column => column.notNull())
          .addColumn("role", type.varchar(16), column => column.notNull().defaultTo("user").check(sql`role in ('admin', 'user')`))
          .addColumn("failedAttempts", "integer", column => column.notNull().defaultTo(0))
          .addColumn("lockedUntil", "bigint", column => column.notNull().defaultTo(0))
          .addColumn("settings", type.json)
          .addColumn("settingsRevision", "integer", column => column.notNull().defaultTo(0))
          .addColumn("disabled", type.flag, column => column.notNull().defaultTo(0))
          .addColumn("authVersion", "integer", column => column.notNull().defaultTo(0))
          .addColumn("createdAt", "bigint", column => column.notNull().defaultTo(0))
          .addColumn("lastLoginAt", "bigint", column => column.notNull().defaultTo(0))
          .$call(engine(dialect)).execute();
        await db.schema.createTable("multiTenantWebSession")
          .addColumn("tokenHash", type.varchar(64), column => column.primaryKey())
          .addColumn("userId", type.varchar(36), column => column.notNull())
          .addColumn("role", type.varchar(16), column => column.notNull().check(sql`role in ('admin', 'user')`))
          .addColumn("expiresAt", "bigint", column => column.notNull())
          .addColumn("authVersion", "integer", column => column.notNull().defaultTo(0))
          .$call(engine(dialect)).execute();
      },
    },
    // 注册开关原来放在平台设置模块的策略表里，挪到账号这边保存。
    "0002RegistrationSetting": {
      async up(db) {
        await db.schema.createTable("multiTenantAuthSettings")
          .addColumn("id", "integer", column => column.primaryKey())
          .addColumn("registrationEnabled", columnTypes(dialect).flag, column => column.notNull())
          .$call(engine(dialect)).execute();
      },
    },
  }),
};

function userOf(row: Selectable<Tables["multiTenantUser"]>): UserRecord {
  return { ...row, settings: row.settings === null ? null : fromJson(row.settings), disabled: !!row.disabled };
}

export type AccountStore = ReturnType<typeof accountStore>;

export async function openAccountStore(dataDirectory: string, create = false) {
  const database = await openModule<Tables>(dataDirectory, schema, create);
  return database && accountStore(database.db, database.mysql);
}

// 开启引导选中的库可能与当前进程不同。只在最终确认后建库、升级，不替换运行中的连接。
export async function withSetupStore<T>(dataDirectory: string, target: DatabaseConnection | undefined, create: boolean, action: (db?: AccountStore) => Promise<T>) {
  if (!target) return action(await openAccountStore(dataDirectory, create));
  const connection = await connectTo(dataDirectory, databaseConnectionSchema.parse(target), create);
  if (!connection) return action();
  try {
    const tables = await connection.kysely.introspection.getTables({ withInternalKyselyTables: true });
    if (create) {
      if (tables.length) {
        // 区分大小写的文件系统上，同名但大小写不同的 SQLite 文件可能是另一个库。
        const current = databaseTarget(dataDirectory);
        const selected = connection.target;
        const unchanged = selected.engine === "sqlite" ? current.engine === "sqlite" && current.file === selected.file : sameDatabase(current, selected);
        if (!unchanged) throw Object.assign(new Error("目标数据库已有表，请选择空库，或沿用原来的数据库"), { status: 409 });
      }
      await migrate(connection, schema);
    } else if (!tables.some(table => table.name.toLowerCase() === "multitenantuser")) return action();
    return await action(accountStore(connection.kysely, connection.dialect === "mysql"));
  } finally { await connection.kysely.destroy(); }
}

function accountStore(db: Kysely<Tables>, mysql: boolean) {
  return {
    /** 是否允许自助注册；还没设置过时允许。 */
    async getRegistrationEnabled() {
      const row = await db.selectFrom("multiTenantAuthSettings").select("registrationEnabled").where("id", "=", 1).executeTakeFirst();
      return row ? !!numeric(row.registrationEnabled) : true;
    },
    async setRegistrationEnabled(enabled: boolean) {
      const insert = db.insertInto("multiTenantAuthSettings").values({ id: 1, registrationEnabled: flag(enabled) });
      await (mysql ? insert.onDuplicateKeyUpdate({ registrationEnabled: flag(enabled) })
        : insert.onConflict(conflict => conflict.column("id").doUpdateSet({ registrationEnabled: flag(enabled) }))).execute();
    },
    async hasAdminUser() {
      return (await db.selectFrom("multiTenantUser").select("id").where("role", "=", "admin").limit(1).executeTakeFirst()) !== undefined;
    },
    async getUser(userNameKey: string) {
      const row = await db.selectFrom("multiTenantUser").selectAll().where("userNameKey", "=", userNameKey).executeTakeFirst();
      return row && userOf(row);
    },
    async getUserById(id: string, transaction?: unknown) {
      const executor = transaction === undefined ? db : transaction as Kysely<Tables>;
      const query = executor.selectFrom("multiTenantUser").selectAll().where("id", "=", id);
      const row = await (mysql && executor.isTransaction ? query.forUpdate() : query).executeTakeFirst();
      return row && userOf(row);
    },
    async createUser(user: Pick<UserRecord, "id" | "userName" | "userNameKey" | "passwordHash" | "createdAt" | "role">) {
      await db.insertInto("multiTenantUser").values({ ...user, failedAttempts: 0, lockedUntil: 0, settings: toJson({}), settingsRevision: 0,
        disabled: 0, authVersion: 0, lastLoginAt: 0 }).execute();
    },
    async updateUser(id: string, values: Pick<UserRecord, "failedAttempts" | "lockedUntil">, expectedAuthVersion?: number) {
      let query = db.updateTable("multiTenantUser").set(values).where("id", "=", id);
      if (expectedAuthVersion !== undefined) query = query.where("authVersion", "=", expectedAuthVersion);
      await query.execute();
    },
    async completeUserLogin(id: string, expectedAuthVersion: number, at: number) {
      return changed(await db.updateTable("multiTenantUser").set({ failedAttempts: 0, lockedUntil: 0, lastLoginAt: at })
        .where("id", "=", id).where("disabled", "=", 0).where("authVersion", "=", expectedAuthVersion).executeTakeFirst()) === 1;
    },
    async listUsers(options: ListAccountOptions): Promise<{ items: ManagedAccount[]; total: number }> {
      const filtered = db.selectFrom("multiTenantUser").where(eb => eb.and([
        eb("role", "=", "user"),
        ...options.search ? [like("userNameKey", options.search)] : [],
        ...options.status === "all" ? [] : [eb("disabled", "=", flag(options.status === "disabled"))],
      ]));
      const total = await count(filtered.select(eb => eb.fn.countAll().as("value")));
      // ACT: 包含搜索由 SQL LIKE 扫描；用户量增长后可增加专用搜索索引，分页始终由数据库执行。
      const rows = await filtered.select(["id", "userName", "disabled", "createdAt", "lastLoginAt"])
        .orderBy("createdAt", "desc").orderBy("userNameKey", "asc").limit(options.pageSize).offset((options.page - 1) * options.pageSize).execute();
      return { items: rows.map(row => ({ ...row, disabled: !!row.disabled })), total };
    },
    /** 一批账号的名称（含管理员）；没有的编号不在结果里。 */
    async userNames(ids: string[]) {
      if (!ids.length) return [];
      return db.selectFrom("multiTenantUser").select(["id", "userName"]).where("id", "in", ids).execute();
    },
    async activeUsers(ids: string[], transaction?: unknown) {
      const executor = transaction === undefined ? db : transaction as Kysely<Tables>;
      const users: Pick<UserRecord, "id" | "userName">[] = [];
      // 按编号顺序分批，避免大团队超过 SQLite 的绑定参数上限。
      const batchSize = 500;
      for (let offset = 0; offset < ids.length; offset += batchSize) {
        const query = executor.selectFrom("multiTenantUser").select(["id", "userName"])
          .where("id", "in", ids.slice(offset, offset + batchSize)).where("role", "=", "user").where("disabled", "=", 0).orderBy("id");
        users.push(...await (mysql && executor.isTransaction ? query.forUpdate() : query).execute());
      }
      return users;
    },
    /** 账号名包含关键字的账号编号，最多 limit 个。 */
    async searchUserIds(userNameKey: string, limit: number) {
      return (await db.selectFrom("multiTenantUser").select("id").where(like("userNameKey", userNameKey)).orderBy("userNameKey", "asc").limit(limit).execute()).map(row => row.id);
    },
    /** 成员数、已禁用数与 since 之后新增的成员数。 */
    async countMembers(since: number) {
      const row = await db.selectFrom("multiTenantUser").where("role", "=", "user").select(eb => [
        eb.fn.countAll().as("users"),
        sql<number>`coalesce(sum(${sql.ref("disabled")}), 0)`.as("disabledUsers"),
        sql<number>`coalesce(sum(case when ${sql.ref("createdAt")} >= ${since} then 1 else 0 end), 0)`.as("newUsers"),
      ]).executeTakeFirstOrThrow();
      return { users: numeric(row.users), disabledUsers: numeric(row.disabledUsers), newUsers: numeric(row.newUsers) };
    },
    // 只改状态确实不同的成员：返回 false 时是账号不存在、不是成员或已经是这个状态。
    async setUserDisabled(id: string, disabled: boolean) {
      return changed(await db.updateTable("multiTenantUser").set(eb => ({ disabled: flag(disabled), failedAttempts: 0, lockedUntil: 0, authVersion: eb("authVersion", "+", 1) }))
        .where("id", "=", id).where("role", "=", "user").where("disabled", "=", flag(!disabled)).executeTakeFirst()) === 1;
    },
    async resetUserPassword(id: string, passwordHash: string) {
      return changed(await db.updateTable("multiTenantUser").set(eb => ({ passwordHash, failedAttempts: 0, lockedUntil: 0, authVersion: eb("authVersion", "+", 1) }))
        .where("id", "=", id).where("role", "=", "user").executeTakeFirst()) === 1;
    },
    // 本人修改密码：管理员与成员相同，推进安全版本使已有会话全部失效。
    async changeUserPassword(id: string, passwordHash: string, expectedAuthVersion: number) {
      return changed(await db.updateTable("multiTenantUser").set(eb => ({ passwordHash, failedAttempts: 0, lockedUntil: 0, authVersion: eb("authVersion", "+", 1) }))
        .where("id", "=", id).where("disabled", "=", 0).where("authVersion", "=", expectedAuthVersion).executeTakeFirst()) === 1;
    },
    async createWebSession(session: WebSessionRecord) {
      await db.insertInto("multiTenantWebSession").values(session).execute();
    },
    async getWebSession(tokenHash: string) {
      return db.selectFrom("multiTenantWebSession").selectAll().where("tokenHash", "=", tokenHash).executeTakeFirst();
    },
    async expireWebSession(tokenHash: string) {
      await db.updateTable("multiTenantWebSession").set({ expiresAt: 0 }).where("tokenHash", "=", tokenHash).execute();
    },
    async writeUserSettings(userId: string, settings: Record<string, unknown>, expectedRevision: number) {
      return changed(await db.updateTable("multiTenantUser").set({ settings: toJson(settings), settingsRevision: expectedRevision + 1 })
        .where("id", "=", userId).where("settingsRevision", "=", expectedRevision).executeTakeFirst()) === 1;
    },
  };
}
