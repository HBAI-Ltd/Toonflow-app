import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, opendir, readFile, realpath, rm, stat, unlink, writeAtomic } from "@toonflow/file";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import conf from "@/utils/conf";
import { t } from "@/lib/i18n";
import { isWithin, lockWorkspaceFiles, protectWorkspaceRoot, renameWorkspaceFile, resolveWorkspacePath, writeWorkspaceFile } from "@/utils/workspace/files";
import { mentionAssetType, type MentionAsset, type MentionQuery } from "@/agent/mentionSources";
import type { AssetMark } from "@/lib/assetMarks";

export type AssetRemote = { name: string; path: string };

const maxAssetBytes = 100 * 1024 * 1024;
type AssetSearch = { key: string; directory: string; offset: number; touched: number; busy: boolean; iterator: AsyncGenerator<MentionAsset>;
  timer: ReturnType<typeof setTimeout>; closing?: Promise<void> };
const assetSearches = new Map<string, AssetSearch>();
// 素材库有改动时通知已打开素材库的页面重新读取列表；设备互联的各台设备都连到这一个进程，彼此的改动由此同步。
// ACT: 只通知经本服务完成的改动；在资源管理器或 NAS 上直接增删文件不会通知，需要时再改为监视目录。
const changeListeners = new Set<() => void>();

export function onAssetChange(listener: () => void) {
  changeListeners.add(listener);
  return () => { changeListeners.delete(listener); };
}

function notifyAssetChange() {
  for (const listener of changeListeners) listener();
}

export async function getAssetsDirectory() {
  const directory = join(dirname(conf.path), "assets");
  try { return await realpath(directory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    await mkdir(directory, { recursive: true });
    return realpath(directory);
  }
}

export function listAssetRemotes() {
  return conf.get("assetRemotes", []);
}

export async function openAssetRemote(remote: AssetRemote) {
  try { return await realpath(remote.path); }
  catch (error) { throw Object.assign(new Error(t`远端文件夹「${remote.name}」无法访问，请检查网络和共享路径`), { status: 503, cause: error }); }
}

// 远端文件夹以名称挂在素材库根目录下：首段与之同名的路径落到远端目录，其余仍在本地素材目录。
// ACT: 远端会遮住之后在本地根目录外部创建的同名文件夹；需要并存时再改为保留前缀的路径方案。
export async function resolveAssetPath(path: string) {
  const [name, ...rest] = path.split(/[\\/]/).filter(part => part && part !== ".");
  const remote = listAssetRemotes().find(item => item.name === name);
  const root = remote ? await openAssetRemote(remote) : await getAssetsDirectory();
  const resolved = await resolveWorkspacePath(root, remote ? rest.join("/") || "." : path);
  const offset = relative(resolved.directory, resolved.path).split(sep).join("/");
  if (!remote && offset.toLowerCase() === assetMarksFile.toLowerCase()) throw Object.assign(new Error("素材标记文件不能作为素材读写"), { status: 400 });
  return { ...resolved, remote, assetPath: remote ? [remote.name, offset].filter(Boolean).join("/") : offset };
}

async function resolveAssetTarget(path: string) {
  const resolved = await resolveAssetPath(path);
  if (resolved.remote && resolved.directory === resolved.path) throw Object.assign(new Error("远端文件夹本身不能修改，也不能被同名素材占用"), { status: 400 });
  protectWorkspaceRoot(resolved.directory, resolved.path);
  return resolved;
}

export async function addAssetRemote(name: string, path: string) {
  const root = await getAssetsDirectory();
  if (/[\\/]/.test(name)) throw Object.assign(new Error("远端文件夹名称无效"), { status: 400 });
  const target = await resolveWorkspacePath(root, name);
  if (dirname(target.path) !== root) throw Object.assign(new Error("远端文件夹名称无效"), { status: 400 });
  if (!isAbsolute(path)) throw Object.assign(new Error("请填写远端文件夹的完整路径"), { status: 400 });
  const directory = await openAssetRemote({ name, path });
  if (!(await stat(directory)).isDirectory()) throw Object.assign(new Error("远端路径必须是文件夹"), { status: 400 });
  const dataDirectory = dirname(conf.path);
  if (isWithin(directory, dataDirectory) || isWithin(dataDirectory, directory)) {
    throw Object.assign(new Error("远端文件夹不能包含数据目录，也不能位于数据目录内"), { status: 400 });
  }
  // 校验期间可能有其他请求写入，保存前再检查本地同名项并读取最新列表。
  const existing = await lstat(target.path).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return null; throw error; });
  const remotes = listAssetRemotes();
  if (existing || remotes.some(item => item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
    throw Object.assign(new Error("素材库根目录已有同名文件夹或远端文件夹"), { status: 409 });
  }
  conf.set("assetRemotes", [...remotes, { name, path }]);
  notifyAssetChange();
}

