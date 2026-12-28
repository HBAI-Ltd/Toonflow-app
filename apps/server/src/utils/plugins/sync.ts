import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { NextFunction, Request, Response } from "express";
import { lstat, mkdir, readdir, readFile, rm, rmdir, stat, unlink, writeAtomic } from "@toonflow/file";
import conf from "@/utils/conf";
import { deploymentPaused, deploymentReady } from "@/utils/multiTenant/deployment";
import { currentModules } from "@/utils/multiTenant/registry";
import { trackBackground } from "@/utils/multiTenant/transfer";
import { cloudStorageRoot, storageState } from "@/utils/storage";
import { lockWorkspaceFiles } from "@/utils/workspace/files";
import { notifyModelCatalogChange } from "@/utils/localModel/events";

// 插件以文件存储为准。用云端文件存储时，插件与配置在存储的 plugins/ 下只有一份，本机保留供加载的副本。
// 第一次同步早于模块装载。历史目录必须参与三方比较，不能把模块停用视为用户删除了文件。
// 同步按文件做三方比较：本机现在、上次同步时、存储现在。只有一边变了就带到另一边；两边都变了以存储为准。
// 新加入的实例两边都有的以存储为准、只在本机有的传上去，不会因为某边缺少就删另一边。只用本机磁盘时什么都不做。
// ACT: 同一个文件两台实例同时改时，后同步的那台的改动被存储里的版本覆盖（记日志）。修订号的写入是后写的覆盖先写的，
// 漏掉的变化靠每 5 分钟一次的全量同步补上。
const kinds = ["nodes", "tools", "ext", "panel", "skills", "agents", "paymentDrivers"] as const;
const settingKeys = ["nodeConfigs", "toolConfigs", "extConfigs", "pluginInstalledAt", "pluginMarketIdentifiers", "remoteConnections", "disabledSkills"] as const;
type SettingKey = typeof settingKeys[number];
type SyncState = { storage: string; revision: string; files: Record<string, { local: string | null; remote: string | null }> };
const require = createRequire(import.meta.url);
const dataDirectory = () => dirname(conf.path);
const statePath = () => join(dataDirectory(), "pluginSync.json");
const storageRoot = () => join(cloudStorageRoot()!, "plugins");
const missing = (error: NodeJS.ErrnoException) => error.code === "ENOENT";

// 不同步的：写入中的临时文件、节点服务从节点包里取出的本机缓存。内置插件的安装标记（initialized、bundled.json）要同步，
// 新实例拿到标记后不会把管理员卸掉的内置插件重新装回去。
function skipped(kind: string, name: string) {
  return name.startsWith(".") || kind === "nodes" && name === "pluginResources";
}

async function walk(base: string, kind: string, folder: string, files: Map<string, string>) {
  const entries = await readdir(join(base, kind, folder), { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (!folder && missing(error)) return [];
    throw error;
  });
  for (const entry of entries) {
    if (!folder && skipped(kind, entry.name)) continue;
    if (!entry.name || entry.name === "." || entry.name === ".." || /[\\/]/.test(entry.name)) throw new Error("插件文件路径无效");
    const path = folder ? `${folder}/${entry.name}` : entry.name;
    if (entry.isDirectory()) await walk(base, kind, path, files);
    else if (entry.isFile()) {
      const info = await stat(join(base, kind, path));
      files.set(`${kind}/${path}`, `${info.size}:${Math.round(info.mtimeMs)}`);
    }
  }
}

// 配置按“键 + 插件”一条一个对象（settings/<键>/<名称>.json），两台实例改不同插件的配置不会互相覆盖。
function entryFile(key: SettingKey, name: string) { return `settings/${key}/${Buffer.from(name).toString("base64url")}.json`; }
function localEntries(key: SettingKey): Record<string, unknown> {
  if (key === "disabledSkills") return Object.fromEntries(conf.get("disabledSkills", []).map(name => [name, true]));
  return conf.get(key, {}) as Record<string, unknown>;
}
function setEntry(key: SettingKey, name: string, value: unknown) {
  if (key === "disabledSkills") {
    const names = new Set(conf.get("disabledSkills", []));
    if (value === undefined) names.delete(name); else names.add(name);
    conf.set("disabledSkills", [...names]);
    return;
  }
  const entries = { ...localEntries(key) };
  if (value === undefined) delete entries[name]; else entries[name] = value;
  conf.set(key, entries as never);
}
const entryToken = (content: string) => Bun.hash(content).toString(16);

