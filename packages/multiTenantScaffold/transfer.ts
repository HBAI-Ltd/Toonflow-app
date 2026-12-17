import { isDeepStrictEqual } from "node:util";
import { sql } from "kysely";
import type { Kysely } from "kysely";
import { connectTo, databaseConnectionSchema, databaseTarget, openConnection } from "./connection";
import type { Connection, DatabaseConnection } from "./connection";
import { migrate } from "./database";
import { assertDatabaseSecret } from "./secret";

// 切换数据库：SQLite 与 MySQL 之间，或换一个 MySQL 库。先在空的目标库里用各模块同一套迁移建表，再逐表复制、核对内容和行数，
// 最后由宿主把新的驱动配置写进启动配置，重新启动后生效。原来的库原样留着当备份，这里不删除任何数据。

export type TransferProgress = { tables: number; done: number; table: string; rows: number };

function fail(message: string, status: number): never { throw Object.assign(new Error(message), { status }); }

/** 两组连接参数指的是不是同一个库（SQLite 比文件名，MySQL 比地址、端口与库名）。 */
export function sameDatabase(left: DatabaseConnection, right: DatabaseConnection) {
  if (left.engine === "sqlite") return right.engine === "sqlite" && left.file.toLowerCase() === right.file.toLowerCase();
  return right.engine === "mysql" && left.host.toLowerCase() === right.host.toLowerCase() && left.port === right.port && left.database === right.database;
}

// 连接失败的常见原因说成人话；原始错误里可能有地址和账号，不往外带。
function connectionError(error: unknown): never {
  if ((error as { status?: number }).status) throw error;
  const code = String((error as { code?: unknown }).code ?? "");
  const message: Record<string, string> = {
    ECONNREFUSED: "连不上数据库：地址或端口不对，或者数据库没有启动",
    ENOTFOUND: "连不上数据库：找不到这个地址",
    ETIMEDOUT: "连接数据库超时，请检查地址、端口、网络和数据库的白名单（安全组）",
    ER_ACCESS_DENIED_ERROR: "数据库拒绝登录：账号或密码不对，或者这台电脑的地址不在允许登录的范围里",
    ER_BAD_DB_ERROR: "数据库里没有这个库，请先建好",
    ER_DBACCESS_DENIED_ERROR: "这个账号没有访问这个库的权限",
    ER_SECURE_TRANSPORT_REQUIRED: "数据库要求加密连接，请打开加密连接",
    HANDSHAKE_NO_SSL_SUPPORT: "数据库没有开启 SSL 加密，请先在数据库那边开启，或者关掉加密连接",
    HANDSHAKE_SSL_ERROR: "加密连接失败，请检查证书",
    ERR_TLS_CERT_ALTNAME_INVALID: "证书上的地址和填写的地址对不上",
    CERT_HAS_EXPIRED: "数据库的证书已经过期",
    UNABLE_TO_VERIFY_LEAF_SIGNATURE: "数据库的证书不是这张 CA 证书签发的，请检查 CA 证书",
    UNABLE_TO_GET_ISSUER_CERT_LOCALLY: "数据库的证书不是这张 CA 证书签发的，请检查 CA 证书",
    SELF_SIGNED_CERT_IN_CHAIN: "数据库的证书不是这张 CA 证书签发的，请检查 CA 证书",
    DEPTH_ZERO_SELF_SIGNED_CERT: "数据库用的是自签名证书，请填写它的 CA 证书",
  };
  fail(message[code] ?? `连接数据库失败${/^[A-Z_]{2,64}$/.test(code) ? `（${code}）` : ""}`, 400);
}

const tableName = (name: string) => /^multiTenant[A-Za-z0-9]+$/i.test(name);

// 仅含其他表的库既不能作为空库迁入，也不能直接保存为多租户连接。
async function emptyDatabase(connection: Connection) {
  const tables = await connection.kysely.introspection.getTables({ withInternalKyselyTables: true });
  if (tables.length && !tables.some(table => tableName(table.name))) fail("目标库已存在其他表，请选择空库或已有的多租户数据库", 409);
  return !tables.length;
}

