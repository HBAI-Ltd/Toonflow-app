import type { Database, SQLQueryBindings } from "bun:sqlite";
import { CompiledQuery, SqliteAdapter, SqliteIntrospector, SqliteQueryCompiler } from "kysely";
import type { DatabaseConnection, Dialect, Driver, Kysely, QueryResult } from "kysely";

const beginSql = "begin immediate";

// Kysely 自带的 SQLite 驱动按 better-sqlite3 的接口写（stmt.reader、数组传参），Bun 自带的 sqlite 接口不同，这里补一个最小的驱动。
class BunSqliteConnection implements DatabaseConnection {
  readonly #client: Database;
  constructor(client: Database) { this.#client = client; }
  async executeQuery<R>({ sql, parameters, query }: CompiledQuery): Promise<QueryResult<R>> {
    const values = parameters as SQLQueryBindings[];
    // 只重试事务外的查询和取得写锁的操作，不重放写入、提交或事务中的语句。
    const canWait = !this.#client.inTransaction && (sql === beginSql || query.kind === "SelectQueryNode");
    for (let attempt = 0; ; attempt++) {
      try {
        const statement = this.#client.query(sql);
        if (statement.columnNames.length) return { rows: statement.all(...values) as R[] };
        const { changes, lastInsertRowid } = statement.run(...values);
        return { rows: [], numAffectedRows: BigInt(changes), insertId: BigInt(lastInsertRowid) };
      } catch (cause) {
        if (!canWait || (cause as { code?: string } | null)?.code !== "SQLITE_BUSY" || attempt >= 9) throw cause;
        await Bun.sleep(Math.min(200, 10 * 2 ** attempt) + Math.floor(Math.random() * 20));
      }
    }
  }
  async *streamQuery<R>(): AsyncIterableIterator<QueryResult<R>> { throw new Error("SQLite 数据源不支持流式查询"); }
}

// 只有一个连接：同一时间只给一个查询或事务用，其他的排队，避免两个请求的事务交错在同一个连接上。
class BunSqliteDriver implements Driver {
  readonly #client: Database;
  readonly #connection: BunSqliteConnection;
  #queue = Promise.resolve();
  #release: (() => void) | undefined;
  constructor(client: Database) {
    this.#client = client;
    this.#connection = new BunSqliteConnection(client);
  }
  async init() {
    // ACT: 单次同步等待限制为 50ms。多个进程偶尔交接本机库时，较长的写锁等待放到事务开始之前。
    this.#client.exec("pragma busy_timeout = 50");
  }
  async acquireConnection() {
    let release!: () => void;
    const previous = this.#queue;
    this.#queue = new Promise(resolve => { release = resolve; });
    await previous;
    this.#release = release;
    return this.#connection;
  }
  async releaseConnection() {
    const release = this.#release;
    this.#release = undefined;
    release?.();
  }
  // 事务开始就拿写锁，读后写不会和别的连接互相等待。
  async beginTransaction(connection: DatabaseConnection) { await connection.executeQuery(CompiledQuery.raw(beginSql)); }
  async commitTransaction(connection: DatabaseConnection) { await connection.executeQuery(CompiledQuery.raw("commit")); }
  async rollbackTransaction(connection: DatabaseConnection) { await connection.executeQuery(CompiledQuery.raw("rollback")); }
  async destroy() { this.#client.close(); }
}

export class BunSqliteDialect implements Dialect {
  readonly #client: Database;
  constructor(client: Database) { this.#client = client; }
  createAdapter() { return new SqliteAdapter(); }
  createDriver() { return new BunSqliteDriver(this.#client); }
  createQueryCompiler() { return new SqliteQueryCompiler(); }
  createIntrospector(db: Kysely<unknown>) { return new SqliteIntrospector(db); }
}
