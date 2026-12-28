import type { Request } from "express";
import { dirname, isAbsolute, posix, resolve } from "node:path";
import type { z } from "zod";
import { lstat, mkdir, readdir, readFile, writeFile, type StorageBackend } from "@toonflow/file";
import conf from "@/utils/conf";
import { t, translateMessage } from "@/lib/i18n";
import { checkDriverSource, describeDriver, installDriverFile, removeDriverFile, secretDigest, secretFields } from "@/utils/drivers";
import { authorizeHost } from "@/utils/multiTenant/host";
import { isEnabled, readStartupFile, updateStartupFile } from "@/utils/multiTenant/mode";
import { assertNoOtherWrites, hasPendingWrites } from "@/utils/multiTenant/transfer";
import { beginSwitch } from "@/utils/multiTenant/deployment";
import type { StartupFile } from "@/utils/multiTenant/startup";
import { isWithin, resolveWorkspacePath } from "@/utils/workspace/files";
import type { DriverSetting, storageInputSchema } from "./config";
import { cloudStorageRoot, driversDirectory, getDriver, listDrivers, loadDriverFile, registerDriver, storageState, unregisterDriver } from "./index";

const dataDirectory = dirname(conf.path);
function fail(message: string, status: number): never { throw Object.assign(new Error(message), { status }); }

type ShownStorage = { driver: "local"; projectsDirectory: string }
  | { driver: string; displayName: string; summary: string; config: Record<string, unknown>; secrets: string[] };