// MySQL 可配置为统一存储小写表名。匹配时忽略大小写，读写仍用两端各自的实际表名。
async function dataTables(connection: Connection) {
  const tables = await connection.kysely.introspection.getTables();
  // 新库只初始化自己的协调行，不能继承旧库的迁移锁、在线进程或切换去向。
  return tables.filter(table => tableName(table.name) && !/Migration(Lock)?$/i.test(table.name) && !/^multiTenantDeployment$/i.test(table.name))
    .map(table => ({
      name: table.name,
      json: new Set(table.columns.filter(column => column.dataType.toLowerCase() === "json").map(column => column.name)),
    }));
}

async function primaryKey(connection: Connection, table: string) {
  if (connection.dialect === "sqlite") {
    const rows = (await sql<{ name: string; pk: number }>`select name, pk from pragma_table_info(${table})`.execute(connection.kysely)).rows;
    return rows.filter(row => row.pk > 0).sort((left, right) => left.pk - right.pk).map(row => row.name);
  }
  const rows = (await sql<{ name: string }>`select column_name as name from information_schema.key_column_usage
    where table_schema = database() and table_name = ${table} and constraint_name = 'PRIMARY' order by ordinal_position`.execute(connection.kysely)).rows;
  return rows.map(row => row.name);
}

async function rowCount(db: Kysely<any>, table: string) {
  const row = await db.selectFrom(table).select(eb => eb.fn.countAll<number | string>().as("count")).executeTakeFirstOrThrow();
  return Number(row.count);
}

// 两端对文本的排序规则可能不同，按本批主键找回对应行。MySQL JSON 列比较解析后的值，忽略对象的键顺序。
async function verifyBatch(db: Kysely<any>, table: string, keys: string[], json: Set<string>, values: Record<string, unknown>[]) {
  const select = db.selectFrom(table).selectAll();
  const rows = await (keys.length === 1
    ? select.where(keys[0], "in", values.map(row => row[keys[0]]))
    : select.where(eb => eb.or(values.map(row => eb.and(keys.map(column => eb(column, "=", row[column]))))))).execute();
  const key = (row: Record<string, unknown>) => JSON.stringify(keys.map(column => row[column]));
  const actual = new Map(rows.map(row => [key(row), row]));
  for (const row of values) {
    const stored = actual.get(key(row));
    for (const column of json) {
      if (typeof row[column] === "string") row[column] = JSON.parse(row[column]);
    }
    if (!stored || !isDeepStrictEqual(row, { ...stored })) fail(`复制后内容对不上（${table}），没有切换`, 500);
  }
}

// create 为真时 SQLite 的库文件不存在就建一个空的；为假且文件不存在时返回 undefined。
async function connectTarget(dataDirectory: string, target: DatabaseConnection, create: boolean) {
  try {
    const connection = await connectTo(dataDirectory, target, create);
    if (connection) await sql`select 1`.execute(connection.kysely);
    return connection;
  } catch (error) { return connectionError(error); }
}

/** 测试能不能连上目标库，并看它是不是空的（迁移只往空库里复制，只改连接时目标库里要已经有数据）。SQLite 的库文件还不存在时算空的，测试时不建文件。 */
export async function testDatabase(dataDirectory: string, input: DatabaseConnection, switching = false) {
  const target = databaseConnectionSchema.parse(input);
  const connection = await connectTarget(dataDirectory, target, false);
  if (!connection) return { empty: true };
  try {
    const empty = await emptyDatabase(connection);
    if (switching && !empty && target.engine === "mysql") {
      const tables = await connection.kysely.introspection.getTables();
      if (tables.some(table => table.name.toLowerCase() === "multitenantdeployment")) {
        const row = await connection.kysely.selectFrom("multiTenantDeployment").select("state").where("id", "=", 1).executeTakeFirstOrThrow();
        const state = JSON.parse(row.state);
        if (state.retired || state.operation) fail("目标库已迁出或正在切换，请选择当前使用的数据库", 409);
      }
    }
    return { empty };
  }
  finally { await connection.kysely.destroy(); }
}