// 本机迁到云端与日常同步使用同一份清单。只展开插件配置，不复制整个宿主设置文件。
export async function localPluginSnapshot() {
  const files = new Map<string, string>();
  for (const kind of kinds) {
    const directory = await lstat(join(dataDirectory(), kind)).catch((error: NodeJS.ErrnoException) => missing(error) ? undefined : Promise.reject(error));
    if (!directory) continue;
    if (!directory.isDirectory()) throw new Error("插件目录必须是普通文件夹");
    await walk(dataDirectory(), kind, "", files);
  }
  const settings = new Map<string, { key: SettingKey; name: string; content: string }>();
  for (const key of settingKeys) {
    for (const [name, value] of Object.entries(localEntries(key))) {
      const path = entryFile(key, name);
      const content = JSON.stringify({ name, value });
      settings.set(path, { key, name, content });
      files.set(path, entryToken(content));
    }
  }
  async function read(path: string) {
    const entry = settings.get(path);
    return entry ? Buffer.from(entry.content) : readFile(join(dataDirectory(), path));
  }
  return { files, settings, read };
}

async function remoteToken(path: string) {
  const info = await stat(path);
  return `${info.size}:${Math.round(info.mtimeMs)}`;
}

// 删掉本机副本后，顺手去掉变空的上级目录（只到插件类别目录为止）。
async function removeEmptyParents(path: string, root: string) {
  for (let folder = dirname(path); folder.length > root.length; folder = dirname(folder)) {
    try { await rmdir(folder); } catch { return; }
  }
}

async function pull(path: string, exists: boolean, settings: Map<string, { key: SettingKey; name: string }>) {
  const remote = join(storageRoot(), path);
  const entry = settings.get(path);
  if (path.startsWith("settings/")) {
    if (!exists) {
      if (entry) setEntry(entry.key, entry.name, undefined);
      return null;
    }
    const { name, value } = JSON.parse(await readFile(remote, "utf8")) as { name: string; value: unknown };
    setEntry(path.split("/")[1] as SettingKey, name, value);
    return entryToken(JSON.stringify({ name, value }));
  }
  const local = join(dataDirectory(), path);
  const release = lockWorkspaceFiles([local]);
  try {
    if (!exists) {
      await unlink(local).catch((error: NodeJS.ErrnoException) => { if (!missing(error)) throw error; });
      await removeEmptyParents(local, join(dataDirectory(), path.split("/")[0]!));
      return null;
    }
    const content = await readFile(remote);
    await mkdir(dirname(local), { recursive: true });
    await writeAtomic(local, content);
    // Bun 按路径缓存已加载的工具模块，换了文件要清掉。
    if (path.startsWith("tools/")) delete require.cache[local];
    return remoteToken(local);
  } finally { release(); }
}

async function push(path: string, exists: boolean, read: (path: string) => Promise<Buffer>) {
  const remote = join(storageRoot(), path);
  if (!exists) {
    await rm(remote, { force: true });
    return null;
  }
  await writeAtomic(remote, await read(path));
  return remoteToken(remote);
}