// 给界面看的内容，不含密钥；secrets 只说明哪些密钥已经填过。
function shown(setting: { driver: string; config: Record<string, unknown> } | undefined, projectsDirectory: string): ShownStorage {
  if (!setting) return { driver: "local", projectsDirectory };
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

function identity(storage: ShownStorage) {
  return JSON.stringify("config" in storage ? [storage.driver, Object.entries(storage.config).sort(([left], [right]) => left.localeCompare(right))] : ["local", storage.projectsDirectory]);
}

// 文件存储设置：单机模式下只有主机本机的页面能看和改，多租户模式下只有管理员。
export async function readStorageSettings(req: Request) {
  authorizeHost(req);
  const { running, secretDigest: runningDigest, locked: fromEnvironment, projectsDirectory, unavailable, stale } = storageState();
  const locked = fromEnvironment || (isEnabled() && !!process.env.TOONFLOW_PROJECTS_DIR);
  const current = shown("config" in running ? running : undefined, projectsDirectory);
  const startup = locked ? undefined : await readStartupFile(dataDirectory);
  const saved = locked ? current : shown(startup?.storage, startup?.projectsDirectory ?? "");
  const savedDriver = startup?.storage && getDriver(startup.storage.driver);
  const changed = identity(current) !== identity(saved) || runningDigest !== (savedDriver ? secretDigest(savedDriver, startup!.storage!.config) : "");
  return {
    mode: isEnabled() ? "multiTenant" as const : "standalone" as const,
    locked, unavailable, current, saved,
    drivers: listDrivers().map(item => describeDriver(item.driver, item.builtin)),
    // 保存的内容与正在使用的不同，或正在使用的驱动被换成了新文件：重新启动后才会换过去。项目存储位置只有多租户使用，单机下改它不算待生效。
    pending: stale || (!locked && changed && (isEnabled() || "config" in current || "config" in saved)),
    migration: migration ?? null,
  };
}

// 密钥留空表示沿用已保存的（驱动没换时）；然后交给驱动校验并规整。
function checkedConfig(input: DriverSetting, previous?: DriverSetting) {
  const driver = getDriver(input.driver) ?? fail(t`找不到文件存储驱动 ${input.driver}`, 400);
  const config: Record<string, unknown> = { ...input.config };
  for (const field of secretFields(driver)) {
    if ((config[field] === undefined || config[field] === "") && previous?.driver === input.driver && previous.config[field] !== undefined) config[field] = previous.config[field];
  }
  try { return { driver, config: driver.validateConfig(config) }; }
  catch (cause) { return fail(translateMessage(cause instanceof Error && cause.message ? cause.message : "文件存储配置无效"), 400); }
}

let editing = false;

// 在第一次读配置前占用编辑权，避免两个请求同时通过检查后各自覆盖启动配置。
async function editStorage(req: Request, action: () => Promise<void>) {
  authorizeHost(req);
  if (storageState().locked || (isEnabled() && process.env.TOONFLOW_PROJECTS_DIR)) fail("文件存储由启动参数指定，不能在这里修改", 409);
  if (editing) fail("正在更新文件存储设置，请稍后再操作", 409);
  const blocked = storageWriteBlock();
  if (blocked) fail(blocked, 409);
  editing = true;
  try { await action(); }
  finally { editing = false; }
  return readStorageSettings(req);
}

export function saveStorageSettings(req: Request, input: z.infer<typeof storageInputSchema>) {
  return editStorage(req, async () => {
    const change = await switchStorage(req, input, false);
    try {
      await change.drain();
      await change.publish();
    } catch (error) { await change.release(); throw error; }
  });
}

async function switchStorage(req: Request, input: z.infer<typeof storageInputSchema>, copy: boolean) {
  const { storage, projectsDirectory } = applyStorageSetting((await readStartupFile(dataDirectory)) ?? { mode: "standalone" }, input);
  const patch = storage ? { storage, projectsDirectory: undefined } : { storage: undefined, projectsDirectory: projectsDirectory ?? "" };
  return beginSwitch(req, { kind: "storage", patch, local: !storage, copy }, async () => {
    await updateStartupFile(dataDirectory, saved => ({ mode: "standalone", ...saved, storage, projectsDirectory }));
  });
}

// 向导确认时和端口、数据库一起保存，前面的步骤不写本机配置。
function applyStorageSetting(saved: StartupFile, input: z.infer<typeof storageInputSchema>): StartupFile {
  const { storage: previous, projectsDirectory: _directory, ...rest } = saved;
  // 本机磁盘与云端存储二选一：启动配置里只保留其中一种，避免两种同时存在时启动报错。
  if (!("config" in input)) {
    return { ...rest, ...(input.projectsDirectory ? { projectsDirectory: input.projectsDirectory } : {}) };
  }
  const config = checkedConfig(input, previous).config as DriverSetting["config"];
  return { ...rest, storage: { driver: input.driver, config } };
}

export function prepareSetupStorage(saved: StartupFile, input?: z.infer<typeof storageInputSchema>) {
  const { locked, running } = storageState();
  if (editing) fail("正在更新文件存储设置，请稍后再操作", 409);
  const blocked = storageWriteBlock();
  if (blocked) fail(blocked, 409);
  if (input && (locked || process.env.TOONFLOW_PROJECTS_DIR)) fail("文件存储由启动参数指定，不能在这里修改", 409);
  const next: StartupFile = input ? applyStorageSetting(saved, input) : saved;
  const cloud = locked ? "config" in running : !!next.storage;
  const directory = process.env.TOONFLOW_PROJECTS_DIR || next.projectsDirectory;
  if (directory && cloud) fail("使用云端文件存储时不能再指定项目存储位置", 400);
  if (directory && !isAbsolute(directory)) fail("项目存储位置必须是绝对路径", 400);
  return next;
}

export function previewSetupStorage(saved: StartupFile, input: z.infer<typeof storageInputSchema>) {
  const next = prepareSetupStorage(saved, input);
  const storage = shown(next.storage, next.projectsDirectory ?? "");
  return "summary" in storage ? storage.summary : storage.projectsDirectory;
}

// ---- 迁移：把现有文件复制到新的存储位置，完成后把设置换成新位置，重新启动后生效 ----

type Migration = {
  status: "running" | "done" | "failed"; target: string; total: number; copied: number; skipped: number; bytes: number;
  conflicts: string[]; error: string; startedAt: number; finishedAt: number;
};
let migration: Migration | undefined;
type Side = { kind: "path"; path: string; privateFiles: boolean } | { kind: "backend"; backend: StorageBackend; prefix: string };

export function storageWriteBlock() {
  if (migration?.status === "running") return translateMessage("正在迁移文件，请稍后再操作");
  if (migration?.status === "done") return translateMessage("文件已经迁移，请重新启动服务后再操作");
}

// 分区对应云端同名前缀。本机插件跨多个目录和配置，单独按同步清单读取。
function localSection(name: string, projectsDirectory?: string) {
  if (name === "workspaces" || name === "pluginDB" || name === "multiTenant/pluginDB") return resolve(dataDirectory, name);
  if (name === "market" || name === "mediaTasks" || name === "modulePackages") return resolve(dataDirectory, "multiTenant", name);
  return projectsDirectory ? resolve(projectsDirectory) : resolve(dataDirectory, "multiTenant", "projects");
}

async function walk(root: string) {
  const files: string[] = [];
  const emptyDirectories: string[] = [];
  async function visit(directory: string, offset: string) {
    const entries = await readdir(directory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" && !offset) return [];
      throw error;
    });
    if (!entries.length && offset) emptyDirectories.push(offset);
    for (const entry of entries) {
      if (!entry.name || entry.name === "." || entry.name === ".." || /[\\/]/.test(entry.name)) fail("存储中存在无效的文件路径，已停止迁移", 400);
      const child = offset ? `${offset}/${entry.name}` : entry.name;
      // ACT: 符号链接不跟随也不复制，迁移只搬普通文件与目录。
      if (entry.isDirectory()) await visit(resolve(directory, entry.name), child);
      else if (entry.isFile()) files.push(child);
    }
  }
  await visit(root, "");
  return { files, emptyDirectories, read: (path: string) => readFile(resolve(root, ...path.split("/"))) };
}

