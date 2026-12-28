/// <reference lib="dom.asynciterable" />
import { Buffer } from "buffer/";
import { getDirectoryRoot, workspaceRoot } from "./directory";

export { bindDirectory, browserRoot, selectDirectory } from "./directory";
export { isAtomicTemporary } from "@toonflow/file/atomicTemporary";
export const constants = { F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1, COPYFILE_EXCL: 1, O_RDONLY: 0 };

type Root = { directory: FileSystemDirectoryHandle; root: string; parts: string[] };
type Entry = FileSystemDirectoryHandle | FileSystemFileHandle;
type ReadOptions = string | { encoding?: string | null; signal?: AbortSignal };
type WriteOptions = string | { encoding?: string; flag?: string; signal?: AbortSignal; mode?: number };
type Content = string | Uint8Array | ArrayBuffer | Blob;

function fail(code: string, path: string, cause?: unknown): never {
  throw Object.assign(new Error(`${code}: ${path}`, { cause }), { code, path });
}

const errorCodes: Record<string, string> = {
  NotFoundError: "ENOENT", NotAllowedError: "EACCES", SecurityError: "EACCES", TypeMismatchError: "ENOTDIR",
  NotReadableError: "EIO", NoModificationAllowedError: "EBUSY", InvalidModificationError: "ENOTEMPTY",
  QuotaExceededError: "ENOSPC", NotSupportedError: "ENOTSUP",
};

async function accessPath<T>(path: string, action: (root: Root) => Promise<T>) {
  try {
    return await action(await getDirectoryRoot(path));
  } catch (cause) {
    if (cause instanceof DOMException && errorCodes[cause.name]) fail(errorCodes[cause.name]!, path, cause);
    throw cause;
  }
}

// 同源页面和 Worker 使用同一组锁。多路径按固定顺序获取，避免互相等待。
export async function withFileAccess<T>(paths: string[], kind: "read" | "write", action: () => T | Promise<T>, signal?: AbortSignal) {
  if (!globalThis.navigator?.locks) fail("ENOTSUP", "浏览器不支持文件锁");
  const keys = [...new Set(paths.map(path => path.replace(/\/$/, "").toLowerCase()))].sort();
  const options: LockOptions = { mode: kind === "write" ? "exclusive" : "shared", signal };
  async function acquire(index: number): Promise<T> {
    signal?.throwIfAborted();
    if (index === keys.length) return action();
    return navigator.locks.request("toonflow.file:" + keys[index], options, () => acquire(index + 1));
  }
  return acquire(0);
}

async function traverse({ directory, parts }: Root, create = false) {
  for (const part of parts) directory = await directory.getDirectoryHandle(part, { create });
  return directory;
}

async function parent(root: Root) {
  const name = root.parts.at(-1);
  if (!name) fail("EACCES", root.root);
  return { directory: await traverse({ ...root, parts: root.parts.slice(0, -1) }), name };
}

async function lookup(directory: FileSystemDirectoryHandle, name: string): Promise<Entry> {
  try { return await directory.getFileHandle(name); }
  catch (cause) {
    if (!(cause instanceof DOMException && cause.name === "TypeMismatchError")) throw cause;
    return directory.getDirectoryHandle(name);
  }
}

async function entry(root: Root) {
  if (!root.parts.length) return root.directory;
  const { directory, name } = await parent(root);
  return lookup(directory, name);
}

async function requireMissing(directory: FileSystemDirectoryHandle, name: string, path: string) {
  try { await lookup(directory, name); }
  catch (cause) {
    if (cause instanceof DOMException && cause.name === "NotFoundError") return;
    throw cause;
  }
  fail("EEXIST", path);
}

function dirent(name: string, kind: FileSystemHandleKind) {
  return { name, isFile: () => kind === "file", isDirectory: () => kind === "directory", isSymbolicLink: () => false };
}

function metadata(name: string, file?: File) {
  const mtimeMs = file?.lastModified ?? 0;
  return { ...dirent(name, file ? "file" : "directory"), size: file?.size ?? 0, mtimeMs, mtime: new Date(mtimeMs) };
}

