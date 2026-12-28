import type { Request } from "express";
import { dirname, extname, relative, resolve, sep } from "node:path";
import { currentIdentity, requestIdentity } from "@/utils/multiTenant/context";
import { beginEvent, notifyEvent, requireCapability, runEvent } from "@/utils/multiTenant/registry";
import { isEnabled } from "@/utils/multiTenant/mode";
import { commitFile, fileIdentity, identityKey, prepareOperation, verifyIdentity, verifyParent, withLocalMutation, type WriteOperation } from "./writeStore";

// 接入点：多租户下的项目登记。工作区、文件、生成这些创作功能的代码只认这里；
// 归属与位置由当前请求绑定的工作区模块提供。
export type ProjectRegistry = {
  /** 文件正式提交前在同一个事务中锁定项目登记，核对当前归属、共享权限和项目状态。 */
  verifyWrite(transaction: unknown, userId: string, projectId: string, directory?: string): Promise<void>;
  /** 本人未删除的项目和个人素材库，供空间策略核算用量。 */
  directories(userId: string): Promise<string[]>;
  /** 个人素材库独立于项目，使用已核对访问权的素材所有者编号。 */
  assetDirectory(userId: string): Promise<string>;
  withAssetLease<T>(userId: string, change: (verify: () => Promise<void>) => Promise<T>): Promise<T>;
  /** 新建或克隆项目前调用：确认请求来自已登录账号的应用页面。 */
  assertRequest(req: Request): void;
  /** 按项目编号核对本人或共享权限，未授权与项目不存在都返回 404。 */
  find(req: Request, id: string): Promise<{ id: string; name: string; directory: string; ownerUserId: string; shared: boolean }>;
  /** 克隆用：在当前账号名下建好项目文件夹（名称被占用时自动加编号），还不登记。 */
  prepareFolder(req: Request, name: string): Promise<{ name: string; directory: string }>;
  /** 把已经建好文件夹、写完文件的项目登记到当前账号名下。 */
  register(req: Request, id: string, name: string, verify?: (transaction: unknown) => Promise<void>): Promise<{ id: string; name: string }>;
};

export function projectRegistry() {
  return requireCapability<{ workspaceRegistry(): ProjectRegistry }>("workspace.projects").workspaceRegistry();
}

// 路径只作为已解析项目编号的索引，不能作为归属证明。提交时再查询该项目的实时登记。
const directories = new Map<string, { id: string; ownerUserId: string }>();
const directoryKey = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
export function rememberProject(directory: string, id: string, ownerUserId: string) {
  directories.set(directoryKey(directory), { id, ownerUserId });
}
export function projectScope(directory: string) {
  return isEnabled() ? directories.get(directoryKey(directory))?.id : undefined;
}
function projectForFile(path?: string) {
  if (!path) return;
  let folder = dirname(directoryKey(path));
  for (;;) {
    const project = directories.get(folder);
    if (project) return { ...project, directory: folder };
    const parent = dirname(folder);
    if (folder === parent) return;
    folder = parent;
  }
}

// 私有对话、任务记录不会改变成员看到的文件树。移动时只要任一端可见就要更新。
function visiblePath(project: string, path: string) {
  const file = projectForFile(path);
  return file?.id === project && !/^\.agent(?:[\\/]|$)/i.test(relative(file.directory, path));
}