async function syncOnce() {
  const storage = JSON.stringify(storageState().running);
  const saved = await readFile(statePath(), "utf8").then(text => JSON.parse(text) as SyncState, (error: NodeJS.ErrnoException) => missing(error) ? undefined : Promise.reject(error));
  // 换了存储位置就当作第一次加入，不拿旧位置的记录去比较。
  const state: SyncState = saved?.storage === storage ? saved : { storage, revision: "", files: {} };
  const revision = await readFile(join(storageRoot(), "revision"), "utf8").catch((error: NodeJS.ErrnoException) => missing(error) ? "" : Promise.reject(error));
  const { files: local, settings, read } = await localPluginSnapshot();
  const remote = new Map<string, string>();
  for (const kind of kinds) await walk(storageRoot(), kind, "", remote);
  for (const key of settingKeys) {
    for (const entry of await readdir(join(storageRoot(), "settings", key)).catch((error: NodeJS.ErrnoException) => missing(error) ? [] : Promise.reject(error))) {
      remote.set(`settings/${key}/${entry}`, await remoteToken(join(storageRoot(), "settings", key, entry)));
    }
  }
  // 存储里一个插件文件都没有、上次同步时却有：多半是存储配错或暂时读不到，不据此删除本机的插件。
  const remoteEmpty = ![...remote.keys()].some(path => !path.startsWith("settings/"))
    && Object.entries(state.files).some(([path, record]) => !path.startsWith("settings/") && record.remote !== null);
  let pushed = false;
  let pulled = false;
  for (const path of new Set([...local.keys(), ...remote.keys(), ...Object.keys(state.files)])) {
    const current = local.get(path) ?? null;
    const hadRemote = state.files[path]?.remote;
    // 首轮缺少本机副本不代表卸载。即使拉取失败，下轮也不能按旧记录反向删除云端文件。
    if (knownRevision === undefined && current === null) delete state.files[path];
    try {
      let stored = remote.get(path) ?? null;
      // 目录可能漏列整个类别，按上次同步过的对象逐一复核，再决定是否移除本机副本。
      if (stored === null && hadRemote) {
        if (remoteEmpty) continue;
        stored = await remoteToken(join(storageRoot(), path)).catch((error: NodeJS.ErrnoException) => missing(error) ? null : Promise.reject(error));
      }
      const previous = state.files[path] ?? { local: null, remote: null };
      const localChanged = current !== previous.local;
      const remoteChanged = stored !== previous.remote;
      if (!localChanged && !remoteChanged) continue;
      if (remoteChanged) {
        if (localChanged && current !== null && stored !== null && previous.remote !== null) console.warn(`[插件同步] ${path} 本机和存储都改过，以存储为准`);
        state.files[path] = { local: await pull(path, stored !== null, settings), remote: stored };
        pulled ||= !path.startsWith("settings/");
      } else {
        state.files[path] = { local: current, remote: await push(path, current !== null, read) };
        pushed = true;
      }
    } catch (error) {
      // 一个文件失败不影响其他文件，记下后跳过，下一轮再试；安装、卸载正占用这个文件时静默跳过。
      if ((error as NodeJS.ErrnoException).code !== "EBUSY") console.error(`[插件同步] ${path} 同步失败`, error);
      continue;
    }
    if (state.files[path]!.local === null && state.files[path]!.remote === null) delete state.files[path];
  }
  state.revision = revision;
  if (pushed) {
    state.revision = randomUUID();
    await writeAtomic(join(storageRoot(), "revision"), state.revision);
  }
  await writeAtomic(statePath(), JSON.stringify(state));
  knownRevision = state.revision;
  if (pulled) notifyModelCatalogChange();
}

let running: Promise<void> | undefined;
let pending = false;
let knownRevision: string | undefined;

/** 请求一次同步；正在同步时排在它后面再跑一次。只用本机磁盘时什么都不做。 */
export function requestPluginSync(finishingWrite = false) {
  // 暂停定时任务，但已经通过入口的插件写请求仍要把本机变化送到原存储，迁移会等待这轮同步。
  if (!cloudStorageRoot() || !deploymentReady() || (!finishingWrite && deploymentPaused())) return Promise.resolve();
  if (running) { pending = true; return running; }
  async function sync() {
    do {
      pending = false;
      try { await syncOnce(); }
      catch (error) { console.error("[插件同步] 同步失败", error); }
    } while (pending && deploymentReady());
  }
  running = trackBackground(sync()).finally(() => { running = undefined; });
  return running;
}

/**
 * 启动时先同步一次再安装内置插件（拿到存储里的安装标记），装完调用这里再同步一次并开始定时检查：每 10 秒看一眼存储里的修订号，
 * 变了就同步；每 5 分钟再全量同步一次，补上对话里改技能等不经插件接口的改动。存储连不上时照常启动，之后再试。
 */
export async function startPluginSync() {
  if (!cloudStorageRoot()) return;
  await requestPluginSync();
  setInterval(() => {
    if (deploymentPaused()) return;
    readFile(join(storageRoot(), "revision"), "utf8").catch(() => "")
      .then(revision => { if (revision !== knownRevision) void requestPluginSync(); });
  }, 10_000).unref();
  setInterval(() => { void requestPluginSync(); }, 300_000).unref();
}

// 插件管理接口改动成功后马上同步，别的实例在 10 秒内跟上。
const pluginRoutes = /^\/api\/(?:nodes|tools|ext|panels|skills|agents|plugins|desktop\/plugins)\//i;
function triggersPluginSync(path: string) {
  if (pluginRoutes.test(path)) return true;
  // 只认本模块名下以完整目录为边界的前缀。访问权限仍由前置中间件判定。
  const normalized = path.toLowerCase();
  return currentModules()?.registrations.some(module => module.syncPluginPaths?.some(prefix =>
    /^\/(?:[a-z0-9_-]+\/)+$/i.test(prefix) &&
    normalized.startsWith("/api/multitenant/" + module.name.toLowerCase() + prefix.toLowerCase()),
  )) ?? false;
}

export function pluginSyncTrigger(req: Request, res: Response, next: NextFunction) {
  if (cloudStorageRoot() && !["GET", "HEAD", "OPTIONS"].includes(req.method) && triggersPluginSync(req.path)) {
    res.once("finish", () => { if (res.statusCode < 400) void requestPluginSync(true); });
  }
  next();
}