export function stat(path: string) {
  return accessPath(path, async root => {
    const handle = await entry(root);
    return metadata(handle.name, handle.kind === "file" ? await handle.getFile() : undefined);
  });
}

export const lstat = stat;
export async function access(path: string) { await stat(path); }
export function probeStorage(path: string) {
  return accessPath(path, async root => {
    const handle = await entry(root);
    if (handle.kind !== "directory") return false;
    // 目录移走后保存在浏览器里的句柄仍有名称和类型。只读第一项，空目录也算可用。
    await handle.keys().next();
    return true;
  });
}
export function isStoragePath() { return false; }
export async function realpath(path: string) {
  // 服务端用这个虚拟父目录校验工作区归属。它本身没有磁盘句柄，不能用于枚举或读写。
  if (path === workspaceRoot) return path;
  await access(path);
  return path.replace(/\/$/, "");
}
export const realpathAfterStat = realpath;

export function readdir(path: string, options: { withFileTypes?: boolean; signal?: AbortSignal } = {}) {
  return withFileAccess([path], "read", () => accessPath(path, async root => {
    const directory = await traverse(root);
    const entries = [];
    for await (const [name, child] of directory.entries()) {
      options.signal?.throwIfAborted();
      entries.push(options.withFileTypes ? dirent(name, child.kind) : name);
    }
    return entries;
  }), options.signal);
}

export async function directorySize(path: string, include?: (name: string) => boolean): Promise<number> {
  try {
    return await accessPath(path, async root => {
      let size = 0;
      for await (const [name, child] of (await traverse(root)).entries()) {
        if (child.kind === "directory") size += await directorySize(path + "/" + name, include);
        else if (!include || include(name)) size += (await child.getFile()).size;
      }
      return size;
    });
  } catch (cause) {
    if (cause instanceof Error && "code" in cause && (cause.code === "ENOENT" || cause.code === "ENOTDIR")) return 0;
    throw cause;
  }
}

/** 已持有读锁时取得浏览器的文件快照，供范围读取和 Express 发送文件使用。 */
export function getBrowserFile(path: string) {
  return accessPath(path, async root => {
    const handle = await entry(root);
    if (handle.kind !== "file") fail("EISDIR", path);
    return handle.getFile();
  });
}

async function readContent(blob: Blob, options: ReadOptions = {}) {
  const { encoding, signal } = typeof options === "string" ? { encoding: options } : options;
  signal?.throwIfAborted();
  const bytes = Buffer.from(await blob.arrayBuffer());
  signal?.throwIfAborted();
  return encoding ? bytes.toString(encoding) : bytes;
}

export function readFile(path: string, options?: ReadOptions) {
  return withFileAccess([path], "read", async () => readContent(await getBrowserFile(path), options),
    typeof options === "object" ? options.signal : undefined);
}

export async function open(path: string, flags: string | number = "r") {
  if (flags !== "r" && flags !== constants.O_RDONLY) fail("ENOTSUP", path);
  const file = await withFileAccess([path], "read", () => getBrowserFile(path));
  let cursor = 0;
  let closed = false;
  function checkOpen() { if (closed) fail("EBADF", path); }
  return {
    async stat() { checkOpen(); return metadata(file.name, file); },
    async read(buffer: Uint8Array, offset = 0, length = buffer.byteLength - offset, position: number | null = null) {
      checkOpen();
      const start = position ?? cursor;
      if (![offset, length, start].every(Number.isSafeInteger) || offset < 0 || length < 0 || start < 0 || offset + length > buffer.byteLength) fail("EINVAL", path);
      const bytes = new Uint8Array(await file.slice(start, start + length).arrayBuffer());
      buffer.set(bytes, offset);
      if (position === null) cursor += bytes.byteLength;
      return { buffer, bytesRead: bytes.byteLength };
    },
    async readFile(options?: ReadOptions) {
      checkOpen();
      const result = await readContent(file.slice(cursor), options);
      cursor = file.size;
      return result;
    },
    createReadStream({ start = cursor, end = file.size - 1 } = {}) {
      checkOpen();
      return file.slice(start, end + 1).stream();
    },
    async close() { closed = true; },
  };
}

