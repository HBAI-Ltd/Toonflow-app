import type { Request } from "express";
import { dirname } from "node:path";
import { assertDatabaseSecret, assertTransferTarget, copyDatabase, databaseTarget, sameDatabase, testDatabase, type TransferProgress } from "@toonflow/multi-tenant-scaffold";
import conf from "@/utils/conf";
import { t, translateMessage } from "@/lib/i18n";
import { describeDriver, installDriverFile, removeDriverFile, secretDigest, secretFields } from "@/utils/drivers";
import { requireAdmin } from "@/utils/multiTenant/control";
import { readStartupFile, updateStartupFile } from "@/utils/multiTenant/mode";
import { driverSettingSchema, type DriverSetting } from "@/utils/multiTenant/startup";
import { assertNoOtherWrites } from "@/utils/multiTenant/transfer";
import { beginSwitch } from "@/utils/multiTenant/deployment";
import { databaseState, defaultDatabase, driversDirectory, getDriver, listDrivers, loadDriverFile, registerDriver, resolveConnection, unregisterDriver } from "./index";

// 后台“数据库”页（仅管理员）：驱动配置在各实例重新启动后生效。
// 两种换法：“保存”只换连接（换了地址、密码、证书，或接上别的实例正在用的库），目标库里要已经有数据；
// “迁移”把当前库的全部数据复制到一个空库、核对后换过去。原来的库原样留着，这里不删除任何数据。
const dataDirectory = dirname(conf.path);
function fail(message: string, status: number): never { throw Object.assign(new Error(message), { status }); }

type Shown = { driver: string; displayName: string; summary: string; config: Record<string, unknown>; secrets: string[] };

// 给界面看的内容，不含密码；secrets 只说明哪些密钥已经填过。
function shown(setting: DriverSetting): Shown {
  const driver = getDriver(setting.driver);
  // 找不到驱动时不知道哪些是密钥，一项都不返回。
  const secrets = driver ? secretFields(driver) : Object.keys(setting.config);
  const config = Object.fromEntries(Object.entries(setting.config).filter(([field]) => !secrets.includes(field)));
  let summary = "";
  try { summary = driver?.describe?.(config) ?? ""; } catch { /* 摘要只用于展示 */ }
  return {
    driver: setting.driver, displayName: driver ? translateMessage(driver.displayName) : setting.driver, summary, config,
    secrets: secrets.filter(field => setting.config[field] !== undefined && setting.config[field] !== ""),
  };
}

function identity(value: Shown) {
  return JSON.stringify([value.driver, Object.entries(value.config).sort(([left], [right]) => left.localeCompare(right))]);
}

type Migration = {
  status: "running" | "done" | "failed"; target: string; progress: TransferProgress;
  tables: { table: string; rows: number }[]; skipped: string[]; error: string; startedAt: number; finishedAt: number;
};
let migration: Migration | undefined;
let changing = false;

/** 迁移开始到进程重启前，写操作一律挡住：复制期间写进旧库的会漏掉，切换后写进旧库的重启后就看不到了。返回给请求方的说明。 */
export function databaseWriteBlock() {
  if (migration?.status === "running") return translateMessage("正在迁移数据库，请稍后再操作");
  if (migration?.status === "done") return translateMessage("数据库已经切换，请重新启动服务后再操作");
  return undefined;
}

async function databaseSettings() {
  const { running, secretDigest: runningDigest, locked, unavailable, stale } = databaseState();
  const current = shown(running);
  const startup = locked ? undefined : await readStartupFile(dataDirectory);
  const savedSetting = startup?.database ?? defaultDatabase;
  const saved = locked ? current : shown(savedSetting);
  const savedDriver = getDriver(savedSetting.driver);
  const changed = identity(current) !== identity(saved) || runningDigest !== (savedDriver ? secretDigest(savedDriver, savedSetting.config) : "");
  return {
    locked, unavailable, current, saved,
    drivers: listDrivers().map(item => describeDriver(item.driver, item.builtin)),
    // 保存的内容与正在使用的不同，或正在使用的驱动被换成了新文件：重新启动后才会换过去。
    pending: stale || (!locked && changed),
    migration: migration ?? null,
  };
}

