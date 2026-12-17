import { dirname, isAbsolute, relative, resolve } from "node:path";
import { lstat, mkdir, open, realpath } from "@toonflow/file";
import { Kysely, MysqlDialect, sql } from "kysely";
import { z } from "zod";
import { BunSqliteDialect } from "./bunSqlite";
import type { SqlDialect } from "./columns";
import type { ModuleSchema } from "./database";

// 多租户数据库和文件存储一样由驱动接入：宿主按本机启动配置（startup.json 的 database 或环境变量）选好驱动，驱动把它自己的配置
// 换成下面的连接参数，宿主在启动时登记给基座（useDatabase）。表结构和迁移只按 SQLite 与 MySQL 两种写，所以连接参数也只有这两种。
export const databaseConnectionSchema = z.discriminatedUnion("engine", [
  // SQLite：多租户数据区（数据目录下的 multiTenant）里的一个库文件。
  z.strictObject({ engine: z.literal("sqlite"), file: z.string().min(1).max(255).regex(/^[^\\/:*?"<>|\u0000-\u001f]+$/) }),
  z.strictObject({
    engine: z.literal("mysql"), host: z.string().min(1).max(255), port: z.number().int().min(1).max(65535),
    database: z.string().min(1).max(64), user: z.string().min(1).max(255), password: z.string().max(4096),
    // 加密连接：ca 是签发服务端证书的 CA（PEM，可以多张连在一起），不填时用系统信任的证书；
    // verifyHostname 为 false 时只核对证书链、不核对证书上的地址（相当于 MySQL 客户端的 VERIFY_CA），默认两样都核对。
    tls: z.strictObject({ ca: z.string().min(1).max(1024 * 1024).optional(), verifyHostname: z.boolean().optional() }).optional(),
  }),
]);
export type DatabaseConnection = z.infer<typeof databaseConnectionSchema>;

/**
 * 数据库驱动：一家服务一个，按这家服务自己的官方文档声明配置项、校验配置，再把配置换成连接参数。写法与文件存储驱动相同。
 * 这个类型还抄在生成驱动的提示词里（apps/web/src/pages/multiTenant/database/driverPrompt.ts），改动时一起改。
 */
export type DatabaseDriver = {
  /** 驱动标识，小驼峰；写进启动配置，也用来拼环境变量名。 */
  name: string;
  displayName: string;
  version?: string;
  description?: string;
  /** 配置表单，写法与工具插件的 configRules 相同（form-create 规则）。密码输入项（props.type 为 "password"）视为密钥：界面不回显，留空表示沿用已保存的。 */
  configRules: Record<string, unknown>[];
  /** 校验并规整配置；不合法时抛出带说明的错误。 */
  validateConfig(config: Record<string, unknown>): Record<string, unknown>;
  /** 把规整后的配置换成连接参数。 */
  connection(config: Record<string, unknown>): DatabaseConnection;
  /** 给界面看的一行摘要，例如“账号@地址:端口/库名”；不得包含密码。 */
  describe?(config: Record<string, unknown>): string;
};

// 先让持有这个连接的后台任务退出，再关闭驱动。独立的迁库连接不会触发运行库的回调。
class TenantDatabase extends Kysely<any> {
  readonly beforeClose = new Set<() => Promise<void>>();
  forget?: () => void;
  private closing?: Promise<void>;

  override destroy() {
    return this.closing ??= this.closePool();
  }

  private async closePool() {
    try {
      await Promise.all(Array.from(this.beforeClose, stop => stop()));
    } finally {
      this.beforeClose.clear();
      this.forget?.();
      await super.destroy();
    }
  }
}

// 一个数据目录对应的连接。相同模块的同一份迁移清单仅在这个连接上执行一次。
// target 是打开时用的连接参数（切换数据库后启动配置已经改了，进程重启前用的仍是它）。
export type Connection = {
  kysely: TenantDatabase;
  dialect: SqlDialect;
  migrated: Map<string, { schema: ModuleSchema; names: string[]; task: Promise<void>; failed?: boolean }>;
  target: DatabaseConnection;
};

// 每个数据目录用哪个库，由宿主启动时登记；没有登记时是数据区里默认的 SQLite 文件。配置出了问题时登记的是说明，用到数据库时报出来。
const defaultTarget: DatabaseConnection = { engine: "sqlite", file: "multiTenant.sqlite" };
const targets = new Map<string, DatabaseConnection | string>();

/** 宿主启动时登记这个数据目录用的数据库；给 problem 表示配置有问题，之后打开数据库一律报这句说明（503）。 */
export function useDatabase(dataDirectory: string, target: DatabaseConnection | { problem: string }) {
  targets.set(resolve(dataDirectory), "problem" in target ? target.problem : databaseConnectionSchema.parse(target));
}

/** 这个数据目录登记的数据库。 */
export function databaseTarget(dataDirectory: string) {
  const target = targets.get(resolve(dataDirectory)) ?? defaultTarget;
  if (typeof target === "string") throw Object.assign(new Error(target), { status: 503 });
  return target;
}

// 同一数据目录只打开一次，所有模块共用这一个连接（SQLite 一个连接、MySQL 一个连接池）。
// SQLite 的库文件还没有时不缓存，之后建了库再打开能拿到新的连接。
const opened = new Map<string, Promise<Connection | undefined>>();
export async function openConnection(dataDirectory: string, create = false): Promise<Connection | undefined> {
  const key = resolve(dataDirectory);
  const cached = opened.get(key);
  if (cached) {
    const current = await cached.catch(() => undefined);
    if (current || !create) return current;
  }
  const opening = (async () => connectTo(dataDirectory, databaseTarget(dataDirectory), create))();
  opened.set(key, opening);
  try {
    const current = await opening;
    const forget = () => { if (opened.get(key) === opening) opened.delete(key); };
    if (current) current.kysely.forget = forget;
    else forget();
    return current;
  } catch (error) {
    if (opened.get(key) === opening) opened.delete(key);
    throw error;
  }
}

// 多租户数据区：data/multiTenant，SQLite 库在这里。
function dataArea(dataDirectory: string) { return resolve(dataDirectory, "multiTenant"); }

// 复用业务连接池，连接池耗尽也会影响就绪状态。探测不建库、不运行迁移。
export async function probeDatabase(dataDirectory: string) {
  const connection = await openConnection(dataDirectory);
  if (!connection) return false;
  await sql`select 1`.execute(connection.kysely);
  return true;
}

/**
 * 按给定的连接参数连接，不经缓存（切换数据库时连目标库用）。SQLite 的库文件必须在多租户数据区里；
 * create 为真时数据区和库文件不存在就建一个空的，否则不存在时返回 undefined。MySQL 只建连接池，第一次查询时才真正连上。
 */
export async function connectTo(dataDirectory: string, target: DatabaseConnection, create: boolean): Promise<Connection | undefined> {
  if (target.engine === "mysql") {
    const { createPool } = await import("mysql2");
    const { tls } = target;
    // mysql2 只在 verifyIdentity 为真时核对证书上的地址；rejectUnauthorized 核对证书链。
    const ssl = tls && { ...(tls.ca ? { ca: tls.ca } : {}), rejectUnauthorized: true, verifyIdentity: tls.verifyHostname !== false };
    const pool = createPool({
      host: target.host, port: target.port, database: target.database, user: target.user, password: target.password, connectionLimit: 5, ...(ssl ? { ssl } : {}),
    });
    return { kysely: new TenantDatabase({ dialect: new MysqlDialect({ pool }) }), dialect: "mysql", migrated: new Map(), target };
  }
  const directory = dataArea(dataDirectory);
  if (create) await mkdir(directory, { recursive: true, mode: 0o700 });
  else if (!await lstat(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  })) return;
  const file = resolve(directory, target.file);
  const path = relative(directory, file);
  if (!path || isAbsolute(target.file) || path === ".." || path.startsWith("../") || path.startsWith("..\\") || isAbsolute(path)) {
    throw new Error("SQLite 数据库必须位于多租户数据目录内");
  }
  if (await realpath(dirname(file)) !== await realpath(directory)) throw new Error("SQLite 数据库必须位于多租户数据目录内");
  if (create) {
    try { await (await open(file, "wx", 0o600)).close(); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  }
  const fileInfo = await lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!fileInfo) return;
  if (!fileInfo.isFile() || fileInfo.isSymbolicLink()) throw new Error("SQLite 数据库必须是普通文件");
  const { Database: SqliteDatabase } = await import("bun:sqlite");
  return { kysely: new TenantDatabase({ dialect: new BunSqliteDialect(new SqliteDatabase(file, { create: false, strict: true })) }), dialect: "sqlite", migrated: new Map(), target };
}