// 仅在持有目标写锁时调用。浏览器将写入暂存到 close，异常时不提交覆盖。
function save(path: string, content: Content, options: WriteOptions = {}, defaultFlag = "w") {
  const { flag = defaultFlag, encoding, signal } = typeof options === "string" ? { encoding: options } : options;
  if (!["w", "wx", "a", "ax"].includes(flag)) fail("ENOTSUP", path);
  const exclusive = flag.endsWith("x");
  const append = flag.startsWith("a");
  const data = typeof content === "string" && encoding ? Buffer.from(content, encoding) : content;
  if (typeof data !== "string" && !(data instanceof Uint8Array || data instanceof ArrayBuffer || data instanceof Blob)) fail("EINVAL", path);
  return accessPath(path, async root => {
    const { directory, name } = await parent(root);
    // ACT: 目录 API 没有 O_EXCL。同源写入由 Web Locks 串行化，不能排除外部进程同时新建文件。
    if (exclusive) await requireMissing(directory, name, path);
    signal?.throwIfAborted();
    const handle = await directory.getFileHandle(name, { create: true }).catch(cause => {
      if (cause?.name === "TypeMismatchError") fail(exclusive ? "EEXIST" : "EISDIR", path, cause);
      throw cause;
    });
    let writer: FileSystemWritableFileStream | undefined;
    try {
      const settings = { keepExistingData: append, mode: "exclusive" as const };
      writer = await handle.createWritable(settings);
      if (exclusive && (await handle.getFile()).size) fail("EEXIST", path);
      if (append) await writer.seek((await handle.getFile()).size);
      signal?.throwIfAborted();
      if (data instanceof Uint8Array) {
        await writer.write(data.buffer instanceof ArrayBuffer ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data));
      } else await writer.write(data);
      signal?.throwIfAborted();
      await writer.close();
    } catch (cause) {
      await writer?.abort().catch(() => {});
      // 句柄创建与内容提交是两步。失败时不能删除可能已由别的程序写入的目标。
      if (exclusive && cause instanceof DOMException && cause.name !== "AbortError") {
        const code = errorCodes[cause.name] ?? "EIO";
        throw Object.assign(new Error("新建文件失败，目录中可能留有空文件，请检查后再试。", { cause }), { code, path });
      }
      throw cause;
    }
  });
}

export function writeFile(path: string, data: Content, options?: WriteOptions) {
  return withFileAccess([path], "write", () => save(path, data, options), typeof options === "object" ? options.signal : undefined);
}

export function appendFile(path: string, data: Content, options?: WriteOptions) {
  return withFileAccess([path], "write", () => save(path, data, options, "a"), typeof options === "object" ? options.signal : undefined);
}

export function writeAtomic(path: string, data: Content, options: { exclusive?: boolean; mode?: number } = {}) {
  return writeFile(path, data, { flag: options.exclusive ? "wx" : "w" });
}

export function mkdir(path: string, options: { recursive?: boolean; mode?: number } = {}) {
  return withFileAccess([path], "write", () => accessPath(path, async root => {
    if (options.recursive) {
      await traverse(root, true);
      return;
    }
    if (!root.parts.length) fail("EEXIST", path);
    const { directory, name } = await parent(root);
    await requireMissing(directory, name, path);
    await directory.getDirectoryHandle(name, { create: true });
  }));
}

export function copyFile(source: string, target: string, mode = 0) {
  return withFileAccess([source, target], "write", async () => {
    const file = await getBrowserFile(source);
    await save(target, file, { flag: mode & constants.COPYFILE_EXCL ? "wx" : "w" });
  });
}

type CopyOptions = {
  recursive?: boolean; force?: boolean; errorOnExist?: boolean;
  filter?: (source: string, target: string) => boolean | Promise<boolean>;
};

