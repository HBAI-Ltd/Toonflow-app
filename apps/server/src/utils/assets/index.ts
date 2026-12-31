import { createHash, randomUUID } from "node:crypto";
import { directorySize, isAtomicTemporary, lstat, mkdir, opendir, readdir, readFile, realpath, rm, stat, unlink } from "@toonflow/file";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import conf from "@/utils/conf";
import { t } from "@/lib/i18n";
import { isEnabled } from "@/utils/multiTenant/mode";
import { beginWorkspaceWrite, invalidateWorkspaceUsage, projectRegistry, type WriteChange } from "@/utils/workspace/projects";
import { commitFile } from "@/utils/workspace/writeStore";
import { isWithin, lockWorkspaceFiles, protectWorkspaceRoot, renameWorkspaceFile, resolveWorkspacePath, writeWorkspaceFile } from "@/utils/workspace/files";
import { mentionAssetType, type MentionAsset, type MentionQuery } from "@/agent/mentionSources";
import type { AssetMark } from "@/lib/assetMarks";
import { assetLocation, assetTeam, assetUser, verifyAssetTeam, withAssetChange, type AssetChange, type AssetTeam } from "./access";

export { assetTeam, verifyAssetTeam };

export type AssetRemote = { name: string; path: string };

const maxAssetBytes = 100 * 1024 * 1024;
type AssetSearch = { key: string; owner?: string; directory?: string; teamId?: string; offset: number; touched: number; busy: boolean; iterator: AsyncGenerator<MentionAsset>;
  timer: ReturnType<typeof setTimeout>; closing?: Promise<void> };
const assetSearches = new Map<string, AssetSearch>();

// 同一浏览器可能在其他标签页切换账号。页面编号只用于拒绝过期请求，不能指定访问谁的目录。
export function assertAssetUser(expectedUserId: unknown) {
  const owner = assetUser();
  if (owner && expectedUserId !== owner) throw Object.assign(new Error("登录账号已变化，请刷新页面后重试"), { status: 401 });
}

// ACT: 实时通知限同一实例，其他实例和外部改动在重新加载列表时可见。
const changeListeners = new Map<() => void, string | undefined>();

export function onAssetChange(listener: () => void) {
  changeListeners.set(listener, assetUser());
  return () => { changeListeners.delete(listener); };
}

function notifyAssetChange(team?: AssetTeam) {
  const user = assetUser();
  const recipients = new Set(team ? team.members.map(member => member.id) : [user]);
  for (const [listener, id] of changeListeners) if (recipients.has(id)) listener();
}