// 标签、颜色、评级随素材目录保存在根目录的独立文件里，按素材路径记录；该文件不作为素材列出，也不能经素材接口读写。
export const assetMarksFile = ".assetMarks.json";
let marksQueue: Promise<unknown> = Promise.resolve();

export async function listAssetMarks(): Promise<Record<string, AssetMark>> {
  try { return JSON.parse((await readFile(join(await getAssetsDirectory(), assetMarksFile))).toString()); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

// ACT: 读取、修改、整份写回在进程内排队串行；多进程同时写同一素材目录时后写覆盖先写，需要时再改为文件锁。
function updateAssetMarks(update: (marks: Record<string, AssetMark>) => Record<string, AssetMark> | undefined) {
  const task = marksQueue.then(async () => {
    const marks = update(await listAssetMarks());
    if (marks) await writeAtomic(join(await getAssetsDirectory(), assetMarksFile), JSON.stringify(marks, null, 2));
  });
  marksQueue = task.catch(() => {});
  return task;
}

// 完整覆盖单个素材文件的标记；标签、颜色、评级都为空时移除该素材的记录。
export async function markAsset(path: string, mark: AssetMark) {
  const target = await resolveAssetTarget(path);
  if (!(await lstat(target.path)).isFile()) throw Object.assign(new Error("只能标记素材文件"), { status: 400 });
  const tags = [...new Set(mark.tags?.map(tag => tag.trim()).filter(Boolean))];
  await updateAssetMarks(marks => {
    delete marks[target.assetPath];
    if (tags.length || mark.color || mark.rating) {
      marks[target.assetPath] = { ...(tags.length ? { tags } : {}), ...(mark.color ? { color: mark.color } : {}), ...(mark.rating ? { rating: mark.rating } : {}) };
    }
    return marks;
  });
  notifyAssetChange();
}

// 素材移动或删除后，自身及其子路径的标记随之改到新路径或移除。
function moveAssetMarks(path: string, target?: string) {
  return updateAssetMarks(marks => {
    const entries = Object.entries(marks);
    const inside = (key: string) => key === path || key.startsWith(path + "/");
    if (!entries.some(([key]) => inside(key))) return;
    return Object.fromEntries(entries.flatMap(([key, mark]) => !inside(key) ? [[key, mark]] : target === undefined ? [] : [[target + key.slice(path.length), mark]]));
  });
}

// 只移除素材库中的挂载记录，不删除远端目录里的任何文件。
export function removeAssetRemote(name: string) {
  const remotes = listAssetRemotes();
  if (!remotes.some(item => item.name === name)) throw Object.assign(new Error("远端文件夹不存在"), { status: 404 });
  conf.set("assetRemotes", remotes.filter(item => item.name !== name));
  notifyAssetChange();
}

async function readAssetContents(path: string, signal?: AbortSignal) {
  const info = await lstat(path);
  if (!info.isFile()) throw new Error("只能读取普通素材文件");
  if (info.size > maxAssetBytes) throw new Error("素材文件不能超过 100 MB");
  const content = await readFile(path, { signal });
  if (content.byteLength > maxAssetBytes) throw new Error("素材文件不能超过 100 MB");
  return content;
}

export async function readAssetFile(path: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const resolved = await resolveAssetTarget(path);
  const release = lockWorkspaceFiles([resolved.path]);
  try {
    const content = await readAssetContents(resolved.path, signal);
    return { path: resolved.assetPath, content,
      revision: createHash("sha256").update(content).digest("hex") };
  } finally { release(); }
}

export async function writeAssetFile(path: string, content: string | Uint8Array, revision?: string) {
  if (Buffer.byteLength(content) > maxAssetBytes) throw new Error("素材文件不能超过 100 MB");
  const target = await resolveAssetTarget(path);
  const release = lockWorkspaceFiles([target.path]);
  try {
    if (revision !== undefined) {
      const current = createHash("sha256").update(await readAssetContents(target.path)).digest("hex");
      if (current !== revision) throw Object.assign(new Error("素材已被修改，请重新读取后再更新"), { status: 409, code: "ESTALE" });
    }
    await writeWorkspaceFile(target.path, content, revision === undefined);
    notifyAssetChange();
    return { path: target.assetPath, revision: createHash("sha256").update(content).digest("hex") };
  } finally { release(); }
}

export async function createAssetDirectory(path: string) {
  const target = await resolveAssetTarget(path);
  const release = lockWorkspaceFiles([target.path]);
  try { await mkdir(target.path); }
  finally { release(); }
  notifyAssetChange();
}

export async function moveAsset(path: string, target: string) {
  const source = await resolveAssetTarget(path);
  const destination = await resolveAssetTarget(target);
  if (source.directory !== destination.directory) throw Object.assign(new Error("暂不支持在本地素材与远端文件夹之间移动"), { status: 400 });
  destination.path = resolve(dirname(destination.path), basename(resolve(destination.directory, target)));
  const release = lockWorkspaceFiles([source.path, destination.path]);
  try {
    if ((await lstat(source.path)).isDirectory()) {
      if (relative(source.path, destination.path) !== "" && isWithin(source.path, destination.path)) {
        throw new Error("不能把素材文件夹移动到自身的子目录");
      }
      await closeAssetSearches(source.path);
      await closeAssetSearches(destination.path);
    }
    await renameWorkspaceFile(source.path, destination.path);
    const offset = relative(destination.directory, destination.path).split(sep).join("/");
    await moveAssetMarks(source.assetPath, destination.remote ? `${destination.remote.name}/${offset}` : offset);
    notifyAssetChange();
  } finally { release(); }
}

export async function removeAsset(path: string) {
  const target = await resolveAssetTarget(path);
  const release = lockWorkspaceFiles([target.path]);
  try {
    const info = await lstat(target.path);
    if (info.isDirectory()) {
      await closeAssetSearches(target.path);
      await rm(target.path, { recursive: true });
    }
    else if (info.isFile()) await unlink(target.path);
    else throw new Error("只能删除普通素材文件或文件夹");
    await moveAssetMarks(target.assetPath);
    notifyAssetChange();
  } finally { release(); }
}

export async function importAssetFile(cwd: string, path: string, target?: string, signal?: AbortSignal) {
  const source = await readAssetFile(path, signal);
  const directory = await realpath(cwd);
  const workspacePath = target ?? `assets/imported/${randomUUID()}${extname(source.path)}`;
  const destination = await resolveWorkspacePath(directory, workspacePath, target === undefined);
  protectWorkspaceRoot(directory, destination.path);
  const release = lockWorkspaceFiles([destination.path]);
  try {
    signal?.throwIfAborted();
    if (target === undefined) await mkdir(dirname(destination.path), { recursive: true });
    const checked = await resolveWorkspacePath(directory, workspacePath);
    signal?.throwIfAborted();
    await writeWorkspaceFile(checked.path, source.content, true);
    return { path: source.path, workspacePath: relative(directory, checked.path).split(sep).join("/"), revision: source.revision };
  } finally { release(); }
}

function closeAssetSearch(id: string, search: AssetSearch) {
  if (assetSearches.get(id) === search) assetSearches.delete(id);
  clearTimeout(search.timer);
  return search.closing ??= search.iterator.return(undefined).then(() => {});
}

async function closeAssetSearches(path: string) {
  await Promise.all([...assetSearches].filter(([, search]) => isWithin(path, search.directory) || isWithin(search.directory, path))
    .map(([id, search]) => closeAssetSearch(id, search)));
}

async function* walkAssets(path: string, recursive: boolean, depth = 0): AsyncGenerator<MentionAsset> {
  if (depth > 64) return;
  const resolved = await resolveAssetPath(path);
  const remotes = resolved.assetPath ? [] : listAssetRemotes();
  for (const remote of remotes) {
    yield { name: remote.name, path: remote.name, type: "directory" };
    // 递归搜索跳过暂时无法访问的远端文件夹，不影响本地素材的结果。
    if (recursive) {
      try { yield* walkAssets(remote.name, true, depth + 1); }
      catch (error) { console.warn(`远端素材文件夹搜索失败：${remote.name}`, error); }
    }
  }
  const entries = await opendir(resolved.path);
  for await (const entry of entries) {
    if (!entry.isFile() && !entry.isDirectory() || remotes.some(remote => remote.name === entry.name) || !resolved.assetPath && entry.name === assetMarksFile) continue;
    const relativePath = resolved.assetPath ? `${resolved.assetPath}/${entry.name}` : entry.name;
    yield { name: entry.name, path: relativePath, type: entry.isDirectory() ? "directory" : "file",
      ...(entry.isFile() ? { dataType: mentionAssetType(entry.name)?.dataType } : {}) };
    if (recursive && entry.isDirectory()) yield* walkAssets(relativePath, true, depth + 1);
  }
}

export async function queryAssets(options: MentionQuery & { path?: string }) {
  options.signal?.throwIfAborted();
  const path = options.path || ".";
  const resolved = await resolveAssetPath(path);
  // ACT: 每页扫描期间复用业务锁，目录变更时拒绝新游标；分页间释放锁并保留至多四个短期迭代器。
  const release = lockWorkspaceFiles([resolved.path]);
  try {
    const query = options.query?.trim().toLocaleLowerCase() ?? "";
    const key = JSON.stringify([resolved.directory, path, query]);
    for (const [id, search] of assetSearches) if (Date.now() - search.touched > 60000) await closeAssetSearch(id, search);
    let id: string;
    if (options.cursor) {
      const cursor = options.cursor.split(":");
      id = cursor[0]!;
      const search = assetSearches.get(id);
      if (!search || search.key !== key || String(search.offset) !== cursor[1]) throw Object.assign(new Error("分页已失效，请重新搜索"), { status: 409 });
    } else {
      id = randomUUID();
      const iterator = walkAssets(path, !!query);
      const timer = setTimeout(() => {
        const search = assetSearches.get(id);
        if (search) void closeAssetSearch(id, search).catch(error => console.warn("素材分页游标关闭失败", error));
      }, 60000);
      timer.unref();
      assetSearches.set(id, { key, directory: resolved.path, offset: 0, touched: Date.now(), busy: false, iterator, timer });
      while (assetSearches.size > 4) {
        const oldest = assetSearches.keys().next().value!;
        await closeAssetSearch(oldest, assetSearches.get(oldest)!);
      }
    }
    const search = assetSearches.get(id);
    if (!search) throw Object.assign(new Error("分页已失效，请重新搜索"), { status: 409 });
    if (search.busy) throw Object.assign(new Error("上一页仍在读取，请稍后重试"), { status: 409 });
    search.busy = true;
    const items: MentionAsset[] = [];
    const limit = Math.max(1, Math.min(50, options.limit ?? 20));
    let done = false;
    try {
      for (let scanned = 0; scanned < 2000 && items.length < limit; scanned++) {
        options.signal?.throwIfAborted();
        const next = await search.iterator.next();
        if (assetSearches.get(id) !== search) throw Object.assign(new Error("分页已失效，请重新搜索"), { status: 409 });
        if (next.done) { done = true; break; }
        search.offset++;
        const item = next.value;
        if (!query || (item.type === "file" && `${item.name} ${item.path}`.toLocaleLowerCase().includes(query))) items.push(item);
      }
      search.touched = Date.now();
      search.timer.refresh();
      if (done) await closeAssetSearch(id, search);
      return { items, ...(!done ? { nextCursor: `${id}:${search.offset}` } : {}) };
    } catch (error) {
      try { await closeAssetSearch(id, search); }
      catch (closeError) { throw new AggregateError([error, closeError], "素材查询及游标关闭失败"); }
      throw error;
    } finally { search.busy = false; }
  } finally { release(); }
}
