import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { mountStorage, type StorageBackend, type StorageDriver } from "@toonflow/file";
import { environmentConfig, loadDriverFiles, secretDigest, secretFields } from "@/utils/drivers";
import type { DriverSetting } from "./config";
import aliyunOss from "./drivers/aliyunOss";
import fnos from "./drivers/fnos";
import s3 from "./drivers/s3";
import tencentCos from "./drivers/tencentCos";

// 本文件在确定数据目录之前就会被加载，不能引用 conf 或其他依赖数据目录的模块；设置界面用到的读写在 settings.ts。
// 云端存储是可插拔的驱动：内置驱动在这里登记（一家一个，互不相干），数据目录 storageDrivers/ 下的 <名称>.storage.ts 在启动时加载。
const builtinDrivers = [aliyunOss, tencentCos, fnos, s3];
const drivers = new Map<string, StorageDriver>(builtinDrivers.map(driver => [driver.name, driver]));
type RunningStorage = { driver: "local" } | { driver: string; config: Record<string, unknown> };
let state: { running: RunningStorage; secretDigest: string; locked: boolean; projectsDirectory: string; unavailable: string; stale: boolean } = {
  running: { driver: "local" }, secretDigest: "", locked: false, projectsDirectory: "", unavailable: "", stale: false,
};

export function getDriver(name: string) { return drivers.get(name); }
/** 外部驱动所在的目录：数据目录下的 storageDrivers。 */
export function driversDirectory(dataDirectory: string) { return resolve(dataDirectory, "storageDrivers"); }
// 设置界面安装、卸载驱动后更新登记。正在使用的驱动被换掉时，已经挂载的后端还是旧的，重新启动后才换成新的。
export function registerDriver(driver: StorageDriver) {
  drivers.set(driver.name, driver);
  if ("config" in state.running && state.running.driver === driver.name) state.stale = true;
}
export function unregisterDriver(name: string) { drivers.delete(name); }
export function listDrivers() { return [...drivers.values()].map(driver => ({ driver, builtin: builtinDrivers.includes(driver) })); }

const reserved = (name: string) => name === "local" || builtinDrivers.some(driver => driver.name === name);

/** 加载一个驱动文件并核对它导出的是有效驱动；给了 name（启动时按文件名加载）时驱动名称还要与它一致。不合要求时抛出带说明的错误。 */
export async function loadDriverFile(path: string, name?: string) {
  if (name !== undefined && reserved(name)) throw new Error("不能与内置驱动同名");
  // ACT: 驱动和工具插件一样是可信的服务端代码，不是沙箱。
  const driver = (await import(pathToFileURL(path).href) as { default?: StorageDriver }).default;
  if (typeof driver?.name !== "string" || !/^[a-z][a-zA-Z0-9]{0,95}$/.test(driver.name) || typeof driver.displayName !== "string" || !driver.displayName
    || !Array.isArray(driver.configRules) || typeof driver.validateConfig !== "function" || typeof driver.createStorage !== "function") {
    throw new Error("没有导出有效的文件存储驱动：须默认导出一个对象，带小驼峰的 name、displayName、configRules、validateConfig 和 createStorage");
  }
  if (name !== undefined && driver.name !== name) throw new Error("文件名与驱动名称不一致");
  if (reserved(driver.name)) throw new Error("不能与内置驱动同名");
  return driver;
}

// 一个驱动文件有问题不影响其他驱动和启动；正在使用它时由挂载给出明确的报错。
async function loadDrivers(dataDirectory: string) {
  for (const driver of await loadDriverFiles(driversDirectory(dataDirectory), "storage", loadDriverFile, "文件存储")) drivers.set(driver.name, driver);
}

function failingBackend(reason: string): StorageBackend {
  const fail = (): never => { throw Object.assign(new Error(reason), { status: 503 }); };
  const rejected = async () => fail();
  return { head: rejected, read: rejected, stream: fail, write: rejected, list: rejected, remove: rejected };
}