/** 迁移前先确认：目标不是当前正在用的库、连得上、而且是空的。不满足时直接报错，不开始迁移。 */
export async function assertTransferTarget(dataDirectory: string, input: DatabaseConnection) {
  const target = databaseConnectionSchema.parse(input);
  const current = (await openConnection(dataDirectory))?.target ?? databaseTarget(dataDirectory);
  if (sameDatabase(current, target)) fail("目标就是当前正在用的数据库", 400);
  // 用 MySQL 时加密密钥只取环境变量（secret.ts）：没配置就迁过去，重启后加密保存的设置（供应商、云端凭据、支付密钥）都解不开。
  // 配置了的话，现在这个进程用的已经是它，迁过去前后是同一把密钥。
  if (target.engine === "mysql" && process.env.TOONFLOW_MULTI_TENANT_SECRET === undefined) {
    fail("迁移到 MySQL 前要先配置环境变量 TOONFLOW_MULTI_TENANT_SECRET 并重新启动服务，值用数据目录 multiTenant/modelSecret.key 里的内容", 409);
  }
  if (target.engine === "mysql") assertDatabaseSecret();
  if (!(await testDatabase(dataDirectory, target)).empty) fail("目标数据库不是空的，请换一个空库", 409);
}

/**
 * 先在空库用各模块的迁移建表，再按主键顺序逐表分批复制、回读核对。调用方负责在复制期间挡住写操作。
 */
export async function copyDatabase(dataDirectory: string, input: DatabaseConnection, progress: (value: TransferProgress) => void) {
  const targetConnection = databaseConnectionSchema.parse(input);
  const source = await openConnection(dataDirectory) ?? fail("还没有多租户数据库", 409);
  if (sameDatabase(source.target, targetConnection)) fail("目标就是当前正在用的数据库", 400);
  // 先确认每个模块升级成功，再打开目标库，失败时不遗留部分建表的目标。
  const modules = [...source.migrated.values()];
  await Promise.all(modules.map(item => item.task));
  const target = await connectTarget(dataDirectory, targetConnection, true) ?? fail("目标数据库打不开", 400);
  try {
    if (!await emptyDatabase(target)) fail("目标数据库不是空的，请换一个空库", 409);
    const sourceTables = await dataTables(source);
    for (const { schema } of modules) await migrate(target, schema);
    const targetTables = new Map((await dataTables(target)).map(table => [table.name.toLowerCase(), table]));
    const copied = sourceTables.filter(table => targetTables.has(table.name.toLowerCase()));
    const skipped = sourceTables.filter(table => !targetTables.has(table.name.toLowerCase())).map(table => table.name);
    // 停用模块后重启，当前进程可能没有登记它的建表迁移。只允许跳过空表。
    const missing: string[] = [];
    for (const table of skipped) {
      const row = await source.kysely.selectFrom(table).select(eb => eb.lit(1).as("found")).limit(1).executeTakeFirst();
      if (row) missing.push(table);
    }
    if (missing.length) fail(`原库中的表（${missing.join("、")}）仍有数据，目标库缺少对应的表，已停止迁移。请启用对应模块后换一个空库重试。`, 409);
    if (!copied.length) fail("当前数据库没有可以迁移的多租户表", 409);
    const report: { table: string; rows: number }[] = [];
    // ACT: 按主键排序分页读（每批 500 行，offset 翻页），大表会越翻越慢；数据量很大时改成按主键游标翻页。
    for (const [index, { name: table, json }] of copied.entries()) {
      progress({ tables: copied.length, done: index, table, rows: 0 });
      const order = await primaryKey(source, table);
      if (!order.length) fail(`数据表没有主键（${table}），无法核对迁移结果`, 409);
      const destination = targetTables.get(table.toLowerCase())!;
      let rows = 0;
      for (;;) {
        let query = source.kysely.selectFrom(table).selectAll();
        for (const column of order) query = query.orderBy(column);
        const batch = await query.limit(500).offset(rows).execute();
        if (!batch.length) break;
        const values = batch.map(row => Object.fromEntries(Object.entries(row).map(([column, value]) => [column, value !== null && json.has(column) ? JSON.stringify(value) : value])));
        await target.kysely.insertInto(destination.name).values(values).execute();
        await verifyBatch(target.kysely, destination.name, order, destination.json, values);
        rows += batch.length;
        progress({ tables: copied.length, done: index, table, rows });
      }
      const [expected, actual] = await Promise.all([rowCount(source.kysely, table), rowCount(target.kysely, destination.name)]);
      if (rows !== expected || expected !== actual) fail(`复制后行数对不上（${table}：原库 ${expected} 行，新库 ${actual} 行），没有切换`, 500);
      report.push({ table, rows: actual });
    }
    progress({ tables: copied.length, done: copied.length, table: "", rows: 0 });
    return { tables: report, skipped };
  } finally { await target.kysely.destroy(); }
}
