import { changed, columnTypes, count, createIndex, engine, fromJson, isDuplicate, like, openModule, sql, toJson } from "@toonflow/multi-tenant-scaffold";
import type { Flag, Generated, Json, ModuleSchema } from "@toonflow/multi-tenant-scaffold";

// 社区模块自己的表、迁移和查询。
type Tables = {
  // 数据来源：单行 JSON 加版本号。
  multiTenantSourceMapping: { id: number; mappings: Json; revision: number };
  // 本站社区的作品，字段各异的内容放在 data。kind 为 plugin 的是早先本站插件市场的投稿，插件市场已经不提供，这些行留着不读。
  // 成员投稿为 pending，管理员审核为 approved／rejected；撤回与下架都只改状态，不删除记录。
  multiTenantMarketItem: {
    id: Generated<number>; kind: "plugin" | "work"; category: string; identifier: string; title: string; ownerUserId: string;
    state: "pending" | "approved" | "rejected" | "withdrawn"; rejectReason: string; data: Json; createdAt: number; updatedAt: number;
  };
  // 早先插件市场的收藏，插件市场已经不提供，表留着不读写。
  multiTenantMarketCollection: { userId: string; itemId: number; collected: Flag; updatedAt: number };
};

type Item = Tables["multiTenantMarketItem"];
export type MarketItemRecord = Omit<Item, "id" | "data"> & { id: number; data: Record<string, unknown> };
export type ListMarketItemOptions = { kind: MarketItemRecord["kind"]; states: MarketItemRecord["state"][]; id?: number; ownerUserId?: string; search: string; page: number; pageSize: number };
export type MarketItemChange = Partial<Pick<MarketItemRecord, "state" | "rejectReason" | "title" | "data">>;

const schema: ModuleSchema = {
  name: "market",
  migrations: dialect => ({
    "0001Baseline": {
      async up(db) {
        const type = columnTypes(dialect);
        await db.schema.createTable("multiTenantSourceMapping")
          .addColumn("id", "integer", column => column.primaryKey())
          .addColumn("mappings", type.json, column => column.notNull())
          .addColumn("revision", "integer", column => column.notNull())
          .$call(engine(dialect)).execute();
        await db.schema.createTable("multiTenantMarketItem")
          .addColumn("id", "integer", column => column.primaryKey().autoIncrement())
          .addColumn("kind", type.varchar(16), column => column.notNull())
          .addColumn("category", type.varchar(16), column => column.notNull())
          .addColumn("identifier", type.varchar(200), column => column.notNull())
          .addColumn("title", type.varchar(200), column => column.notNull())
          .addColumn("ownerUserId", type.varchar(36), column => column.notNull())
          .addColumn("state", type.varchar(16), column => column.notNull().check(sql`state in ('pending', 'approved', 'rejected', 'withdrawn')`))
          .addColumn("rejectReason", type.varchar(500), column => column.notNull())
          .addColumn("data", type.json, column => column.notNull())
          .addColumn("createdAt", "bigint", column => column.notNull())
          .addColumn("updatedAt", "bigint", column => column.notNull())
          .$call(engine(dialect)).execute();
        await createIndex(db, "multiTenantMarketItemKindState", "multiTenantMarketItem", ["kind", "state", "updatedAt"]);
        await db.schema.createTable("multiTenantMarketCollection")
          .addColumn("userId", type.varchar(36), column => column.notNull())
          .addColumn("itemId", "integer", column => column.notNull())
          .addColumn("collected", type.flag, column => column.notNull())
          .addColumn("updatedAt", "bigint", column => column.notNull())
          .addPrimaryKeyConstraint("multiTenantMarketCollectionKey", ["userId", "itemId"])
          .$call(engine(dialect)).execute();
      },
    },
    // 插件市场不再提供，数据来源只剩社区内容：去掉保存过的数据来源里的 plugins。
    "0002SourcesWithoutPlugins": {
      async up(db) {
        const row = await db.selectFrom("multiTenantSourceMapping").select("mappings").where("id", "=", 1).executeTakeFirst();
        if (!row) return;
        const { plugins: _removed, ...mappings } = fromJson<Record<string, unknown>>(row.mappings);
        await db.updateTable("multiTenantSourceMapping").set({ mappings: toJson(mappings) }).where("id", "=", 1).execute();
      },
    },
  }),
};

export async function openMarketStore(dataDirectory: string) {
  const database = await openModule<Tables>(dataDirectory, schema);
  if (!database) return;
  const { db } = database;
  return {
    async getSourceMapping() {
      const row = await db.selectFrom("multiTenantSourceMapping").selectAll().where("id", "=", 1).executeTakeFirst();
      return row && { mappings: fromJson<unknown>(row.mappings), revision: row.revision };
    },
    // 版本号为 0 时新建，否则按版本号条件更新；别人先保存过时返回 false。
    async writeSourceMapping(mappings: Record<string, unknown>, expectedRevision: number) {
      if (expectedRevision === 0) {
        try {
          await db.insertInto("multiTenantSourceMapping").values({ id: 1, mappings: toJson(mappings), revision: 1 }).execute();
          return true;
        } catch (error) {
          if (isDuplicate(error)) return false;
          throw error;
        }
      }
      return changed(await db.updateTable("multiTenantSourceMapping").set({ mappings: toJson(mappings), revision: expectedRevision + 1 })
        .where("id", "=", 1).where("revision", "=", expectedRevision).executeTakeFirst()) === 1;
    },
    async createMarketItem(item: Omit<MarketItemRecord, "id">) {
      const result = await db.insertInto("multiTenantMarketItem").values({ ...item, data: toJson(item.data) }).executeTakeFirstOrThrow();
      return Number(result.insertId);
    },
    async listMarketItems(options: ListMarketItemOptions): Promise<{ items: MarketItemRecord[]; total: number }> {
      const filtered = db.selectFrom("multiTenantMarketItem").where(eb => eb.and([
        eb("kind", "=", options.kind), eb("state", "in", options.states),
        ...options.id === undefined ? [] : [eb("id", "=", options.id)],
        ...options.ownerUserId === undefined ? [] : [eb("ownerUserId", "=", options.ownerUserId)],
        ...options.search ? [like("title", options.search)] : [],
      ]));
      const total = await count(filtered.select(eb => eb.fn.countAll().as("value")));
      const rows = await filtered.selectAll().orderBy("updatedAt", "desc").orderBy("id", "desc")
        .limit(options.pageSize).offset((options.page - 1) * options.pageSize).execute();
      return { items: rows.map(row => ({ ...row, data: fromJson<Record<string, unknown>>(row.data) })), total };
    },
    // 一个账号在这些状态下的作品数据（统计投稿文件额度时用）。
    async listOwnerWorkData(ownerUserId: string, states: MarketItemRecord["state"][]) {
      const rows = await db.selectFrom("multiTenantMarketItem").select("data")
        .where("kind", "=", "work").where("ownerUserId", "=", ownerUserId).where("state", "in", states).execute();
      return rows.map(row => fromJson<Record<string, unknown>>(row.data));
    },
    // 以 updatedAt 做条件更新，记录在此期间被改过时返回 false。
    async updateMarketItem(id: number, change: MarketItemChange, expectedUpdatedAt: number, at: number) {
      const { data, ...rest } = change;
      return changed(await db.updateTable("multiTenantMarketItem").set({ ...rest, ...data === undefined ? {} : { data: toJson(data) }, updatedAt: at })
        .where("id", "=", id).where("updatedAt", "=", expectedUpdatedAt).executeTakeFirst()) === 1;
    },
  };
}