export async function getAssetsDirectory() {
  const owner = assetUser();
  if (owner) return projectRegistry().assetDirectory(owner);
  const directory = join(dirname(conf.path), "assets");
  try { return await realpath(directory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    await mkdir(directory, { recursive: true });
    return realpath(directory);
  }
}

export function listAssetRemotes() {
  return isEnabled() ? [] : conf.get("assetRemotes", []);
}

export async function openAssetRemote(remote: AssetRemote) {
  if (isEnabled()) throw Object.assign(new Error("多租户素材库不支持远端文件夹"), { status: 403 });
  try { return await realpath(remote.path); }
  catch (error) { throw Object.assign(new Error(t`远端文件夹「${remote.name}」无法访问，请检查网络和共享路径`), { status: 503, cause: error }); }
}

function reservedAssetName(name: string) {
  return isEnabled() && (/^(\.agent|\.toonflowDirectory|\.assetMarks\.json)$/i.test(name) || name.includes("\\"));
}

export function visibleAssetName(name: string) {
  return !!name && name !== "." && name !== ".." && !name.includes("/") && !isAtomicTemporary(name) && !reservedAssetName(name);
}

// 远端文件夹以名称挂在素材库根目录下：首段与之同名的路径落到远端目录，其余仍在本地素材目录。
// ACT: 远端会遮住之后在本地根目录外部创建的同名文件夹；需要并存时再改为保留前缀的路径方案。
async function resolvePath(path: string, team: AssetTeam) {
  const { owner, member, path: localPath } = assetLocation(team, path);
  if (path.split("/").some(reservedAssetName)) {
    throw Object.assign(new Error("素材路径无效"), { status: 400 });
  }
  const [name, ...rest] = localPath.split(/[\\/]/).filter(part => part && part !== ".");
  const remote = listAssetRemotes().find(item => item.name === name);
  const root = remote ? await openAssetRemote(remote) : member ? await projectRegistry().assetDirectory(member.id) : await getAssetsDirectory();
  const resolved = await resolveWorkspacePath(root, remote ? rest.join("/") || "." : localPath);
  const offset = relative(resolved.directory, resolved.path).split(sep).join("/");
  if (!remote && offset.toLowerCase() === assetMarksFile.toLowerCase()) throw Object.assign(new Error("素材标记文件不能作为素材读写"), { status: 400 });
  const markPath = remote ? [remote.name, offset].filter(Boolean).join("/") : offset;
  const assetPath = member ? [member.path, offset].filter(Boolean).join("/") : markPath;
  return { ...resolved, remote, assetPath, markPath, owner, ownerName: member?.name,
    async verifyAccess() { if (team && owner) await verifyAssetTeam(team, [owner]); } };
}

export async function resolveAssetPath(path: string) {
  return resolvePath(path, await assetTeam());
}

type AssetTarget = Awaited<ReturnType<typeof resolveAssetPath>>;

async function resolveAssetTarget(path: string, team: AssetTeam) {
  const resolved = await resolvePath(path, team);
  if (resolved.remote && resolved.directory === resolved.path) throw Object.assign(new Error("远端文件夹本身不能修改，也不能被同名素材占用"), { status: 400 });
  if (team && resolved.path === resolved.directory) throw Object.assign(new Error("成员目录本身不能修改"), { status: 400 });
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
async function changeAsset<T>(paths: string[], change: (scope: AssetChange) => Promise<T>) {
  const team = await assetTeam();
  const result = await withAssetChange(team, paths, async scope => {
    const value = await change(scope);
    for (const owner of scope.owners) invalidateWorkspaceUsage(owner);
    return value;
  });
  // 变更通知中不带素材路径。长操作结束时重新取成员，避免向已经离队的会话推送。
  const current = team && await assetTeam().catch(error => { console.warn("素材库通知获取成员失败", error); });
  notifyAssetChange(current && current.id === team?.id ? current : null);
  return result;
}

type AssetMutation = { directory: boolean; run(): Promise<void> };

// 先按写入目录申请空间。云端目录逐项移动或删除期间只保留目录租约，避免阻塞数据库写入和租约续期。
async function commitAsset(scope: AssetChange, owner: string | undefined, write?: () => Promise<void>, change?: WriteChange, mutation?: AssetMutation) {
  if (!owner) {
    await mutation?.run();
    return write?.();
  }
  const permit = change && await beginWorkspaceWrite(change, assetUser(), owner);
  let committed = false;
  let applied = false;
  try {
    await scope.verifyLeases();
    if (mutation?.directory) {
      await scope.verifyAccess();
      await mutation.run();
      applied = true;
      await scope.verifyLeases();
    }
    if (applied && !write && !permit) committed = true;
    else committed = await commitFile(owner, permit, async () => {
      if (mutation && !applied) {
        await mutation.run();
        applied = true;
      }
      await write?.();
    }, scope.verifyAccess);
  } catch (cause) {
    // ACT: 对象存储与标记文件无法一起原子提交。保留已完成的移动，不自动回删文件。
    if (applied) throw Object.assign(new Error("素材位置或内容已变更，未能确认全部操作完成。请刷新素材库并核对文件和标记。", { cause }), { status: 409 });
    throw cause;
  } finally { await permit?.(committed); }
}

async function saveAsset(scope: AssetChange, owner: string | undefined, path: string, content: string | Uint8Array, exclusive: boolean, mutation?: AssetMutation) {
  // 同名目录在对象存储中可能只有子对象。需在账号租约内检查，实际写入仍独占创建。
  if (owner && exclusive && await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  })) throw Object.assign(new Error("已存在同名文件或目录"), { status: 409, code: "EEXIST" });
  const change = { bytes: Buffer.byteLength(content), target: path, replace: exclusive ? undefined : path };
  await commitAsset(scope, owner, () => writeWorkspaceFile(path, content, exclusive), change, mutation);
}

