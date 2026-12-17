import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { databaseConnectionSchema, useDatabase, type DatabaseDriver } from "@toonflow/multi-tenant-scaffold";
import { environmentConfig, loadDriverFiles, secretDigest, secretFields } from "@/utils/drivers";
import type { DriverSetting } from "@/utils/multiTenant/startup";
import aliyunRds from "./drivers/aliyunRds";
import awsRds from "./drivers/awsRds";
import huaweiCloudRds from "./drivers/huaweiCloudRds";
import mysql from "./drivers/mysql";
import sqlite from "./drivers/sqlite";
import tencentCloudMysql from "./drivers/tencentCloudMysql";

// 本文件在确定数据目录之前就会被加载，不能引用 conf 或其他依赖数据目录的模块；设置界面用到的读写在 settings.ts。
// 多租户数据库和文件存储一样是可插拔的驱动：内置驱动在这里登记（一家一个，互不相干），数据目录 databaseDrivers/ 下的 <名称>.database.ts 在启动时加载。
const builtinDrivers: DatabaseDriver[] = [sqlite, mysql, aliyunRds, tencentCloudMysql, awsRds, huaweiCloudRds];
const drivers = new Map<string, DatabaseDriver>(builtinDrivers.map(driver => [driver.name, driver]));
/** 没有配置时用的数据库：多租户数据区里的 multiTenant.sqlite。 */
export const defaultDatabase: DriverSetting = { driver: "sqlite", config: { file: "multiTenant.sqlite" } };
let state = { running: defaultDatabase, secretDigest: "", locked: false, unavailable: "", stale: false };

export function getDriver(name: string) { return drivers.get(name); }
/** 外部驱动所在的目录：数据目录下的 databaseDrivers。 */
export function driversDirectory(dataDirectory: string) { return resolve(dataDirectory, "databaseDrivers"); }
// 设置界面安装、卸载驱动后更新登记。正在使用的驱动被换掉时，已经打开的连接还是旧的，重新启动后才换成新的。
export function registerDriver(driver: DatabaseDriver) {
  drivers.set(driver.name, driver);
  if (state.running.driver === driver.name) state.stale = true;
}
export function unregisterDriver(name: string) { drivers.delete(name); }
export function listDrivers() { return [...drivers.values()].map(driver => ({ driver, builtin: builtinDrivers.includes(driver) })); }

const reserved = (name: string) => builtinDrivers.some(driver => driver.name === name);

/** 加载一个驱动文件并核对它导出的是有效驱动；给了 name（启动时按文件名加载）时驱动名称还要与它一致。不合要求时抛出带说明的错误。 */
export async function loadDriverFile(path: string, name?: string) {
  if (name !== undefined && reserved(name)) throw new Error("不能与内置驱动同名");
  // ACT: 驱动和工具插件一样是可信的服务端代码，不是沙箱。
  const driver = (await import(pathToFileURL(path).href) as { default?: DatabaseDriver }).default;
  if (typeof driver?.name !== "string" || !/^[a-z][a-zA-Z0-9]{0,95}$/.test(driver.name) || typeof driver.displayName !== "string" || !driver.displayName
    || !Array.isArray(driver.configRules) || typeof driver.validateConfig !== "function" || typeof driver.connection !== "function") {
    throw new Error("没有导出有效的数据库驱动：须默认导出一个对象，带小驼峰的 name、displayName、configRules、validateConfig 和 connection");
  }
  if (name !== undefined && driver.name !== name) throw new Error("文件名与驱动名称不一致");
  if (reserved(driver.name)) throw new Error("不能与内置驱动同名");
  return driver;
}

/** 按驱动把配置校验、规整后换成连接参数；驱动给出的连接参数不合约定时也报错。 */
export function resolveConnection(driver: DatabaseDriver, input: Record<string, unknown>) {
  const config = driver.validateConfig(input);
  const checked = databaseConnectionSchema.safeParse(driver.connection(config));
  if (!checked.success) throw new Error(`驱动 ${driver.name} 给出的连接参数无效：${checked.error.issues[0]?.path.join(".") ?? ""}`);
  if (process.env.TOONFLOW_CLUSTER === "1" && checked.data.engine === "sqlite") {
    throw new Error("集群不能使用 SQLite，请先在单进程下迁移到共享数据库");
  }
  return { config, target: checked.data };
}

// 多租户数据库在启动时确定，进程运行期间不变。依次取环境变量 TOONFLOW_DATABASE（驱动名称）、本机启动配置里的 database；
// 都没有时是多租户数据区里的 multiTenant.sqlite。这里只登记连接参数，不连接数据库；单机模式下不会用到它。
export async function prepareDatabase(dataDirectory: string, startup: { database?: DriverSetting }) {
  for (const driver of await loadDriverFiles(driversDirectory(dataDirectory), "database", loadDriverFile, "数据库")) drivers.set(driver.name, driver);
  const kind = process.env.TOONFLOW_DATABASE;
  // 由环境变量指定时，设置界面只能看、不能改。
  const requested = kind ? { driver: kind, config: {} } : startup.database ?? defaultDatabase;
  state = { running: requested, secretDigest: "", locked: !!kind, unavailable: "", stale: false };
  const driver = drivers.get(requested.driver);
  try {
    if (!driver) throw new Error(`找不到数据库驱动 ${requested.driver}`);
    const source = kind ? environmentConfig("TOONFLOW_DATABASE", driver) : { names: [], config: requested.config };
    let resolved: ReturnType<typeof resolveConnection>;
    try { resolved = resolveConnection(driver, source.config); }
    catch (error) {
      throw new Error(`${error instanceof Error ? error.message : String(error)}${kind ? `（配置项对应的环境变量：${source.names.join("、")}）` : ""}`);
    }
    useDatabase(dataDirectory, resolved.target);
    const secrets = secretFields(driver);
    state.running = { driver: driver.name, config: Object.fromEntries(Object.entries(resolved.config).filter(([field]) => !secrets.includes(field))) as DriverSetting["config"] };
    state.secretDigest = secretDigest(driver, resolved.config);
  } catch (error) {
    const reason = `多租户数据库不可用：${error instanceof Error ? error.message : String(error)}`;
    // 环境变量配置错误或集群缺少可用的共享数据库时直接拒绝启动。
    if (kind || process.env.TOONFLOW_CLUSTER === "1") throw new Error(reason);
    // 设置界面保存的配置出了问题（驱动文件被拿走、驱动更新后配置不再合法）时只记下原因：单机模式照常启动；
    // 多租户启动时要打开数据库，会带着这句说明停下，不会悄悄换成别的库。要修改得直接改 startup.json 的 database，或删掉它回到默认的 SQLite。
    console.error(`[数据库] ${reason}`);
    state.unavailable = reason;
    useDatabase(dataDirectory, { problem: reason });
  }
}

/** 当前进程正在使用的数据库（不含密码），以及它是否由环境变量锁定。 */
export function databaseState() { return state; }