// 存储后端的契约里只有 ENOENT、EEXIST 两种属于文件语义的失败；其余（连不上、密钥失效、桶不存在）都是存储本身出了问题，
// 各家客户端给的多是英文通用提示（Bun 的 S3 客户端连不上时只有 "an unexpected error has occurred"），这里统一说清楚。
// ACT: 不区分具体原因，只给一句提示；原因留在服务端日志（cause）里，管理员用设置里的“测试连接”看。
// 读取流的错误出现在传输途中，不经过这里。
function explained(backend: StorageBackend): StorageBackend {
  const explain = (cause: unknown): never => {
    const code = (cause as { code?: unknown } | null)?.code;
    if (code === "ENOENT" || code === "EEXIST") throw cause;
    throw Object.assign(new Error("文件存储暂时无法访问，请稍后重试；如果一直这样，请联系管理员检查文件存储的设置。", { cause }), { status: 503 });
  };
  return {
    probe: backend.probe && (key => backend.probe!(key).catch(explain)),
    head: key => backend.head(key).catch(explain),
    read: (key, range) => backend.read(key, range).catch(explain),
    stream: (key, range) => backend.stream(key, range),
    openResponse: backend.openResponse && ((key, range, signal) => backend.openResponse!(key, range, signal).catch(explain)),
    write: (key, content, options) => backend.write(key, content, options).catch(explain),
    list: (prefix, delimited, limit) => backend.list(prefix, delimited, limit).catch(explain),
    remove: key => backend.remove(key).catch(explain),
  };
}

// 文件存储在启动时确定，进程运行期间不变，单机与多租户相同。依次取环境变量 TOONFLOW_STORAGE（驱动名称或 local）、
// 本机启动配置里的 storage；都没有时是本机磁盘，读写行为与以前完全一样。挂载时不访问云端。
export async function prepareStorage(dataDirectory: string, startup: { storage?: DriverSetting; projectsDirectory?: string }) {
  await loadDrivers(dataDirectory);
  // 存储根记在环境变量里供全进程读取；先清掉从父进程继承来的值，没有挂载时不能让它留着。
  delete process.env.TOONFLOW_STORAGE_ROOT;
  const kind = process.env.TOONFLOW_STORAGE;
  // 由环境变量指定时，设置界面只能看、不能改。
  state = { running: { driver: "local" }, secretDigest: "", locked: !!kind, projectsDirectory: startup.projectsDirectory ?? "", unavailable: "", stale: false };
  const requested = kind ? (kind === "local" ? undefined : kind) : startup.storage?.driver;
  if (!requested) return undefined;
  const driver = drivers.get(requested);
  let config: Record<string, unknown> = kind || !driver ? {} : startup.storage!.config;
  let backend: StorageBackend;
  try {
    if (!driver) throw new Error(`找不到文件存储驱动 ${requested}`);
    const source = kind ? environmentConfig("TOONFLOW_STORAGE", driver) : { names: [], config };
    try { config = driver.validateConfig(source.config); }
    catch (error) {
      throw new Error(`${error instanceof Error ? error.message : String(error)}${kind ? `（配置项对应的环境变量：${source.names.join("、")}）` : ""}`);
    }
    backend = explained(driver.createStorage(config));
  } catch (error) {
    const reason = `文件存储不可用：${error instanceof Error ? error.message : String(error)}`;
    // 环境变量是部署者写的，写错了直接拒绝启动。
    if (kind) throw new Error(reason);
    // ACT: 设置界面保存的配置出了问题（驱动文件被拿走、驱动更新后配置不再合法）时照常启动，挂载一个只会报错的后端：
    // 应用还能打开、能进设置里改；存储路径上的读写全部明确失败，不会悄悄写到本机磁盘。
    console.error(`[文件存储] ${reason}`);
    state.unavailable = reason;
    backend = failingBackend(reason);
  }
  // 存储根只是一个路径前缀：落在它下面的路径交给存储后端，本机磁盘上不会真的出现这个目录。
  const root = resolve(dataDirectory, "storage");
  mountStorage(root, backend);
  process.env.TOONFLOW_STORAGE_ROOT = root;
  const secrets = driver ? secretFields(driver) : [];
  state.running = { driver: requested, config: Object.fromEntries(Object.entries(config).filter(([field]) => !secrets.includes(field))) };
  state.secretDigest = driver ? secretDigest(driver, config) : "";
  return root;
}

/** 使用云端文件存储时返回存储根，本机磁盘时返回 undefined。 */
export function cloudStorageRoot() { return process.env.TOONFLOW_STORAGE_ROOT || undefined; }

/** 当前进程正在使用的文件存储（不含密钥），以及它是否由环境变量锁定。 */
export function storageState() { return state; }
