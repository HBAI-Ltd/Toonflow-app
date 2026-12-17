import { sql } from "kysely";
import type { ColumnType, Expression, SqlBool } from "kysely";

// 各模块写查询时共用的小工具：两种数据库的取值差异在这里抹平，模块里不再各写一遍。

// 表类型里用的列类型：JSON 列写入 JSON 文本，读出来时 SQLite 给文本、MySQL 给对象（用 fromJson 统一解析）；布尔列存 0／1。
export type Json = ColumnType<unknown, string, string>;
export type NullableJson = ColumnType<unknown, string | null, string | null>;
export type Flag = ColumnType<number, number, number>;
/** 有默认值的列：插入时可以不给。 */
export type Defaulted<T> = ColumnType<T, T | undefined, T>;

export const toJson = (value: unknown) => JSON.stringify(value);
export function fromJson<T>(value: unknown): T { return (typeof value === "string" ? JSON.parse(value) : value) as T; }
export const flag = (value: boolean) => value ? 1 : 0;
/** 计数、求和在 MySQL 下可能是字符串或大整数，统一成数字。 */
export const numeric = (value: unknown) => Number(value ?? 0);
/** LIKE 的通配符按字面匹配：用 ! 转义 %、_ 与它自己。 */
export function like(column: string, search: string): Expression<SqlBool> {
  return sql<SqlBool>`${sql.ref(column)} like ${`%${search.replace(/[!%_]/g, "!$&")}%`} escape '!'`;
}
/** 主键或唯一约束冲突（两种数据库的错误码）。 */
export function isDuplicate(error: unknown) {
  const code = (error as { code?: string }).code;
  return code === "ER_DUP_ENTRY" || code === "SQLITE_CONSTRAINT_PRIMARYKEY" || code === "SQLITE_CONSTRAINT_UNIQUE";
}
/** 更新或删除语句实际影响的行数。 */
export const changed = (result: { numUpdatedRows?: bigint; numDeletedRows?: bigint }) => Number(result.numUpdatedRows ?? result.numDeletedRows ?? 0n);
/** 执行一条只选出 value 的计数或求和语句。 */
export const count = async (query: { executeTakeFirstOrThrow(): Promise<{ value: unknown }> }) => numeric((await query.executeTakeFirstOrThrow()).value);
