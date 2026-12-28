import { constants, copyFile, cp, isAtomicTemporary, isStoragePath, lstat, mkdir, open, readdir, rename, rm, rmdir, stat, unlink, realpath, realpathAfterStat, writeAtomic } from "@toonflow/file";
import { isPrivateProjectPath } from "@toonflow/contracts/projectArchive";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Request } from "express";
import { z } from "zod";
import { resolveWorkspace } from "@/utils/workspace";
import { currentIdentity } from "@/utils/multiTenant/context";
import { isEnabled } from "@/utils/multiTenant/mode";
import { withWorkspaceWrite } from "./projects";
import { t } from "@/lib/i18n";

export async function writeWorkspaceFile(path: string, content: string | Uint8Array, exclusive = false) {
  // ACT: 目标已是文件夹时，rename 在 Windows 上会重试 5 秒再抛 EPERM、在 Linux/macOS 抛 EISDIR；仅新建写入仍返回 EEXIST。
  if (!exclusive) {
    const existing = await stat(path).catch(error => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (existing?.isDirectory()) throw Object.assign(new Error(t`你选中的是文件夹，但这里需要的是文件。请重新选择具体文件。`), { code: "EISDIR" });
  }
  await writeAtomic(path, content, { exclusive });
}

// 已经解析过归属的项目内容才走这个入口，插件安装和宿主配置仍使用普通文件写入。
export function writeProjectFile(path: string, content: string | Uint8Array, exclusive = false, owner?: string, directory?: string) {
  const bytes = typeof content === "string" ? Buffer.byteLength(content) : content.byteLength;
  return withWorkspaceWrite({ directory, bytes, replace: path }, async () => {
    if (directory) await protectCanvasOverwrite(directory, path, exclusive);
    await writeWorkspaceFile(path, content, exclusive);
  }, owner);
}

export async function copyWorkspaceFile(source: string, target: string) {
  const info = await lstat(source);
  if (info.isSymbolicLink() || (!info.isFile() && !info.isDirectory())) throw Object.assign(new Error("只能复制普通文件或文件夹"), { status: 403 });
  if (!info.isDirectory()) return copyFile(source, target, constants.COPYFILE_EXCL);
  if (isWithin(source, target)) throw Object.assign(new Error("不能把文件夹复制到自身或子目录"), { status: 400 });
  await mkdir(target);
  try {
    // 目标文件夹由上面的 mkdir 独占创建，内容逐个子项复制：Bun 的 cp 带 errorOnExist 时连已存在的目标文件夹本身也报 EEXIST，
    // 整个文件夹一次复制进刚建好的目标必定失败；逐个子项时目标都还不存在，同名冲突照样报错、不覆盖。
    for (const name of await readdir(source)) {
      if (isAtomicTemporary(name)) continue;
      await cp(join(source, name), join(target, name), {
        recursive: true,
        force: false,
        errorOnExist: true,
        dereference: false,
        async filter(path) {
          if (isAtomicTemporary(basename(path))) return false;
          const entry = await lstat(path);
          if (entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory()) || !isWithin(source, await realpath(path))) {
            throw new Error("不能复制包含符号链接或特殊文件的文件夹");
          }
          return true;
        },
      });
    }
  } catch (cause) {
    // ACT: 失败保留已复制内容，不递归回滚删除可能被外部加入文件的目标目录。
    // 给用户的说明由接口按工作区内的相对路径组装，这里不带服务端路径。
    throw Object.assign(new Error("复制未完成，已复制的内容已保留", { cause }), { code: "ECOPYINCOMPLETE" });
  }
}

export async function renameWorkspaceFile(source: string, target: string) {
  const info = await lstat(source);
  if (source === target || (process.platform === "win32" && !isStoragePath(target) && source.toLowerCase() === target.toLowerCase())) {
    if (source !== target) await rename(source, target);
    return;
  }
  // 挂载目录可能只有子对象，同名文件的独占复制不会检测这个目录。
  if (info.isDirectory() || isStoragePath(target)) {
    const exists = await lstat(target).catch((err: NodeJS.ErrnoException) => { if (err.code === "ENOENT") return null; throw err; });
    if (exists) throw Object.assign(new Error("已存在同名文件或目录"), { code: "EEXIST" });
    if (info.isDirectory()) return rename(source, target);
  }
  await copyFile(source, target, constants.COPYFILE_EXCL);
  // 源文件移除失败时保留挂载存储的副本，不能通过失败回滚删除线上对象。
  try { await unlink(source); }
  catch (err) {
    if (!isStoragePath(target)) await unlink(target).catch(error => console.warn(`重命名回滚失败：${target}`, error));
    throw err;
  }
}

