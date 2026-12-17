import type { Kysely } from "kysely";
import { Migrator } from "kysely/migration";
import type { Migration } from "kysely/migration";
import type { SqlDialect } from "./columns";
import { openConnection } from "./connection";
import type { Connection } from "./connection";

// 数据基础：每个功能模块自己定义表类型、查询和迁移，经 openModule 取得只认自己那几张表的数据库入口。
// 模块只依赖基座，不直接依赖 ORM；基座里除了账号（accountTables.ts）没有任何业务表。

/** 模块的登记：name 决定迁移记录表的名字，migrations 是它自己的迁移（按名字顺序执行，每个只执行一次）。 */
export type ModuleSchema = { name: string; migrations(dialect: SqlDialect): Record<string, Migration> };
/** 模块拿到的数据库入口：db 只带它自己的表类型。 */
export type ModuleDatabase<Tables> = {
  db: Kysely<Tables>;
  beforeClose(stop: () => Promise<void>): void;
  mysql: boolean;
  /** 事务里锁住读到的行：MySQL 显式 for update；SQLite 的事务开始时已经拿到写锁（begin immediate）。 */
  locked<Query extends { forUpdate(): Query }>(query: Query): Query;
};

function migrationConflict(name: string): never {
  throw Object.assign(new Error(`模块 ${name} 的安装包与已有数据库升级记录不一致。请使用保留完整迁移历史的兼容版本，不能直接切换到旧包。`), { status: 409 });
}

// 每个模块各记各的迁移：记录表是 multiTenant<模块名>Migration，多个实例同时启动时由迁移锁排队。
// 已发布的迁移不再修改，改表结构、清洗数据都在所属模块里新增一个迁移。
export async function migrate(connection: Connection, schema: ModuleSchema) {
  if (!/^[a-z][a-zA-Z0-9]{0,31}$/.test(schema.name)) throw new Error(`多租户模块名称无效：${schema.name}`);
  const table = `multiTenant${schema.name[0]!.toUpperCase()}${schema.name.slice(1)}Migration`;
  const migrator = new Migrator({
    db: connection.kysely, provider: { getMigrations: async () => schema.migrations(connection.dialect) },
    migrationTableName: table, migrationLockTableName: `${table}Lock`,
  });
  const { error, results } = await migrator.migrateToLatest();
  if (!error) return;
  const failed = results?.find(result => result.status === "Error")?.migrationName;
  const reason = error instanceof Error ? error.message : String(error);
  // 冷启动后没有进程内清单，由迁移器核对库中记录。只映射迁移缺失和顺序冲突，其他建表错误保留原诊断。
  if (!failed && /^corrupted migrations: (previously executed migration .+ is missing$|expected previously executed migration )/.test(reason)) {
    migrationConflict(schema.name);
  }
  // 模块的第一个迁移撞上已有的表：库里有这个模块的表却没有一条升级记录，说明库不是按这套迁移建出来的（例如定标准之前的测试版），
  // 照着现在的迁移没法升级。不改动这个库，告诉使用者换一个库。
  const foreign = failed === Object.keys(schema.migrations(connection.dialect)).sort()[0] && /already exists/i.test(reason);
  const advice = foreign ? "库里已经有这个模块的表，却没有它的升级记录，不是当前版本建出来的库，没法自动升级。请在数据目录的 startup.json 里把 database 换成一个新的库，原来的库不会被改动。原因：" : "";
  // 带上状态码，宿主会把这句说明原样返回：升级失败的原因是表结构问题（例如库里已有同名的表），不含连接信息。
  throw Object.assign(new Error(`多租户数据库升级失败（${schema.name}${failed ? ` ${failed}` : ""}）：${advice}${reason}`), { cause: error, status: 503 });
}

/**
 * 打开模块的数据库入口，第一次打开时把这个模块的表升级到最新。还没有数据源配置时返回 undefined；
 * create 为真时先创建多租户数据区和默认的 SQLite 数据源。
 */
export async function openModule<Tables>(dataDirectory: string, schema: ModuleSchema, create = false): Promise<ModuleDatabase<Tables> | undefined> {
  const connection = await openConnection(dataDirectory, create);
  if (!connection) return;
  const previous = connection.migrated.get(schema.name);
  // 热换 UMD 后同名模块可能增加了迁移。只复用相同的清单，清单变化时由迁移器核对完整历史。
  const names = previous?.schema === schema ? previous.names : Object.keys(schema.migrations(connection.dialect)).sort();
  // 已生效的迁移只能追加。拒绝旧包时保留原清单，否则下次搬库会把仍在使用的表当成未安装模块跳过。
  if (previous && !previous.failed && previous.names.some((name, index) => names[index] !== name)) {
    migrationConflict(schema.name);
  }
  if (previous && !previous.failed && previous.names.length === names.length) {
    await previous.task;
  } else {
    const task = previous && !previous.failed ? previous.task.then(() => migrate(connection, schema)) : migrate(connection, schema);
    const entry = { schema, names, task, failed: false };
    connection.migrated.set(schema.name, entry);
    try { await task; }
    catch (error) {
      // MySQL 可能已提交部分 DDL，不能直接复用之前的成功结果。下一次必须重新读库核对。
      entry.failed = true;
      throw error;
    }
  }
  const mysql = connection.dialect === "mysql";
  const db: Kysely<any> = connection.kysely;
  return {
    db: db as Kysely<Tables>, mysql, locked: query => mysql ? query.forUpdate() : query,
    beforeClose(stop) { connection.kysely.beforeClose.add(stop); },
  };
}
