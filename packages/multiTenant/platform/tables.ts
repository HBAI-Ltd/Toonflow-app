import { changed, columnTypes, count, createIndex, engine, flag, fromJson, isDuplicate, like, numeric, openModule, toJson } from "@toonflow/multi-tenant-scaffold";
import type { Defaulted, Generated, Json, ModuleSchema } from "@toonflow/multi-tenant-scaffold";

// 平台设置模块自己的表、迁移和查询。
type Tables = {
  // 站点设置：名称、公告和偏好默认值放在 configuration；标识和登录页图片单独成列（Base64），读取会话时不取图片内容。
  multiTenantSite: {
    id: number; configuration: Json; logo: string | null; logoType: string | null; loginImage: string | null; loginImageType: string | null; revision: number;
  };
  // 平台策略单行：创作端维护。maintenanceEndsAt 是定时结束的时间（毫秒），0 表示不定时。
  multiTenantSettings: {
    id: number; maintenanceEnabled: Defaulted<number>; maintenanceMessage: Defaulted<string>; maintenanceEndsAt: Defaulted<number>;
  };
  // 后台操作日志：只追加。detail 是去掉密钥与大段内容后的请求参数。
  multiTenantAuditLog: {
    id: Generated<number>; actorId: string; actorName: string; method: string; path: string; status: number; detail: Json; ip: string; createdAt: number;
  };
};

export type SiteRecord = { configuration: unknown; revision: number; hasLogo: boolean; hasLoginImage: boolean };
export type StoredImage = { data: string; type: string };
export type MaintenanceRecord = { enabled: boolean; message: string; endsAt: number };
export type AuditLogRecord = { id: number; actorId: string; actorName: string; method: string; path: string; status: number; detail: Record<string, unknown>; ip: string; createdAt: number };
export type ListAuditLogOptions = { search: string; result: "all" | "success" | "failure"; page: number; pageSize: number };

const schema: ModuleSchema = {
  name: "platform",
  migrations: dialect => ({
    "0001Baseline": {
      async up(db) {
        const type = columnTypes(dialect);
        await db.schema.createTable("multiTenantSite")
          .addColumn("id", "integer", column => column.primaryKey())
          .addColumn("configuration", type.json, column => column.notNull())
          .addColumn("logo", type.image)
          .addColumn("logoType", type.varchar(32))
          .addColumn("loginImage", type.image)
          .addColumn("loginImageType", type.varchar(32))
          .addColumn("revision", "integer", column => column.notNull())
          .$call(engine(dialect)).execute();
        await db.schema.createTable("multiTenantSettings")
          .addColumn("id", "integer", column => column.primaryKey())
          .addColumn("maintenanceEnabled", type.flag, column => column.notNull().defaultTo(0))
          .addColumn("maintenanceMessage", type.varchar(500), column => column.notNull().defaultTo(""))
          .addColumn("maintenanceEndsAt", "bigint", column => column.notNull().defaultTo(0))
          .$call(engine(dialect)).execute();
        await db.schema.createTable("multiTenantAuditLog")
          .addColumn("id", "integer", column => column.primaryKey().autoIncrement())
          .addColumn("actorId", type.varchar(36), column => column.notNull())
          .addColumn("actorName", type.name(64), column => column.notNull())
          .addColumn("method", type.varchar(8), column => column.notNull())
          .addColumn("path", type.varchar(200), column => column.notNull())
          .addColumn("status", "integer", column => column.notNull())
          .addColumn("detail", type.json, column => column.notNull())
          .addColumn("ip", type.varchar(64), column => column.notNull())
          .addColumn("createdAt", "bigint", column => column.notNull())
          .$call(engine(dialect)).execute();
        await createIndex(db, "multiTenantAuditLogCreatedAt", "multiTenantAuditLog", ["createdAt"]);
      },
    },
    // 默认项目空间上限挪到了项目模块，站点设置里不再有这一项：把已经保存进站点设置的那个值去掉（站点设置按严格结构读取，多出的字段会被当成无效）。
    "0002SiteWithoutStorageLimit": {
      async up(db) {
        const row = await db.selectFrom("multiTenantSite").select("configuration").where("id", "=", 1).executeTakeFirst();
        if (!row) return;
        const { storageLimitMb: _moved, ...configuration } = fromJson<Record<string, unknown>>(row.configuration);
        await db.updateTable("multiTenantSite").set({ configuration: toJson(configuration) }).where("id", "=", 1).execute();
      },
    },
    "0003SiteDefaults": {
      async up(db) {
        const row = await db.selectFrom("multiTenantSite").select("configuration").where("id", "=", 1).executeTakeFirst();
        if (!row) return;
        const configuration = fromJson<Record<string, unknown>>(row.configuration);
        await db.updateTable("multiTenantSite").set({ configuration: toJson({ defaults: { ui: {}, general: {} }, ...configuration }) })
          .where("id", "=", 1).execute();
      },
    },
  }),
};