async function marksPath(root: string) {
  return isEnabled() ? (await resolveWorkspacePath(root, assetMarksFile)).path : join(root, assetMarksFile);
}

export async function listAssetMarks(root: string): Promise<Record<string, AssetMark>> {
  try { return JSON.parse(await readFile(await marksPath(root), "utf8")); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

function updateAssetMarks(scope: AssetChange, target: AssetTarget, update: (marks: Record<string, AssetMark>) => Record<string, AssetMark> | undefined, mutation?: AssetMutation) {
  const apply = async () => {
    const root = target.remote ? await getAssetsDirectory() : target.directory;
    const marks = update(Object.assign(Object.create(null), await listAssetMarks(root)));
    if (marks) return saveAsset(scope, target.owner, await marksPath(root), JSON.stringify(marks, null, 2), false, mutation);
    if (mutation) return commitAsset(scope, target.owner, undefined, undefined, mutation);
  };
  if (target.owner) return apply();
  const task = marksQueue.then(apply);
  marksQueue = task.catch(() => {});
  return task;
}

// 完整覆盖单个素材文件的标记；标签、颜色、评级都为空时移除该素材的记录。
export async function markAsset(path: string, mark: AssetMark) {
  return changeAsset([path], async scope => {
    const target = await resolveAssetTarget(path, scope.team);
    if (!(await lstat(target.path)).isFile()) throw Object.assign(new Error("只能标记素材文件"), { status: 400 });
    const tags = [...new Set(mark.tags?.map(tag => tag.trim()).filter(Boolean))];
    await updateAssetMarks(scope, target, marks => {
      delete marks[target.markPath];
      if (tags.length || mark.color || mark.rating) {
        marks[target.markPath] = { ...(tags.length ? { tags } : {}), ...(mark.color ? { color: mark.color } : {}), ...(mark.rating ? { rating: mark.rating } : {}) };
      }
      return marks;
    });
  });
}

// 素材移动或删除后，自身及其子路径的标记随之改到新路径或移除。
function moveAssetMarks(scope: AssetChange, source: AssetTarget, mutation: AssetMutation, target?: string) {
  const path = source.markPath;
  return updateAssetMarks(scope, source, marks => {
    const entries = Object.entries(marks);
    const inside = (key: string) => key === path || key.startsWith(path + "/");
    if (!entries.some(([key]) => inside(key))) return;
    return Object.fromEntries(entries.flatMap(([key, mark]) => !inside(key) ? [[key, mark]] : target === undefined ? [] : [[target + key.slice(path.length), mark]]));
  }, mutation);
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
  const resolved = await resolveAssetTarget(path, await assetTeam());
  const release = lockWorkspaceFiles([resolved.path]);
  try {
    const content = await readAssetContents(resolved.path, signal);
    await resolved.verifyAccess();
    return { path: resolved.assetPath, content,
      revision: createHash("sha256").update(content).digest("hex") };
  } finally { release(); }
}

export async function writeAssetFile(path: string, content: string | Uint8Array, revision?: string) {
  return changeAsset([path], async scope => {
    if (Buffer.byteLength(content) > maxAssetBytes) throw new Error("素材文件不能超过 100 MB");
    const target = await resolveAssetTarget(path, scope.team);
    const release = lockWorkspaceFiles([target.path]);
    try {
      if (revision !== undefined) {
        const current = createHash("sha256").update(await readAssetContents(target.path)).digest("hex");
        if (current !== revision) throw Object.assign(new Error("素材已被修改，请重新读取后再更新"), { status: 409, code: "ESTALE" });
      }
      await saveAsset(scope, target.owner, target.path, content, revision === undefined);
      return { path: target.assetPath, revision: createHash("sha256").update(content).digest("hex") };
    } finally { release(); }
  });
}

export async function createAssetDirectory(path: string) {
  return changeAsset([path], async scope => {
    const target = await resolveAssetTarget(path, scope.team);
    const release = lockWorkspaceFiles([target.path]);
    try { await commitAsset(scope, target.owner, async () => { await mkdir(target.path); }); }
    finally { release(); }
  });
}

// 跨成员移动改变空间归属。源库变小，目标库需要同时容纳素材和新增标记。
async function moveBetweenMembers(scope: AssetChange, source: AssetTarget, destination: AssetTarget, offset: string, move: AssetMutation) {
  const marks = await listAssetMarks(source.directory);
  const moved = Object.entries(marks).filter(([key]) => key === source.markPath || key.startsWith(source.markPath + "/"));
  if (!moved.length) {
    return commitAsset(scope, destination.owner, undefined, { source: source.path, target: destination.path }, move);
  }
  const incoming = Object.assign(Object.create(null), await listAssetMarks(destination.directory));
  for (const [key, mark] of moved) {
    incoming[offset + key.slice(source.markPath.length)] = mark;
    delete marks[key];
  }
  const sourceMarks = await marksPath(source.directory);
  const destinationMarks = await marksPath(destination.directory);
  const content = JSON.stringify(incoming, null, 2);
  const size = move.directory ? await directorySize(source.path, name => !isAtomicTemporary(name)) : (await lstat(source.path)).size;
  await commitAsset(scope, destination.owner, async () => {
    // 先保存目标库标记，避免目标写入失败时两侧都丢失标记。
    await writeWorkspaceFile(destinationMarks, content);
    await writeWorkspaceFile(sourceMarks, JSON.stringify(marks, null, 2));
  }, { bytes: size + Buffer.byteLength(content), replace: destinationMarks, target: destination.path }, move);
}

export async function moveAsset(path: string, target: string) {
  return changeAsset([path, target], async scope => {
    const source = await resolveAssetTarget(path, scope.team);
    const destination = await resolveAssetTarget(target, scope.team);
    if (!scope.team && source.directory !== destination.directory) throw Object.assign(new Error("暂不支持在本地素材与远端文件夹之间移动"), { status: 400 });
    const local = assetLocation(scope.team, target).path;
    destination.path = resolve(dirname(destination.path), basename(resolve(destination.directory, local)));
    const release = lockWorkspaceFiles([source.path, destination.path]);
    try {
      const move = { directory: (await lstat(source.path)).isDirectory(), run: () => renameWorkspaceFile(source.path, destination.path) };
      if (move.directory) {
        if (relative(source.path, destination.path) !== "" && isWithin(source.path, destination.path)) {
          throw new Error("不能把素材文件夹移动到自身的子目录");
        }
        await closeAssetSearches(source.path, scope.team?.id);
        await closeAssetSearches(destination.path, scope.team?.id);
      }
      const offset = relative(destination.directory, destination.path).split(sep).join("/");
      if (source.owner !== destination.owner) return await moveBetweenMembers(scope, source, destination, offset, move);
      await moveAssetMarks(scope, source, move, destination.remote ? `${destination.remote.name}/${offset}` : offset);
    } finally { release(); }
  });
}

export async function removeAsset(path: string) {
  return changeAsset([path], async scope => {
    const target = await resolveAssetTarget(path, scope.team);
    const release = lockWorkspaceFiles([target.path]);
    try {
      const info = await lstat(target.path);
      if (!info.isDirectory() && !info.isFile()) throw new Error("只能删除普通素材文件或文件夹");
      if (info.isDirectory()) await closeAssetSearches(target.path, scope.team?.id);
      await moveAssetMarks(scope, target, {
        directory: info.isDirectory(),
        run: () => info.isDirectory() ? rm(target.path, { recursive: true }) : unlink(target.path),
      });
    } finally { release(); }
  });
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

async function closeAssetSearches(path: string, teamId?: string) {
  await Promise.all([...assetSearches].filter(([, search]) => search.directory
    ? isWithin(path, search.directory) || isWithin(search.directory, path)
    : search.teamId === teamId)
    .map(([id, search]) => closeAssetSearch(id, search)));
}

async function* walkMembers(team: NonNullable<AssetTeam>, recursive: boolean): AsyncGenerator<MentionAsset> {
  for (const { name, path } of team.members) {
    yield { name, path, type: "directory", ownerName: name };
    if (recursive) yield* walkAssets(await resolvePath(path, team), true);
  }
}

async function* walkAssets(resolved: AssetTarget, recursive: boolean, depth = 0): AsyncGenerator<MentionAsset> {
  if (depth > 64) return;
  const remotes = resolved.assetPath ? [] : listAssetRemotes();
  for (const remote of remotes) {
    yield { name: remote.name, path: remote.name, type: "directory" };
    // 递归搜索跳过暂时无法访问的远端文件夹，不影响本地素材的结果。
    if (recursive) {
      try { yield* walkAssets(await resolveAssetPath(remote.name), true, depth + 1); }
      catch (error) { console.warn(`远端素材文件夹搜索失败：${remote.name}`, error); }
    }
  }
  // 挂载存储不支持 opendir，个人库逐层列举，单机大目录保留流式遍历。
  const entries = isEnabled() ? await readdir(resolved.path, { withFileTypes: true }) : await opendir(resolved.path);
  for await (const entry of entries) {
    if (!entry.isFile() && !entry.isDirectory() || !visibleAssetName(entry.name) || remotes.some(remote => remote.name === entry.name) || !resolved.assetPath && entry.name === assetMarksFile) continue;
    const relativePath = resolved.assetPath ? `${resolved.assetPath}/${entry.name}` : entry.name;
    yield { name: entry.name, path: relativePath, type: entry.isDirectory() ? "directory" : "file",
      ...(resolved.ownerName ? { ownerName: resolved.ownerName } : {}),
      ...(entry.isFile() ? { dataType: mentionAssetType(entry.name)?.dataType } : {}) };
    if (recursive && entry.isDirectory()) {
      const child = await resolveWorkspacePath(resolved.directory, relative(resolved.directory, join(resolved.path, entry.name)));
      yield* walkAssets({ ...resolved, path: child.path, assetPath: relativePath }, true, depth + 1);
    }
  }
}

export async function queryAssets(options: MentionQuery & { path?: string }) {
  options.signal?.throwIfAborted();
  const path = options.path || ".";
  const team = await assetTeam();
  const resolved = team && path === "." ? undefined : await resolvePath(path, team);
  // ACT: 每个账号在当前实例保留至多四个短期游标，避免其他人的搜索挤掉自己的分页。
  const release = resolved && lockWorkspaceFiles([resolved.path]);
  try {
    const query = options.query?.trim().toLocaleLowerCase() ?? "";
    const owner = assetUser();
    // 每页按当前成员集合匹配游标，移除、离队或转队后不能继续读取旧迭代器。
    const key = JSON.stringify([owner, team?.id, team?.members.map(member => [member.id, member.name]), resolved?.directory, path, query]);
    for (const [id, search] of assetSearches) if (Date.now() - search.touched > 60000) await closeAssetSearch(id, search);
    let id: string;
    if (options.cursor) {
      const cursor = options.cursor.split(":");
      id = cursor[0]!;
      const search = assetSearches.get(id);
      if (!search || search.key !== key || String(search.offset) !== cursor[1]) throw Object.assign(new Error("分页已失效，请重新搜索"), { status: 409 });
    } else {
      id = randomUUID();
      const iterator = resolved ? walkAssets(resolved, !!query) : walkMembers(team!, !!query);
      const timer = setTimeout(() => {
        const search = assetSearches.get(id);
        if (search) void closeAssetSearch(id, search).catch(error => console.warn("素材分页游标关闭失败", error));
      }, 60000);
      timer.unref();
      assetSearches.set(id, { key, owner, teamId: team?.id, directory: resolved?.path, offset: 0, touched: Date.now(), busy: false, iterator, timer });
      const searches = [...assetSearches].filter(([, search]) => search.owner === owner);
      for (const [oldest, search] of searches.slice(0, -4)) await closeAssetSearch(oldest, search);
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
        const displayPath = item.ownerName ? item.path.replace(/^[^/]+/, () => item.ownerName!) : item.path;
        if (!query || (item.type === "file" && `${item.name} ${displayPath}`.toLocaleLowerCase().includes(query))) items.push(item);
      }
      if (team) await verifyAssetTeam(team);
      search.touched = Date.now();
      search.timer.refresh();
      if (done) await closeAssetSearch(id, search);
      return { items, ...(!done ? { nextCursor: `${id}:${search.offset}` } : {}) };
    } catch (error) {
      try { await closeAssetSearch(id, search); }
      catch (closeError) { throw new AggregateError([error, closeError], "素材查询及游标关闭失败"); }
      throw error;
    } finally { search.busy = false; }
  } finally { release?.(); }
}
