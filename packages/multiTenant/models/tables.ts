import { changed, columnTypes, createIndex, engine, fromJson, isDuplicate, numeric, openModule, sql, toJson } from "@toonflow/multi-tenant-scaffold";
import type { Json, ModuleSchema, SqlBool } from "@toonflow/multi-tenant-scaffold";

// 模型服务模块自己的表、迁移和查询。
type Tables = {
  // 模型路由、供应商与平台云端凭据：单行 JSON 加版本号（密钥类内容以密文放在里面）。
  multiTenantModelRouting: { id: number; configuration: Json; revision: number };
  // 模型转发目标的熔断状态，多实例共用：键是“路由编号 + 目标”的 SHA-256，行数随路由与目标的组合固定，不需要清理。
  // failures 是连续失败次数，openUntil 非 0 表示熔断过（到期前跳过），probeUntil 非 0 表示冷却已到、某个实例正在试探，到这个时间还没结束就再放行一次。
  multiTenantModelCircuit: { circuitKey: string; routeId: string; target: Json; failures: number; openUntil: number; probeUntil: number; updatedAt: number };
};

export type ModelCircuitFailure = { circuitKey: string; routeId: string; target: Record<string, unknown>; threshold: number; openUntil: number; at: number };

const schema: ModuleSchema = {
  name: "models",
  migrations: dialect => ({
    "0001Baseline": {
      async up(db) {
        const type = columnTypes(dialect);
        await db.schema.createTable("multiTenantModelRouting")
          .addColumn("id", "integer", column => column.primaryKey())
          .addColumn("configuration", type.json, column => column.notNull())
          .addColumn("revision", "integer", column => column.notNull())
          .$call(engine(dialect)).execute();
        await db.schema.createTable("multiTenantModelCircuit")
          .addColumn("circuitKey", type.varchar(64), column => column.primaryKey())
          .addColumn("routeId", type.varchar(36), column => column.notNull())
          .addColumn("target", type.json, column => column.notNull())
          .addColumn("failures", "integer", column => column.notNull())
          .addColumn("openUntil", "bigint", column => column.notNull())
          .addColumn("probeUntil", "bigint", column => column.notNull())
          .addColumn("updatedAt", "bigint", column => column.notNull())
          .$call(engine(dialect)).execute();
        await createIndex(db, "multiTenantModelCircuitRouteId", "multiTenantModelCircuit", ["routeId"]);
      },
    },
  }),
};

export type ModelStore = NonNullable<Awaited<ReturnType<typeof openModelStore>>>;

export async function openModelStore(dataDirectory: string) {
  const database = await openModule<Tables>(dataDirectory, schema);
  if (!database) return;
  const { db, mysql } = database;
  return {
    async getModelRouting() {
      const row = await db.selectFrom("multiTenantModelRouting").selectAll().where("id", "=", 1).executeTakeFirst();
      return row && { configuration: fromJson<unknown>(row.configuration), revision: row.revision };
    },
    // 版本号为 0 时新建，否则按版本号条件更新；别人先保存过时返回 false。
    async writeModelRouting(configuration: Record<string, unknown>, expectedRevision: number) {
      if (expectedRevision === 0) {
        try {
          await db.insertInto("multiTenantModelRouting").values({ id: 1, configuration: toJson(configuration), revision: 1 }).execute();
          return true;
        } catch (error) {
          if (isDuplicate(error)) return false;
          throw error;
        }
      }
      return changed(await db.updateTable("multiTenantModelRouting").set({ configuration: toJson(configuration), revision: expectedRevision + 1 })
        .where("id", "=", 1).where("revision", "=", expectedRevision).executeTakeFirst()) === 1;
    },
    /** 有失败记录或熔断过的目标；传路由编号时只查这条路由。 */
    async listModelCircuits(routeId?: string) {
      return (await db.selectFrom("multiTenantModelCircuit").selectAll()
        .where(eb => eb.and([eb.or([eb("failures", ">", 0), eb("openUntil", ">", 0)]), ...routeId ? [eb("routeId", "=", routeId)] : []])).execute())
        .map(row => ({ ...row, failures: numeric(row.failures), openUntil: numeric(row.openUntil), probeUntil: numeric(row.probeUntil), target: fromJson<Record<string, unknown>>(row.target) }));
    },
    /** 冷却已到的目标抢占一次试探；已有实例在试探或仍在冷却时返回 false。 */
    async claimModelCircuitProbe(circuitKey: string, at: number, probeUntil: number) {
      return changed(await db.updateTable("multiTenantModelCircuit").set({ probeUntil, updatedAt: at })
        .where("circuitKey", "=", circuitKey).where("openUntil", ">", 0).where("openUntil", "<=", at).where("probeUntil", "<=", at).executeTakeFirst()) === 1;
    },
    // 记一次失败：连续失败达到次数或试探又失败时熔断到 openUntil。一条语句完成，多实例并发时不丢计数。
    // 更新的取值都基于更新前的行：MySQL 的 on duplicate key update 按书写顺序赋值、后面的表达式会读到前面已经改过的列，
    // 所以 failures 放在最后，probeUntil、openUntil 只读未改过的列。
    async recordModelCircuitFailure(failure: ModelCircuitFailure) {
      const opening = sql<SqlBool>`${sql.ref("openUntil")} > 0 or ${sql.ref("failures")} + 1 >= ${failure.threshold}`;
      const update = {
        probeUntil: sql<number>`case when ${opening} then 0 else ${sql.ref("probeUntil")} end`,
        openUntil: sql<number>`case when ${opening} then ${failure.openUntil} else ${sql.ref("openUntil")} end`,
        updatedAt: failure.at,
        failures: sql<number>`${sql.ref("failures")} + 1`,
      };
      const insert = db.insertInto("multiTenantModelCircuit").values({ circuitKey: failure.circuitKey, routeId: failure.routeId, target: toJson(failure.target),
        failures: 1, openUntil: failure.threshold <= 1 ? failure.openUntil : 0, probeUntil: 0, updatedAt: failure.at });
      await (mysql ? insert.onDuplicateKeyUpdate(update) : insert.onConflict(conflict => conflict.column("circuitKey").doUpdateSet(update))).execute();
    },
    /** 成功一次就清零。 */
    async resetModelCircuit(circuitKey: string, at: number) {
      await db.updateTable("multiTenantModelCircuit").set({ failures: 0, openUntil: 0, probeUntil: 0, updatedAt: at })
        .where("circuitKey", "=", circuitKey).where(eb => eb.or([eb("failures", ">", 0), eb("openUntil", ">", 0)])).execute();
    },
  };
}
