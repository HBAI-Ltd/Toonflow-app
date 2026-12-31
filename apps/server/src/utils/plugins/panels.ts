import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { lstat, readFile, readdir, rename, unlink, withFileAccess, writeFile } from "@toonflow/file";
import { panelNameFromFile, panelNameSchema, parsePanel, validatePanelSource } from "@toonflow/panel-scaffold/metadata";
import conf from "@/utils/conf";
import { lockWorkspaceFiles, writeWorkspaceFile } from "@/utils/workspace/files";

export { panelNameSchema };
export const panelDirectory = resolve(dirname(conf.path), "panel");
const maxBytes = 20 * 1024 * 1024;

function missing(cause: NodeJS.ErrnoException) {
  if (cause.code !== "ENOENT") throw cause;
}

async function hasPanelDirectory() {
  const folder = await lstat(panelDirectory).catch(missing);
  if (folder && !folder.isDirectory()) throw Object.assign(new Error("面板目录必须是普通文件夹"), { status: 403 });
  return !!folder;
}

export async function listPanelNames() {
  if (!await hasPanelDirectory()) return [];
  const entries = await readdir(panelDirectory, { withFileTypes: true });
  return entries.filter(entry => entry.isFile()).map(entry => panelNameFromFile(entry.name))
    .filter((name): name is string => !!name).sort((left, right) => left.localeCompare(right));
}

function panelPaths(name: string) {
  panelNameSchema.parse(name);
  return {
    path: resolve(panelDirectory, `${name}.panel.js`),
    enabledPath: resolve(panelDirectory, `${name}.enabled`),
    removedPath: resolve(panelDirectory, `${name}.removed`),
    // 仅用作进程内读写队列键，避免在脚本和标记各自的文件锁里重入。
    lock: resolve(panelDirectory, `${name.toLowerCase()}.panel.lock`),
  };
}

async function panelState(paths: ReturnType<typeof panelPaths>) {
  await hasPanelDirectory();
  const [file, enabled, removed] = await Promise.all([paths.path, paths.enabledPath, paths.removedPath].map(path => lstat(path).catch(missing)));
  if (file && !file.isFile()) throw Object.assign(new Error("面板必须是普通文件"), { status: 403 });
  if ((enabled && !enabled.isFile()) || (removed && !removed.isFile())) throw Object.assign(new Error("面板状态文件无效"), { status: 409 });
  return { ...paths, file, enabled: !!enabled, removed: !!removed };
}

// 同一面板的脚本和状态一起锁定。大小写不同的名称也不能在并发安装时相互覆盖。
export async function updatePanel<T>(name: string, change: (state: Awaited<ReturnType<typeof panelState>>) => Promise<T>) {
  const paths = panelPaths(name);
  const release = lockWorkspaceFiles(Object.values(paths));
  try {
    return await withFileAccess([paths.lock], "write", async () => {
      const state = await panelState(paths);
      const names = await readdir(panelDirectory).catch(missing);
      const fileName = `${name}.panel.js`;
      if (names?.some(entry => entry.toLowerCase() === fileName.toLowerCase() && entry !== fileName)) {
        throw Object.assign(new Error("面板文件名大小写冲突，请先统一名称"), { status: 409 });
      }
      return change(state);
    });
  } finally { release(); }
}

async function readBytes(path: string, size: number) {
  if (size > maxBytes) throw Object.assign(new Error("面板文件不能超过 20 MB"), { status: 413 });
  const bytes = await readFile(path);
  if (bytes.byteLength > maxBytes) throw Object.assign(new Error("面板文件不能超过 20 MB"), { status: 413 });
  return bytes;
}

export async function installBundledPanel(fileName: string, sourcePath: string) {
  const name = panelNameFromFile(fileName);
  if (!name) throw new Error("内置面板文件名无效");
  const bytes = await readBytes(sourcePath, (await lstat(sourcePath)).size);
  validatePanelSource(bytes.toString("utf8"), name);
  await updatePanel(name, async state => {
    // 换包直接覆盖脚本，保留已有的启停选择。首次预装和卸载后随新版恢复时默认启用。
    await writeWorkspaceFile(state.path, bytes, !state.file);
    if (state.removed) await rename(state.removedPath, state.enabledPath);
    else if (!state.file && !state.enabled) await writeFile(state.enabledPath, "", { flag: "wx" });
  });
}

export function readPanelPackage(name: string, includeDisabled = false) {
  const paths = panelPaths(name);
  return withFileAccess([paths.lock], "read", async () => {
    const { path, file, enabled, removed } = await panelState(paths);
    if (!file || removed || (!enabled && !includeDisabled)) return;
    const bytes = await readBytes(path, file.size);
    const revision = createHash("sha256").update(bytes).digest("hex");
    const installedAt = conf.get("pluginInstalledAt", {})[`panel:${name}`] ?? file.mtimeMs;
    return { bytes, details: { ...parsePanel(bytes.toString("utf8"), name), enabled, revision, installedAt } };
  });
}

export function setPanelEnabled(name: string, enabled: boolean) {
  return updatePanel(name, async state => {
    if (!state.file || state.removed) throw Object.assign(new Error("面板不存在"), { status: 404 });
    if (enabled === state.enabled) return;
    if (enabled) {
      const bytes = await readBytes(state.path, state.file.size);
      validatePanelSource(bytes.toString("utf8"), name);
      await writeFile(state.enabledPath, "", { flag: "wx" });
    } else await unlink(state.enabledPath);
  });
}

export function uninstallPanel(name: string) {
  return updatePanel(name, async state => {
    if (!state.file || state.removed) throw Object.assign(new Error("面板不存在"), { status: 404 });
    // 当前构建保持卸载，换包或手动重新安装后恢复。
    if (state.enabled) await rename(state.enabledPath, state.removedPath);
    else await writeFile(state.removedPath, "", { flag: "wx" });
    try { await unlink(state.path); }
    catch (cause) {
      if (state.enabled) await rename(state.removedPath, state.enabledPath);
      else await unlink(state.removedPath);
      throw cause;
    }
  });
}