export function isCanvasPath(file: string) {
  // 复制画布时先在项目根的随机临时副本里改写节点及引用，最后才改名发布。
  return /\.json$/i.test(file) && !isPrivateProjectPath(file) && !/(?:^|\/)assets\//i.test(file)
    && !/^\.toonflowCopy[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}(?:\/|$)/i.test(file);
}

// 在提交事务锁定项目后检查实际目标，避免普通文件在排队期间已变为协作画布。
export async function protectCanvasOverwrite(directory: string, path: string, exclusive: boolean) {
  if (!exclusive && isEnabled() && isCanvasPath(workspaceRelativePath(directory, path)) && await hasCanvasFile(path)) {
    throw Object.assign(new Error("画布不支持整文件覆盖，请通过画布操作修改"), { status: 409, code: "ECANVAS" });
  }
}

export async function hasCanvasFile(path: string, excludedPath?: string): Promise<boolean> {
  if (excludedPath && isWithin(excludedPath, path)) return false;
  const info = await lstat(path).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return null; throw error; });
  if (!info) return false;
  if (info.isDirectory()) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      if (entry.isDirectory() && ["assets", ".agent"].includes(entry.name.toLowerCase())) continue;
      if ((entry.isFile() || entry.isDirectory()) && await hasCanvasFile(resolve(path, entry.name), excludedPath)) return true;
    }
    return false;
  }
  if (!info.isFile() || !/\.json$/i.test(path)) return false;
  const file = await open(path, "r");
  try {
    const buffer = Buffer.alloc(4096);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    const header = buffer.toString("utf8", 0, bytesRead);
    if (/^\s*[^\s{]/.test(header)) return false;
    // ACT: 与前端一致，只快速识别根对象首字段；其他顺序完整解析，避免嵌套标记误判。
    if (/^\s*\{\s*"toonflowCanvas"\s*:\s*true\s*[,}]/.test(header)) return true;
    return JSON.parse((bytesRead < buffer.length ? header : await file.readFile("utf8")).trimStart())?.toonflowCanvas === true;
  } catch (error) {
    if (error instanceof SyntaxError) return false;
    throw error;
  } finally { await file.close(); }
}

const deletingCanvases = new Set<string>();
export async function removeWorkspaceFile(directory: string, path: string, recursive = false) {
  const info = await lstat(path);
  if (info.isDirectory() && !recursive) return rmdir(path);
  directory = await realpath(directory);
  const ignored = relative(directory, path).split(sep).some(part => ["assets", ".agent"].includes(part.toLowerCase()));
  if (ignored || !await hasCanvasFile(path)) return rm(path, { recursive });
  const key = process.platform === "win32" ? directory.toLowerCase() : directory;
  // ACT: 单进程内仅协调画布删除，避免锁根目录影响 Agent 会话及并行素材清理；多进程需共享此锁。
  if (deletingCanvases.has(key)) throw Object.assign(new Error("画布正在删除，请稍后重试"), { status: 409, code: "EBUSY" });
  deletingCanvases.add(key);
  try {
    if (!await hasCanvasFile(directory, path)) {
      throw Object.assign(new Error("项目里需要保留至少一个画布。你可以先新建一个，再删除这个画布。"), { status: 409, code: "ELASTCANVAS" });
    }
    await rm(path, { recursive });
  } finally { deletingCanvases.delete(key); }
}

export function isWithin(root: string, path: string) {
  const offset = relative(root, path);
  return offset !== ".." && !offset.startsWith(`..${sep}`) && !isAbsolute(offset);
}

const accountIdSchema = z.uuid();
// 项目文件由队长和成员共用，.agent 始终指向实际登录者的私有目录。账号编号只取自服务端身份。
export function agentDirectory(root: string) {
  const directory = join(root, ".agent");
  if (!isEnabled()) return directory;
  const user = currentIdentity();
  if (user?.role !== "user" || !accountIdSchema.safeParse(user.id).success) throw Object.assign(new Error("无法确认对话所属账号"), { status: 403 });
  return join(directory, user.id);
}

