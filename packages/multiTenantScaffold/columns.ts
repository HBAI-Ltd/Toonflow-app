import { sql } from "kysely";
import type { CreateTableBuilder, Kysely } from "kysely";

export type SqlDialect = "sqlite" | "mysql";

// 各模块写迁移时共用的列类型。SQLite 只认类型亲和性，统一用 text／integer；MySQL 用对应的定长、JSON 与大文本类型。
export function columnTypes(dialect: SqlDialect) {
  const mysql = dialect === "mysql";
  const varchar = (length: number) => mysql ? sql.raw(`varchar(${length})`) : sql.raw("text");
  return {
    varchar,
    // 账号名、项目名在 MySQL 下按字节比较，和 SQLite 一样区分大小写。
    name: (length: number) => mysql ? sql.raw(`varchar(${length}) character set utf8mb4 collate utf8mb4_bin`) : sql.raw("text"),
    json: mysql ? sql.raw("json") : sql.raw("text"),
    // 以 Base64 存放的图片，MySQL 需要 mediumtext（最大 16MB）。
    image: mysql ? sql.raw("mediumtext") : sql.raw("text"),
    flag: mysql ? sql.raw("boolean") : sql.raw("integer"),
  };
}

// MySQL 的表统一用 InnoDB：钱包、账本依赖事务与行锁。
export function engine(dialect: SqlDialect) {
  return <T extends string, C extends string>(builder: CreateTableBuilder<T, C>) => dialect === "mysql" ? builder.modifyEnd(sql`engine=InnoDB`) : builder;
}

export async function createIndex(db: Kysely<any>, name: string, table: string, columns: string[]) {
  try {
    await db.schema.createIndex(name).on(table).columns(columns).execute();
  } catch (cause) {
    // MySQL 可能已提交索引，尚未写入迁移记录。SQLite 的 DDL 随迁移事务回滚，冲突照常报错。
    if ((cause as { code?: string })?.code !== "ER_DUP_KEYNAME") throw cause;
    const { rows } = await sql<{ fieldName: string | null }>`
      select case when non_unique = 1 and index_type = 'BTREE' and collation = 'A'
        and sub_part is null and is_visible = 'YES' then column_name end as fieldName
      from information_schema.statistics
      where table_schema = database() and table_name = ${table} and index_name = ${name}
      order by seq_in_index
    `.execute(db);
    if (rows.length !== columns.length || rows.some((row, i) => row.fieldName !== columns[i])) {
      throw new Error(`索引 ${table}.${name} 已存在但定义与迁移不一致，请核对后再升级`, { cause });
    }
  }
}