export async function readDatabaseSettings(req: Request) {
  requireAdmin(req);
  return databaseSettings();
}

/** 开启引导由宿主核对本机权限，只展示下次启动时的配置。 */
export async function readSetupDatabase() {
  const { locked, saved, drivers } = await databaseSettings();
  return { locked, saved, drivers, localDriver: defaultDatabase.driver };
}

// 密钥留空表示沿用已保存的（驱动没换时）；然后交给驱动校验、规整并换成连接参数。
function checkedConfig(input: DriverSetting, previous?: DriverSetting) {
  const driver = getDriver(input.driver) ?? fail(t`找不到数据库驱动 ${input.driver}`, 400);
  const config: Record<string, unknown> = { ...input.config };
  for (const field of secretFields(driver)) {
    if ((config[field] === undefined || config[field] === "") && previous?.driver === input.driver && previous.config[field] !== undefined) config[field] = previous.config[field];
  }
  try { return { driver, ...resolveConnection(driver, config) }; }
  catch (cause) { return fail(translateMessage(cause instanceof Error && cause.message ? cause.message : "数据库配置无效"), 400); }
}

function assertEditable() {
  if (databaseState().locked) fail("数据库由启动参数指定，不能在这里修改", 409);
  if (changing) fail("正在检查或保存数据库配置，请稍后再试", 409);
  if (migration?.status === "running") fail("正在迁移数据库，请等迁移结束后再修改", 409);
  if (migration?.status === "done") fail("数据库已经切换，请重新启动服务", 409);
}

/** 与管理后台共用驱动校验，首个管理员创建成功后由宿主一次写入启动配置。 */
export function prepareSetupDatabase(input: DriverSetting, previous?: DriverSetting) {
  assertEditable();
  const { driver, config, target } = checkedConfig(input, previous);
  if (target.engine === "mysql") assertDatabaseSecret();
  return { setting: driverSettingSchema.parse({ driver: driver.name, config }), target };
}

export function previewSetupDatabase(input: DriverSetting, previous?: DriverSetting) {
  return shown(prepareSetupDatabase(input, previous).setting).summary;
}

// 和运行模式、文件存储共用同一个更新队列。
function switchDatabase(req: Request, { driver, config, target }: ReturnType<typeof checkedConfig>, copy: boolean) {
  const database = driverSettingSchema.parse({ driver: driver.name, config });
  const retired = !sameDatabase(databaseTarget(dataDirectory), target);
  return beginSwitch(req, { kind: "database", patch: { database }, local: target.engine === "sqlite", copy, retired }, async () => {
    await updateStartupFile(dataDirectory, startup => ({ mode: "multiTenant", ...startup, database }));
  });
}

/** 用填写的配置连一次，看连不连得上、库是不是空的；不保存。 */
export async function testDatabaseSettings(req: Request, input: DriverSetting) {
  requireAdmin(req);
  const { target } = checkedConfig(input, (await readStartupFile(dataDirectory))?.database);
  return testDatabase(dataDirectory, target);
}

// 从第一次异步读取前互斥，防止两个请求都通过校验，或迟到的保存覆盖迁移结果。
async function changeDatabase(req: Request, input: DriverSetting, change: (setting: ReturnType<typeof checkedConfig>) => Promise<void>) {
  requireAdmin(req);
  assertEditable();
  changing = true;
  try {
    await change(checkedConfig(input, (await readStartupFile(dataDirectory))?.database));
    return await readDatabaseSettings(req);
  } finally { changing = false; }
}

