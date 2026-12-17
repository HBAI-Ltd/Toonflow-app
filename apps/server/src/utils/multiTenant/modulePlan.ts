import { randomUUID } from "node:crypto";
import { changed, columnTypes, engine, fromJson, isDuplicate, openModule, toJson, type Json, type ModuleSchema } from "@toonflow/multi-tenant-scaffold";
import { approvalSchema } from "@toonflow/multi-tenant-scaffold/extension";
import { z } from "zod";

type InstalledPackage = z.infer<typeof approvalSchema>;
type Tables = {
  multiTenantModulePackages: { site: string; digest: string; metadata: Json; installedAt: number; actor: string };
  multiTenantModulePlan: { site: string; revision: string; selections: Json; updatedAt: number; actor: string };
};
const schema: ModuleSchema = {
  name: "modulePlan",
  migrations: dialect => ({
    "0001ModuleSelection": {
      async up(db) {
        const type = columnTypes(dialect);
        await db.schema.createTable("multiTenantModulePlan").ifNotExists()
          .addColumn("site", type.varchar(64), col => col.primaryKey())
          .addColumn("revision", type.varchar(36), col => col.notNull())
          .addColumn("selections", type.json, col => col.notNull())
          .addColumn("updatedAt", "bigint", col => col.notNull())
          .addColumn("actor", type.varchar(36), col => col.notNull())
          .$call(engine(dialect)).execute();
      },
    },
    "0002InstalledPackages": {
      async up(db) {
        const type = columnTypes(dialect);
        await db.schema.createTable("multiTenantModulePackages").ifNotExists()
          .addColumn("site", type.varchar(64), col => col.notNull())
          .addColumn("digest", type.varchar(64), col => col.notNull())
          .addColumn("metadata", type.json, col => col.notNull())
          .addColumn("installedAt", "bigint", col => col.notNull())
          .addColumn("actor", type.varchar(36), col => col.notNull())
          .addPrimaryKeyConstraint("multiTenantPackageKey", ["site", "digest"])
          .$call(engine(dialect)).execute();
      },
    },
  }),
};
const choice = z.string().regex(/^(off|standard|[a-f0-9]{64})$/);
// 未单独管理安装范围的槽位沿用发行配置。卸载后只允许显式重装的版本，空数组表示本站未安装。
const packageSet = z.strictObject({
  choice,
  installed: z.array(z.string().regex(/^(standard|[a-f0-9]{64})$/)),
}).refine(item => item.choice === "off" || item.installed.includes(item.choice));
const choices = z.record(z.string().regex(/^[a-z][a-zA-Z0-9]{0,63}$/), z.union([choice, packageSet]));
export type ModuleSelections = z.infer<typeof choices>;
export function includesVersion(value: ModuleSelections[string] | undefined, version: string) {
  return typeof value !== "object" || value.installed.includes(version);
}
export const moduleSelection = z.strictObject({
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  slot: z.string().regex(/^[a-z][a-zA-Z0-9]{0,63}$/),
  choice,
});
export const moduleAction = moduleSelection.omit({ choice: true }).extend({ action: z.enum(["uninstall", "restore"]) });
export type ModuleSelection = z.infer<typeof moduleSelection> | z.infer<typeof moduleAction>;
export function planConflict(): never {
  throw Object.assign(new Error("模块清单已变化，请刷新后重新选择"), { status: 409 });
}

// 只登记超管确认安装的版本及其入口声明。脚本和文件路径不写入数据库。
export async function openPlan(directory: string, site: string) {
  const connection = await openModule<Tables>(directory, schema);
  // 首次部署尚未创建管理员时可以没有 SQLite 数据库，此时只使用部署清单。
  if (!connection) return;
  const { db } = connection;
  return {
    beforeClose: connection.beforeClose,
    close: () => db.destroy(),
    async readRevision() {
      if (!connection.mysql) return;
      const row = await db.selectFrom("multiTenantModulePlan").select("revision").where("site", "=", site).executeTakeFirst();
      return row?.revision ?? "";
    },
    async packages(selections: ModuleSelections) {
      const rows = await db.selectFrom("multiTenantModulePackages").select("metadata").where("site", "=", site)
        .orderBy("installedAt").orderBy("digest").execute();
      // 登记表保留安装历史；启动时只恢复本站安装清单中仍然存在的版本。
      return rows.map(row => approvalSchema.parse(fromJson(row.metadata)))
        .filter(item => includesVersion(selections[item.slot], item.digest));
    },
    async read() {
      const row = await db.selectFrom("multiTenantModulePlan").select(["revision", "selections"]).where("site", "=", site).executeTakeFirst();
      return { revision: row?.revision ?? "", selections: choices.parse(row ? fromJson(row.selections) : {}) };
    },
    async save(previous: string, selections: ModuleSelections, actor: string, installed?: InstalledPackage) {
      const next = { revision: randomUUID(), selections: toJson(choices.parse(selections)), updatedAt: Date.now(), actor };
      try {
        await db.transaction().execute(async trx => {
          if (previous) {
            const result = await trx.updateTable("multiTenantModulePlan").set(next).where("site", "=", site)
              .where("revision", "=", previous).executeTakeFirst();
            if (!changed(result)) planConflict();
          } else await trx.insertInto("multiTenantModulePlan").values({ site, ...next }).execute();
          if (installed) {
            const known = await trx.selectFrom("multiTenantModulePackages").select("digest")
              .where("site", "=", site).where("digest", "=", installed.digest).executeTakeFirst();
            if (!known) await trx.insertInto("multiTenantModulePackages").values({
              site, digest: installed.digest, metadata: toJson(installed), installedAt: next.updatedAt, actor,
            }).execute();
          }
        });
      } catch (cause) { if (isDuplicate(cause)) planConflict(); throw cause; }
      return next.revision;
    },
  };
}
