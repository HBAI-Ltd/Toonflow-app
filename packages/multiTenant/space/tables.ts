import { changed, columnTypes, engine, isDuplicate, openModule } from "@toonflow/multi-tenant-scaffold";
import type { Kysely, ModuleSchema } from "@toonflow/multi-tenant-scaffold";

// 沿用历史表名与主键。工作区启动时先完成原建表迁移，空间模块接管读写，不复制、清空或重建表。
// 后续变更使用独立的 space 迁移历史。模块停用后，原库及跨库迁移都保留这些表。
type Tables = {
  // 账号单独设置的项目空间上限（MB）：为空或没有这一行时使用默认上限，0 表示不限制。
  multiTenantProjectQuota: { userId: string; storageLimitMb: number | null };
  // 成员项目空间的默认上限（MB），0 表示不限制。
  multiTenantProjectSettings: { id: number; defaultStorageLimitMb: number };
  multiTenantSpaceWrite: { userId: string; token: string; expiresAt: number };
};

const schema: ModuleSchema = {
  name: "space",
  migrations: dialect => ({
    "0001WriteLease": {
      async up(db) {
        const type = columnTypes(dialect);
        await db.schema.createTable("multiTenantSpaceWrite")
          .addColumn("userId", type.varchar(36), column => column.primaryKey())
          .addColumn("token", type.varchar(36), column => column.notNull())
          .addColumn("expiresAt", "bigint", column => column.notNull())
          .$call(engine(dialect)).execute();
      },
    },
  }),
};

export async function openSpaceStore(dataDirectory: string) {
  const database = await openModule<Tables>(dataDirectory, schema);
  if (!database) return;
  const { db, mysql } = database;
  return {
    // 与实际写文件使用同一事务。核对令牌和有效期后锁定该行，提交或回滚前其他实例不能接管。
    async verify(transaction: unknown, userId: string, token: string) {
      const trx = transaction as Kysely<Tables>;
      const row = await database.locked(trx.selectFrom("multiTenantSpaceWrite").selectAll().where("userId", "=", userId)).executeTakeFirst();
      if (row?.token !== token || Number(row.expiresAt) <= Date.now()) {
        throw Object.assign(new Error("写入授权已失效，请重新保存"), { status: 409, code: "ESTALE" });
      }
    },
    // 账号维度的写入租约。条件更新只允许一个实例获得写权，不持事务等待文件读写。
    async acquire(userId: string, token: string, now: number, expiresAt: number) {
      const previous = await db.selectFrom("multiTenantSpaceWrite").selectAll().where("userId", "=", userId).executeTakeFirst();
      if (!previous) {
        try {
          await db.insertInto("multiTenantSpaceWrite").values({ userId, token, expiresAt }).execute();
          return true;
        } catch (error) {
          if (isDuplicate(error)) return;
          throw error;
        }
      }
      if (Number(previous.expiresAt) > now) return;
      const result = await db.updateTable("multiTenantSpaceWrite").set({ token, expiresAt }).where("userId", "=", userId)
        .where("token", "=", previous.token).where("expiresAt", "<=", now).executeTakeFirst();
      return changed(result) === 1;
    },
    async renew(userId: string, token: string, expiresAt: number) {
      const result = await db.updateTable("multiTenantSpaceWrite").set({ expiresAt })
        .where("userId", "=", userId).where("token", "=", token).where("expiresAt", ">", 0).executeTakeFirst();
      return changed(result) === 1;
    },
    /** 这些账号单独设置的上限；没有单独设置的账号不在结果里。 */
    async getStorageLimits(userIds: string[]) {
      if (!userIds.length) return [];
      return db.selectFrom("multiTenantProjectQuota").selectAll().where("userId", "in", userIds).where("storageLimitMb", "is not", null).execute();
    },
    /** 默认上限；还没设置过时是 0（不限制）。 */
    async getDefaultStorageLimit() {
      return (await db.selectFrom("multiTenantProjectSettings").select("defaultStorageLimitMb").where("id", "=", 1).executeTakeFirst())?.defaultStorageLimitMb ?? 0;
    },
    async setDefaultStorageLimit(limit: number) {
      const insert = db.insertInto("multiTenantProjectSettings").values({ id: 1, defaultStorageLimitMb: limit });
      await (mysql ? insert.onDuplicateKeyUpdate({ defaultStorageLimitMb: limit })
        : insert.onConflict(conflict => conflict.column("id").doUpdateSet({ defaultStorageLimitMb: limit }))).execute();
    },
    // limit 为 null 时恢复使用默认上限：这一行留着，只把值清空。
    async setStorageLimit(userId: string, limit: number | null) {
      const insert = db.insertInto("multiTenantProjectQuota").values({ userId, storageLimitMb: limit });
      await (mysql ? insert.onDuplicateKeyUpdate({ storageLimitMb: limit })
        : insert.onConflict(conflict => conflict.column("userId").doUpdateSet({ storageLimitMb: limit }))).execute();
    },
  };
}