export async function openPlatformStore(dataDirectory: string) {
  const database = await openModule<Tables>(dataDirectory, schema);
  if (!database) return;
  const { db, mysql } = database;
  return {
    async getSite(): Promise<SiteRecord | undefined> {
      const row = await db.selectFrom("multiTenantSite").select(["configuration", "revision"])
        .select(eb => [eb("logo", "is not", null).as("hasLogo"), eb("loginImage", "is not", null).as("hasLoginImage")])
        .where("id", "=", 1).executeTakeFirst();
      return row && { configuration: fromJson(row.configuration), revision: row.revision, hasLogo: !!numeric(row.hasLogo), hasLoginImage: !!numeric(row.hasLoginImage) };
    },
    async getSiteImage(name: "logo" | "loginImage"): Promise<StoredImage | undefined> {
      const row = await db.selectFrom("multiTenantSite").select(name === "logo" ? ["logo as data", "logoType as type"] : ["loginImage as data", "loginImageType as type"])
        .where("id", "=", 1).executeTakeFirst();
      return row?.data && row.type ? { data: row.data, type: row.type } : undefined;
    },
    // 图片为 undefined 时保留现有图片，为 null 时移除。版本号为 0 时新建，否则按版本号条件更新。
    async writeSite(configuration: Record<string, unknown>, images: { logo?: StoredImage | null; loginImage?: StoredImage | null }, expectedRevision: number) {
      const columns = {
        ...images.logo === undefined ? {} : { logo: images.logo?.data ?? null, logoType: images.logo?.type ?? null },
        ...images.loginImage === undefined ? {} : { loginImage: images.loginImage?.data ?? null, loginImageType: images.loginImage?.type ?? null },
      };
      if (expectedRevision === 0) {
        try {
          await db.insertInto("multiTenantSite").values({ id: 1, configuration: toJson(configuration), logo: null, logoType: null,
            loginImage: null, loginImageType: null, ...columns, revision: 1 }).execute();
          return true;
        } catch (error) {
          if (isDuplicate(error)) return false;
          throw error;
        }
      }
      return changed(await db.updateTable("multiTenantSite").set({ configuration: toJson(configuration), ...columns, revision: expectedRevision + 1 })
        .where("id", "=", 1).where("revision", "=", expectedRevision).executeTakeFirst()) === 1;
    },
    async getMaintenance(): Promise<MaintenanceRecord> {
      const row = await db.selectFrom("multiTenantSettings").select(["maintenanceEnabled", "maintenanceMessage", "maintenanceEndsAt"]).where("id", "=", 1).executeTakeFirst();
      return { enabled: !!numeric(row?.maintenanceEnabled), message: row?.maintenanceMessage ?? "", endsAt: numeric(row?.maintenanceEndsAt) };
    },
    async setMaintenance(value: MaintenanceRecord) {
      const columns = { maintenanceEnabled: flag(value.enabled), maintenanceMessage: value.message, maintenanceEndsAt: value.endsAt };
      const insert = db.insertInto("multiTenantSettings").values({ id: 1, ...columns });
      await (mysql ? insert.onDuplicateKeyUpdate(columns) : insert.onConflict(conflict => conflict.column("id").doUpdateSet(columns))).execute();
    },
    async createAuditLog(record: Omit<AuditLogRecord, "id">) {
      await db.insertInto("multiTenantAuditLog").values({ ...record, detail: toJson(record.detail) }).execute();
    },
    async listAuditLogs(options: ListAuditLogOptions): Promise<{ items: AuditLogRecord[]; total: number }> {
      const filtered = db.selectFrom("multiTenantAuditLog").where(eb => eb.and([
        ...options.result === "all" ? [] : [eb("status", options.result === "success" ? "<" : ">=", 400)],
        ...options.search ? [eb.or([like("actorName", options.search), like("path", options.search)])] : [],
      ]));
      const total = await count(filtered.select(eb => eb.fn.countAll().as("value")));
      const rows = await filtered.selectAll().orderBy("createdAt", "desc").orderBy("id", "desc")
        .limit(options.pageSize).offset((options.page - 1) * options.pageSize).execute();
      return { items: rows.map(row => ({ ...row, detail: fromJson<Record<string, unknown>>(row.detail) })), total };
    },
  };
}