export function workspaceRelativePath(root: string, path: string) {
  if (isEnabled() && isWithin(join(root, ".agent"), path)) {
    const directory = agentDirectory(root);
    if (!isWithin(directory, path)) throw Object.assign(new Error("只能访问自己的对话"), { status: 403 });
    return join(".agent", relative(directory, path)).split(sep).join("/");
  }
  return relative(root, path).split(sep).join("/");
}

export async function resolveWorkspaceFile(req: Request, directory: string, path: string) {
  const root = await resolveWorkspace(req, directory);
  // 根目录已确认存在；如果真实路径不同，仍按普通路径检查工作区边界。
  if (path === "" && (await realpathAfterStat(root)) === root) return { directory: root, path: root };
  return resolveWorkspacePath(root, path);
}

export async function resolveWorkspacePath(root: string, path: string, allowMissingParents = false) {
  if (isAbsolute(path) || path.split(/[\\/]/).some(part => part === ".." || isAtomicTemporary(part) || /[<>:"|?*\x00-\x1f]/.test(part)
    || (process.platform === "win32" && part !== "." && (/[. ]$/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))))) {
    throw Object.assign(new Error("文件路径无效"), { status: 400 });
  }
  let target = resolve(root, path);
  const agentRoot = isEnabled() ? join(root, ".agent") : undefined;
  const privateRoot = agentRoot && isWithin(agentRoot, target) ? agentDirectory(root) : undefined;
  if (agentRoot && privateRoot) target = resolve(privateRoot, relative(agentRoot, target));
  // 允许缺少上级目录时，上级路径中间是文件也按“不存在”往上找（Linux、macOS 对这种路径报 ENOTDIR，Windows 报 ENOENT），找到后统一说明。
  const missing = (err: NodeJS.ErrnoException) => { if (err.code === "ENOENT" || allowMissingParents && err.code === "ENOTDIR") return null; throw err; };
  const info = await lstat(target).catch(missing);
  if (info?.isSymbolicLink()) throw Object.assign(new Error("不能通过符号链接操作文件"), { status: 403 });
  let parent = dirname(target);
  if (!info && allowMissingParents) {
    let existing;
    while (!(existing = await lstat(parent).catch(missing))) parent = dirname(parent);
    // 最近的已存在上级是文件时，缺少的文件夹建不出来。
    if (!existing.isDirectory() && !existing.isSymbolicLink()) throw Object.assign(new Error("上级路径不是文件夹，无法在其中新建文件或文件夹"), { status: 400 });
  }
  const actual = info ? await realpathAfterStat(target) : resolve(await realpath(parent), relative(parent, target));
  if (!isWithin(root, actual)) throw Object.assign(new Error("只能操作当前工作区内的文件"), { status: 403 });
  // 真实路径也要核对，避免目录别名把普通文件和其他成员的对话相互连通。
  if (agentRoot && (privateRoot ? !isWithin(privateRoot, actual) : isWithin(agentRoot, actual))) {
    throw Object.assign(new Error("只能访问自己的对话"), { status: 403 });
  }
  return { directory: root, path: actual };
}

// 同一文件的多租户条件写由项目事务串行校验版本或独占创建。每笔都保留自己的占位，
// 直到全部结束前，改名、删除、无条件覆盖和父子路径操作仍要互斥。
const busyFiles = new Set<{ path: string; conditional: boolean }>();
export function lockWorkspaceFiles(paths: string[], conditional = false) {
  const locks = paths.map(path => ({ path: process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path), conditional }));
  for (const { path } of locks) {
    for (const busy of busyFiles) {
      if (conditional && busy.conditional && path === busy.path) continue;
      if (isWithin(path, busy.path) || isWithin(busy.path, path)) {
        throw Object.assign(new Error("文件正在使用，请等待操作完成"), { status: 409, code: "EBUSY" });
      }
    }
  }
  locks.forEach(lock => busyFiles.add(lock));
  return () => locks.forEach(lock => busyFiles.delete(lock));
}

export function protectWorkspaceRoot(directory: string, path: string) {
  if (directory === path || (isEnabled() && path === agentDirectory(directory))) throw Object.assign(new Error("不能修改工作区根目录"), { status: 400 });
}