/** 只换连接：目标库里要已经有多租户的数据，空库要用迁移把现有数据搬过去。 */
export function saveDatabaseSettings(req: Request, input: DriverSetting) {
  return changeDatabase(req, input, async setting => {
    const { target } = setting;
    if ((await testDatabase(dataDirectory, target, true)).empty) fail("这个库是空的：要把现有数据搬过去请用“迁移到这里”；只改连接时，目标库里要已经有数据", 409);
    if (target.engine === "mysql") assertDatabaseSecret();
    const change = await switchDatabase(req, setting, false);
    try {
      await change.drain();
      await change.publish();
    } catch (error) { await change.release(); throw error; }
  });
}

export function startDatabaseMigration(req: Request, input: DriverSetting) {
  return changeDatabase(req, input, setting => beginMigration(req, setting));
}

async function beginMigration(req: Request, setting: ReturnType<typeof checkedConfig>) {
  const { driver, config, target } = setting;
  // 目标是当前的库、连不上、不是空的，或迁到 MySQL 却没配共用的加密密钥，直接报错，不进入迁移（也不暂停写操作）。
  await assertTransferTarget(dataDirectory, target);
  const summary = driver.describe?.(config);
  const current: Migration = {
    status: "running", target: `${translateMessage(driver.displayName)}${summary ? ` · ${summary}` : ""}`, progress: { tables: 0, done: 0, table: "", rows: 0 },
    tables: [], skipped: [], error: "", startedAt: Date.now(), finishedAt: 0,
  };
  const [{ hasActiveTasks }, { hasActiveAgentRuns }] = await Promise.all([import("@/utils/media/tasks"), import("@/agent/runtime/sessions")]);
  // 检查任务与暂停写请求之间不能 await，依赖加载失败也不会遗留正在迁移的状态。
  if (hasActiveTasks() || hasActiveAgentRuns()) fail("还有正在进行的生成或对话，等它们结束后再迁移", 409);
  assertNoOtherWrites(req);
  migration = current;
  const change = await switchDatabase(req, setting, true).catch(error => { migration = undefined; throw error; });
  void (async () => {
    try {
      await change.drain();
      const result = await copyDatabase(dataDirectory, target, progress => { change.check(); current.progress = progress; });
      current.tables = result.tables;
      current.skipped = result.skipped;
      await change.publish();
      current.status = "done";
    } catch (cause) {
      await change.release().catch(() => console.error("[数据库迁移] 暂时无法解除暂停，等待协调租约到期"));
      current.status = "failed";
      // 状态码明确的是给人看的说明；其他错误可能带着连接信息，只给笼统的说法。
      current.error = cause instanceof Error && (cause as { status?: number }).status ? translateMessage(cause.message) : translateMessage("迁移失败，请检查目标数据库后重试");
      if (!(cause as { status?: number }).status) console.error("[数据库迁移] 失败", cause instanceof Error ? cause.message.slice(0, 200) : cause);
    } finally { current.finishedAt = Date.now(); }
  })();
}

// 安装驱动：内容是一个 TypeScript 文件，放进数据目录的 databaseDrivers，文件名取驱动自己的名称；装好立刻出现在可选项里，选用它仍要保存或迁移并重新启动。
export async function installDatabaseDriver(req: Request, input: { source: string; force?: boolean }) {
  requireAdmin(req);
  registerDriver(await installDriverFile(driversDirectory(dataDirectory), "database", input, path => loadDriverFile(path)));
  return readDatabaseSettings(req);
}

// 卸载只针对界面安装的外部驱动；正在使用或已经选用的驱动不能卸载，免得重新启动后数据库不可用。
export async function uninstallDatabaseDriver(req: Request, name: string) {
  requireAdmin(req);
  const item = listDrivers().find(candidate => candidate.driver.name === name);
  if (!item) fail(t`找不到数据库驱动 ${name}`, 404);
  if (item.builtin) fail("内置驱动不能卸载", 400);
  if (databaseState().running.driver === name || (await readStartupFile(dataDirectory))?.database?.driver === name) {
    fail("这个驱动正在使用或已经选用，请先换成别的数据库", 409);
  }
  await removeDriverFile(driversDirectory(dataDirectory), "database", name);
  unregisterDriver(name);
  return readDatabaseSettings(req);
}