// 网络应用每次写入时查询当前策略。身份、资源归属仍由项目登记独立校验。
export type WriteChange = ({ bytes: number } | { source: string }) & { replace?: string; target?: string; project?: string };
export async function assertStorageAvailable(req: Request) {
  if (!isEnabled()) return;
  const user = requestIdentity(req);
  if (user?.role !== "user") throw Object.assign(new Error("无法确认项目所属账号"), { status: 403 });
  await runEvent("workspace.check", { userId: user.id, ownerUserId: req.res?.locals.multiTenantProject?.ownerUserId ?? user.id }, async () => {});
}
export function invalidateWorkspaceUsage(userId = currentIdentity()?.id) {
  if (isEnabled()) void notifyEvent("workspace.changed", { userId });
}
function writeActor(userId?: string) {
  const user = currentIdentity();
  const id = userId ?? (user?.role === "user" ? user.id : undefined);
  if (!id) throw Object.assign(new Error("无法确认项目所属账号"), { status: 403 });
  return id;
}
export async function beginWorkspaceWrite(change: WriteChange, userId?: string, ownerUserId?: string) {
  if (!isEnabled()) return;
  const path = change.target ?? change.replace;
  const actor = writeActor(userId);
  const file = projectForFile(path);
  if (file && change.project && file.id !== change.project) throw Object.assign(new Error("项目已变更，请重新打开"), { status: 409 });
  return beginEvent("workspace.write", {
    userId: actor, ownerUserId: file?.ownerUserId ?? ownerUserId ?? actor, projectId: change.project ?? file?.id,
    bytes: "bytes" in change ? change.bytes : undefined, extension: path ? extname(path).toLowerCase() : undefined,
    change: Object.freeze({ ...change }),
  });
}
const relativeFile = (directory: string, path: string) => relative(directory, path).split(sep).join("/");
export function workspaceIdentity(directory: string, path: string) {
  return fileIdentity(projectScope(directory) ?? directory, relativeFile(directory, path), path);
}

// 建目录、改名和删除同样在提交时核对共享权限。只有改名和删除会移走已有的源路径。
export async function withProjectMutation(project: string | undefined, write: () => Promise<void>, userId?: string,
  { source, target, parentIdentity }: { source?: string; target?: string; parentIdentity?: string } = {}) {
  const paths = [source, target].filter((path): path is string => !!path);
  if (!isEnabled()) {
    if (target && parentIdentity !== undefined) await verifyParent("", "", target, parentIdentity);
    return source && source !== target ? withLocalMutation(paths, write) : write();
  }
  if (!project) throw Object.assign(new Error("无法确认项目归属，请重新打开项目"), { status: 409 });
  function projectFile(path: string) {
    const item = projectForFile(path);
    if (!item || item.id !== project) throw Object.assign(new Error("项目已变更，请重新打开"), { status: 409 });
    return relativeFile(item.directory, path);
  }
  const moved = source && source !== target ? paths.map(path => identityKey(project, projectFile(path), path)) : undefined;
  const id = writeActor(userId);
  const finish = await beginEvent("workspace.mutate", { userId: id, projectId: project });
  let success = false;
  try {
    const treeProject = paths.some(path => visiblePath(project, path)) ? project : undefined;
    success = await commitFile(id, finish, write, async trx => {
      await projectRegistry().verifyWrite(trx, id, project);
      if (target && parentIdentity !== undefined) await verifyParent(project, projectFile(target), target, parentIdentity, trx);
    }, { treeProject, moved });
  } finally { await finish(success); }
}
export async function withWorkspaceWrite(change: WriteChange & { directory?: string }, write: () => Promise<void>, userId?: string, operation?: WriteOperation) {
  if (!isEnabled()) {
    if (operation) await verifyIdentity(operation);
    return write();
  }
  const id = writeActor(userId);
  const project = operation?.project ?? change.project ?? projectForFile(change.target ?? change.replace)?.id;
  if (!project) throw Object.assign(new Error("无法确认项目归属，请重新打开项目"), { status: 409 });
  const verify = (trx: unknown) => projectRegistry().verifyWrite(trx, id, project, change.directory);
  if (operation && await prepareOperation(id, operation, verify)) return;
  const target = change.target ?? operation?.path;
  const finish = await beginWorkspaceWrite({ ...change, target, project }, id);
  let success = false;
  try {
    // 有期望版本的正文或画布只能更新已有文件，直接跳过目录检查。
    const path = target ?? change.replace;
    const treeProject = !operation?.expected && path && visiblePath(project, path) ? project : undefined;
    success = await commitFile(id, finish, write, verify, { operation, treeProject, replace: change.replace });
  } finally { await finish?.(success); }
}