export async function cp(source: string, target: string, options: CopyOptions = {}): Promise<void> {
  if (options.filter && !await options.filter(source, target)) return;
  const handle = await accessPath(source, entry);
  const exclusive = options.force === false;
  try {
    if (handle.kind === "file") return await copyFile(source, target, exclusive ? constants.COPYFILE_EXCL : 0);
    if (!options.recursive) fail("EISDIR", source);
    await accessPath(target, async root => {
      const { directory } = await parent(root);
      if (source === target || await handle.resolve(directory) !== null) fail("EINVAL", target);
    });
    await mkdir(target, { recursive: !exclusive });
  } catch (cause) {
    if (exclusive && !options.errorOnExist && cause instanceof Error && "code" in cause && cause.code === "EEXIST") return;
    throw cause;
  }
  for await (const name of handle.keys()) await cp(source + "/" + name, target + "/" + name, options);
}

export function rename(source: string, target: string) {
  return withFileAccess([source, target], "write", () => accessPath(source, async root => {
    const from = await parent(root);
    const handle = await lookup(from.directory, from.name);
    if (source === target) return;
    await accessPath(target, async destination => {
      if (root.root !== destination.root) fail("EXDEV", target);
      const { directory, name } = await parent(destination);
      await requireMissing(directory, name, target);
      if ("move" in handle && typeof handle.move === "function") {
        try { return await handle.move(directory, name); }
        catch (cause) {
          if (!(cause instanceof DOMException && cause.name === "NotSupportedError")) throw cause;
        }
      }
      // 授权目录可能不支持原生移动。独占写入成功后，确认原文件未变化再移除。
      if (handle.kind !== "file") fail("ENOTSUP", source);
      const file = await handle.getFile();
      await save(target, file, { flag: "wx" });
      const original = await from.directory.getFileHandle(from.name);
      if (!await handle.isSameEntry(original)) fail("ESTALE", source);
      const current = await original.getFile();
      if (current.size !== file.size || current.lastModified !== file.lastModified) fail("ESTALE", source);
      await from.directory.removeEntry(from.name);
    });
  }));
}

function remove(path: string, kind?: FileSystemHandleKind, recursive = false) {
  return withFileAccess([path], "write", () => accessPath(path, async root => {
    const { directory, name } = await parent(root);
    const handle = await lookup(directory, name);
    if (kind === "directory" && handle.kind !== kind) fail("ENOTDIR", path);
    if (handle.kind === "directory" && (kind === "file" || !kind && !recursive)) fail("EISDIR", path);
    await directory.removeEntry(name, { recursive });
  }));
}

export function unlink(path: string) { return remove(path, "file"); }
export function rmdir(path: string) { return remove(path, "directory"); }
export async function rm(path: string, options: { force?: boolean; recursive?: boolean } = {}) {
  try { await remove(path, undefined, options.recursive); }
  catch (cause) {
    if (!options.force || !(cause instanceof Error && "code" in cause && cause.code === "ENOENT")) throw cause;
  }
}

// 本地授权目录只提供异步操作。保留原模块的导出名，让依赖同步磁盘或系统进程的调用明确失败。
function unsupported(path: string): never { fail("ENOTSUP", path); }
async function unsupportedAsync(path: string): Promise<never> { fail("ENOTSUP", path); }
export {
  unsupported as accessSync, unsupported as existsSync, unsupported as statSync, unsupported as lstatSync,
  unsupported as realpathSync, unsupported as chmodSync, unsupported as mkdtempSync, unsupported as readFileSync,
  unsupported as readdirSync, unsupported as writeFileSync, unsupported as renameSync, unsupported as copyFileSync,
  unsupported as cpSync, unsupported as mkdirSync, unsupported as rmSync, unsupported as writeAtomicSync,
  unsupported as mountStorage, unsupported as createReadStream, unsupported as createWriteStream,
  unsupportedAsync as chmod, unsupportedAsync as link, unsupportedAsync as symlink, unsupportedAsync as mkdtemp,
  unsupportedAsync as opendir, unsupportedAsync as localCopy,
};