// 只允许新建。无论本次写入还是断点续传，都以读回的完整内容为准。
async function copyInto(target: Side, path: string, content: Uint8Array) {
  const destination = target.kind === "backend" ? target.prefix + path : (await resolveWorkspacePath(target.path, path, true)).path;
  let existed = false;
  try {
    if (target.kind === "backend") await target.backend.write(destination, content, { exclusive: true });
    else {
      await mkdir(dirname(destination), { recursive: true, mode: target.privateFiles ? 0o700 : undefined });
      await writeFile(destination, content, { flag: "wx", mode: target.privateFiles ? 0o600 : undefined });
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    existed = true;
    const info = target.kind === "backend" ? await target.backend.head(destination) : await lstat(destination);
    if (info?.size !== content.byteLength || ("isFile" in info && !info.isFile())) return "conflict";
  }
  const copied = target.kind === "backend" ? await target.backend.read(destination) : await readFile(destination);
  if (Buffer.compare(content, copied) !== 0) {
    if (existed) return "conflict";
    fail("写入后文件内容核对失败，未切换存储位置", 409);
  }
  return existed ? "skipped" : "copied";
}

async function createDirectory(target: Side, path: string) {
  if (target.kind === "path") {
    await mkdir((await resolveWorkspacePath(target.path, path, true)).path, { recursive: true, mode: target.privateFiles ? 0o700 : undefined });
    return;
  }
  // 存储里空目录靠目录里的空标记对象存在（见 @toonflow/file 的 storage.ts）。
  if (await copyInto(target, `${path}/.toonflowDirectory`, new Uint8Array()) === "conflict") fail("新位置已有内容不同的目录标记，未切换存储位置", 409);
}

export function startStorageMigration(req: Request, input: z.infer<typeof storageInputSchema>) {
  return editStorage(req, () => startMigration(req, input));
}

async function startMigration(req: Request, input: z.infer<typeof storageInputSchema>) {
  const { running, projectsDirectory, unavailable } = storageState();
  if (unavailable) fail("当前文件存储不可用，请先恢复连接再迁移", 409);
  const multiTenant = isEnabled();
  const storageRoot = cloudStorageRoot();
  const checked = "config" in input ? checkedConfig(input, (await readStartupFile(dataDirectory))?.storage) : undefined;
  if (!multiTenant && !checked && !("config" in running)) fail("单机模式的本机磁盘只有一个位置，请选择一个云端存储", 400);
  if (checked && "config" in running && running.driver === input.driver) {
    const { driver, config } = checked;
    const secrets = secretFields(driver);
    const target = Object.fromEntries(Object.entries(config).filter(([field]) => !secrets.includes(field)));
    if (driver.migrationRoot) {
      const sourceRoot = posix.resolve("/", driver.migrationRoot(running.config));
      const targetRoot = posix.resolve("/", driver.migrationRoot(target));
      if (sourceRoot === targetRoot) fail("目标就是当前正在使用的存储位置", 400);
      if (targetRoot.startsWith(sourceRoot + "/") || sourceRoot.startsWith(targetRoot + "/")) fail("新位置不能放在原位置里面，也不能包含原位置", 400);
    } else if (JSON.stringify(Object.entries(running.config).sort()) === JSON.stringify(Object.entries(target).sort())) {
      fail("目标就是当前正在使用的存储位置", 400);
    }
  }
  const backend = checked?.driver.createStorage(checked.config);
  const pluginDB = multiTenant ? "multiTenant/pluginDB" : "pluginDB";
  const names = multiTenant ? ["projects", "market", "mediaTasks", "modulePackages", pluginDB] : ["workspaces", pluginDB];
  if (multiTenant && storageRoot && backend) names.push("plugins");
  const targetDirectory = !("config" in input) ? input.projectsDirectory : undefined;
  const pairs = names.map(name => {
    const source = storageRoot ? resolve(storageRoot, name) : localSection(name, process.env.TOONFLOW_PROJECTS_ROOT || projectsDirectory);
    const target: Side = backend ? { kind: "backend", backend, prefix: `${name}/` }
      : { kind: "path", path: localSection(name, targetDirectory), privateFiles: name === pluginDB };
    return { name, source, target };
  }).filter(pair => {
    if (pair.target.kind === "backend") return true;
    if (storageRoot && isWithin(storageRoot, pair.target.path)) fail("本机位置不能指向已挂载的文件存储", 400);
    // 本机到本机（多租户换项目存储位置）：同一个目录不用搬，互相包含的目录不能搬。
    if (resolve(pair.source) === resolve(pair.target.path)) return false;
    if (isWithin(pair.source, pair.target.path) || isWithin(pair.target.path, pair.source)) fail("新位置不能放在原位置里面，也不能包含原位置", 400);
    return true;
  });
  if (!pairs.length) fail("目标就是当前正在使用的存储位置", 400);
  const summary = checked ? (checked.driver.describe?.(checked.config) || checked.driver.displayName) : (targetDirectory || translateMessage("数据目录"));
  const current: Migration = { status: "running", target: summary, total: 0, copied: 0, skipped: 0, bytes: 0, conflicts: [], error: "", startedAt: Date.now(), finishedAt: 0 };
  if (multiTenant) assertNoOtherWrites(req);
  else if (hasPendingWrites()) fail("还有其他写入请求，请等待结束后再迁移", 409);
  migration = current;
  let change: Awaited<ReturnType<typeof switchStorage>>;
  try {
    const [{ hasActiveTasks }, { hasActiveAgentRuns }] = await Promise.all([import("@/utils/media/tasks"), import("@/agent/runtime/sessions")]);
    if (hasActiveTasks() || hasActiveAgentRuns()) fail("还有正在进行的生成或对话，等它们结束后再迁移", 409);
    change = await switchStorage(req, input, true);
  } catch (cause) {
    migration = undefined;
    throw cause;
  }
  // ACT: 一次只处理一个文件；核对时源文件和读回的目标内容同时驻留内存。
  void (async () => {
    try {
      await change.drain();
      const plans = await Promise.all(pairs.map(async ({ name, source, target }) => ({ name, target, ...await walk(source) })));
      if (multiTenant && !storageRoot && backend) {
        const { localPluginSnapshot } = await import("@/utils/plugins/sync");
        const { files, read } = await localPluginSnapshot();
        plans.push({
          name: "plugins", target: { kind: "backend", backend, prefix: "plugins/" },
          files: [...files.keys()], emptyDirectories: [], read,
        });
      }
      current.total = plans.reduce((sum, plan) => sum + plan.files.length, 0);
      for (const plan of plans) {
        for (const path of plan.emptyDirectories) {
          change.check();
          await createDirectory(plan.target, path);
        }
        for (const path of plan.files) {
          const content = await plan.read(path);
          change.check();
          const result = await copyInto(plan.target, path, content);
          if (result === "conflict") current.conflicts.push(`${plan.name}/${path}`);
          else if (result === "skipped") current.skipped++;
          else { current.copied++; current.bytes += content.byteLength; }
        }
      }
      if (current.conflicts.length) {
        await change.release();
        current.status = "failed";
        current.error = translateMessage("新位置已有内容不同的同名文件，没有覆盖，也没有切换存储位置");
      } else {
        await change.publish();
        current.status = "done";
      }
    } catch (cause) {
      await change.release().catch(() => console.error("[文件迁移] 暂时无法解除暂停，等待协调租约到期"));
      current.status = "failed";
      current.error = translateMessage(cause instanceof Error && cause.message ? cause.message : "迁移失败");
    } finally { current.finishedAt = Date.now(); }
  })();
}

// AI 生成驱动时先过一遍静态检查，把语法和引用问题交还给它改；不加载、不安装。
export function validateStorageDriver(req: Request, source: string) {
  authorizeHost(req);
  checkDriverSource(source);
  return { ok: true };
}

// 在设置界面安装驱动：内容是一个 TypeScript 文件，放进数据目录的 storageDrivers，文件名取驱动自己的名称；装好立刻出现在可选项里，选用它仍要保存并重新启动。
export async function installStorageDriver(req: Request, input: { source: string; force?: boolean }) {
  authorizeHost(req);
  registerDriver(await installDriverFile(driversDirectory(dataDirectory), "storage", input, path => loadDriverFile(path)));
  return readStorageSettings(req);
}

// 卸载只针对界面安装的外部驱动；正在使用或已经选用的驱动不能卸载，免得重新启动后存储不可用。
export async function uninstallStorageDriver(req: Request, name: string) {
  authorizeHost(req);
  const item = listDrivers().find(candidate => candidate.driver.name === name);
  if (!item) fail(t`找不到文件存储驱动 ${name}`, 404);
  if (item.builtin) fail("内置驱动不能卸载", 400);
  const { running } = storageState();
  if (("config" in running && running.driver === name) || (await readStartupFile(dataDirectory))?.storage?.driver === name) {
    fail("这个驱动正在使用或已经选用，请先换成别的存储位置", 409);
  }
  await removeDriverFile(driversDirectory(dataDirectory), "storage", name);
  unregisterDriver(name);
  return readStorageSettings(req);
}

// 测试连接：列一次、写一个空的目录标记，分别确认能读、能写；不删除任何对象。
export async function testStorageSettings(req: Request, input: DriverSetting) {
  authorizeHost(req);
  const { driver, config } = checkedConfig(input, (await readStartupFile(dataDirectory))?.storage);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      (async () => {
        const backend = driver.createStorage(config);
        await backend.list("", true, 1);
        await backend.write(".toonflowDirectory", new Uint8Array());
      })(),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(translateMessage("连接超时"))), 10000); }),
    ]);
  } catch (cause) {
    const code = (cause as { code?: unknown }).code;
    const reason = `${typeof code === "string" ? `${code} ` : ""}${cause instanceof Error ? cause.message : String(cause)}`.slice(0, 200);
    fail(t`文件存储连接失败：${reason}`, 400);
  } finally { clearTimeout(timer); }
  return { ok: true };
}
