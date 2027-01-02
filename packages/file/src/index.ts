import * as native from "node:fs";
import * as promises from "node:fs/promises";
import stubborn from "stubborn-fs";
import { addAbortSignal } from "node:stream";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { acquireFileAccess, withFileAccess, withSyncFileAccess } from "./access.ts";
import { assertLocal, isStoragePath, openStorageResponse, remote, remoteCopyFile, remoteCp, remoteRename } from "./storage.ts";

export { withFileAccess } from "./access.ts";
export { isAtomicTemporary } from "./atomicTemporary.ts";
export { isStoragePath, mountStorage, openStorageResponse, storageEtag, storageSize } from "./storage.ts";
export type { StorageBackend, StorageDriver, StorageObject } from "./storage.ts";
export { constants } from "node:fs";
export type { Dirent, Stats, PathLike, Dir, ReadStream, WriteStream } from "node:fs";
export type { FileHandle } from "node:fs/promises";

const retryOptions = { timeout: 5000, interval: 100 };
// ACT: 鸿蒙 Bun 关闭 JIT，不使用 FFI，沿用硬链接提交，不支持时返回系统错误。
const useExclusiveRename = (process.platform === "win32" && Boolean(process.versions.bun)) || process.platform === "android";

// 同步接口只能用在本机磁盘上：路径落在文件存储里时明确报错。
function localOnly<T extends (...args: any[]) => any>(syscall: string, action: T, paths = 1): T {
  return ((...args: any[]) => { assertLocal(syscall, ...args.slice(0, paths)); return action(...args); }) as unknown as T;
}

// 每个接口先看路径是否落在已挂载的文件存储里：在，就交给存储后端；不在，原样走本机磁盘。
// 元数据查询不持有长期句柄；保留标准 API 的重载和错误语义。
export const access = ((path: native.PathLike, mode?: number) => remote(path)?.access() ?? promises.access(path, mode)) as typeof promises.access;
export const stat = ((path: native.PathLike, options?: any) => remote(path)?.stat() ?? promises.stat(path, options)) as typeof promises.stat;
export async function probeStorage(path: native.PathLike) {
  const storage = remote(path);
  if (storage) return storage.probe();
  if (!(await stat(path)).isDirectory()) return false;
  await access(path, native.constants.R_OK | native.constants.X_OK);
  return true;
}
// 文件存储里没有符号链接，lstat 与 stat 等价。
export const lstat = ((path: native.PathLike, options?: any) => remote(path)?.stat() ?? promises.lstat(path, options)) as typeof promises.lstat;
export const realpath = ((path: native.PathLike, options?: any) => remote(path)?.realpath() ?? promises.realpath(path, options)) as typeof promises.realpath;
export const chmod = ((path: native.PathLike, mode: native.Mode) => remote(path) ? Promise.resolve() : promises.chmod(path, mode)) as typeof promises.chmod;
export const mkdtemp = promises.mkdtemp;
export const existsSync = localOnly("exists", native.existsSync);
export const statSync = localOnly("stat", native.statSync);
export const lstatSync = localOnly("lstat", native.lstatSync);
export const realpathSync = localOnly("realpath", native.realpathSync);
export const accessSync = localOnly("access", native.accessSync);
export const chmodSync = localOnly("chmod", native.chmodSync);
export const mkdtempSync = native.mkdtempSync;

export const readFile: typeof promises.readFile = ((path: native.PathLike | promises.FileHandle, options: any) =>
  typeof path === "object" && "fd" in path ? promises.readFile(path, options)
    : withFileAccess([path as native.PathLike], openKind(options?.flag ?? "r"), () => (remote(path)?.readFile(options) as Promise<any> | undefined) ?? promises.readFile(path, options), options?.signal)) as typeof promises.readFile;
export const readdir = ((path: native.PathLike, options: any) =>
  withFileAccess([path], "read", () => remote(path)?.readdir(options) ?? promises.readdir(path, options), options?.signal)) as typeof promises.readdir
  & ((path: native.PathLike, options: { signal?: AbortSignal }) => Promise<string[]>);
export const writeFile: typeof promises.writeFile = ((path: native.PathLike | promises.FileHandle, data: any, options: any) =>
  typeof path === "object" && "fd" in path ? promises.writeFile(path, data, options)
    : withFileAccess([path as native.PathLike], "write", () => remote(path)?.writeFile(data, options) ?? promises.writeFile(path, data, options), options?.signal)) as typeof promises.writeFile;
export const appendFile: typeof promises.appendFile = ((path: native.PathLike | promises.FileHandle, data: any, options: any) =>
  typeof path === "object" && "fd" in path ? promises.appendFile(path, data, options)
    : withFileAccess([path as native.PathLike], "write", () => remote(path)?.appendFile(data) ?? promises.appendFile(path, data, options), options?.signal)) as typeof promises.appendFile;
export const rename: typeof promises.rename = (source, target) =>
  withFileAccess([source, target], "write", () => remoteRename(source, target) ?? stubborn.retry.rename(retryOptions)(source, target));
export const unlink: typeof promises.unlink = path => withFileAccess([path], "write", () => remote(path)?.unlink() ?? promises.unlink(path));
export const link: typeof promises.link = (source, target) => withFileAccess([source, target], "write", () => { assertLocal("link", source, target); return promises.link(source, target); });
export const symlink: typeof promises.symlink = (source, target, type) => withFileAccess([target], "write", () => { assertLocal("symlink", target); return promises.symlink(source, target, type); });
export const copyFile: typeof promises.copyFile = (source, target, mode) =>
  withFileAccess([source, target], "write", () => remoteCopyFile(source, target, mode) ?? promises.copyFile(source, target, mode));
export const cp: typeof promises.cp = (source, target, options) =>
  withFileAccess([source, target], "write", () => remoteCp(source, target, options as Parameters<typeof remoteCp>[2]) ?? promises.cp(source, target, options));
export const mkdir: typeof promises.mkdir = ((path: native.PathLike, options: any) =>
  withFileAccess([path], "write", () => remote(path)?.mkdir(options) ?? promises.mkdir(path, options))) as typeof promises.mkdir;
export const rm: typeof promises.rm = (path, options) => withFileAccess([path], "write", () =>
  remote(path)?.rm(options) ?? promises.rm(path, { maxRetries: 5, retryDelay: 100, ...options }));
export const rmdir: typeof promises.rmdir = path => withFileAccess([path], "write", () => remote(path)?.rmdir() ?? promises.rmdir(path));

/** 仅供同一路径刚通过 stat 或 lstat（已排除符号链接）时使用。存储里没有符号链接，无需重复检查存在性。 */
export function realpathAfterStat(path: string) {
  return isStoragePath(path) ? Promise.resolve(resolve(path)) : promises.realpath(path);
}

/** 递归合计普通文件的字节数，按文件名筛选。目录不存在或扫描期间消失的条目不计入。 */
export async function directorySize(path: string, include?: (name: string) => boolean) {
  function missing(error: NodeJS.ErrnoException) {
    if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
  }
  let size = 0;
  const pending = [path];
  while (pending.length) {
    const current = pending.pop()!;
    const stored = remote(current);
    if (stored) {
      size += await withFileAccess([current], "read", () => stored.directorySize(include)).catch(missing) ?? 0;
      continue;
    }
    const entries = await readdir(current, { withFileTypes: true }).catch(missing);
    for (const entry of entries ?? []) {
      const child = join(current, entry.name);
      if (entry.isDirectory()) pending.push(child);
      else if (entry.isFile() && (!include || include(entry.name))) {
        const info = await lstat(child).catch(missing);
        if (info?.isFile()) size += info.size;
      }
    }
  }
  return size;
}

function openKind(flags: string | number): "read" | "write" {
  return typeof flags === "string" ? /[wa+]/.test(flags) ? "write" : "read"
    : flags & (native.constants.O_WRONLY | native.constants.O_RDWR | native.constants.O_CREAT | native.constants.O_TRUNC | native.constants.O_APPEND) ? "write" : "read";
}

export const open: typeof promises.open = async (path, flags, mode) => {
  // 文件存储里的文件只支持只读打开，每次读取都是独立请求，不占用队列。
  const stored = remote(path);
  if (stored) return stored.open(flags);
  const release = await acquireFileAccess([path], openKind(flags ?? "r"));
  try {
    const handle = await promises.open(path, flags, mode);
    const close = handle.close.bind(handle);
    handle.close = async () => {
      try { await close(); release(); }
      catch (error) { if (handle.fd < 0) release(); throw error; }
    };
    return handle;
  } catch (error) { release(); throw error; }
};

export const opendir: typeof promises.opendir = async (path, options) => {
  assertLocal("opendir", path);
  const release = await acquireFileAccess([path], "read");
  try {
    const directory = await promises.opendir(path, options);
    const close = directory.close.bind(directory);
    directory.close = ((callback?: (error: NodeJS.ErrnoException | null) => void) => {
      if (callback) return close(error => { if (!error || error.code === "ERR_DIR_CLOSED") release(); callback(error); });
      return Promise.resolve().then(close).then(release, error => { if (error.code === "ERR_DIR_CLOSED") release(); throw error; });
    }) as typeof directory.close;
    const closeSync = directory.closeSync.bind(directory);
    directory.closeSync = () => { closeSync(); release(); };
    const dispose = directory[Symbol.asyncDispose]?.bind(directory);
    if (dispose) directory[Symbol.asyncDispose] = async () => { await dispose(); release(); };
    const iterate = directory[Symbol.asyncIterator].bind(directory);
    directory[Symbol.asyncIterator] = async function* () { try { yield* iterate(); return undefined; } finally { release(); } };
    return directory;
  } catch (error) { release(); throw error; }
};

type PathStreamOptions<T> = Omit<T, "fd" | "fs"> & { fd?: never; fs?: never };

function createPathStream<T extends native.ReadStream | native.WriteStream>(
  path: native.PathLike,
  options: BufferEncoding | PathStreamOptions<native.ReadStreamOptions & native.WriteStreamOptions> | undefined,
  defaultFlags: string,
  create: (path: native.PathLike, options: native.ReadStreamOptions & native.WriteStreamOptions) => T,
) {
  const settings = typeof options === "string" ? { encoding: options } : options;
  if (settings?.fd != null || settings?.fs != null) throw new TypeError("文件流不接受外部 fd/fs；请使用 open 返回的句柄创建流");
  let release: (() => void) | undefined;
  const controller = new AbortController();
  const signal = settings?.signal ? AbortSignal.any([settings.signal, controller.signal]) : controller.signal;
  const stream = create(path, {
    ...settings,
    fs: {
      ...native,
      close: (fd: number, callback: (error: NodeJS.ErrnoException | null) => void) => {
        native.close(fd, error => {
          if (!error || error.code === "EBADF") { release?.(); release = undefined; }
          callback(error);
        });
      },
    },
  });
  const construct = stream._construct!.bind(stream);
  // 等待放在打开文件之前；排队期间 destroy 不能迟到地打开并截断目标。
  stream._construct = callback => {
    acquireFileAccess([path], openKind(settings?.flags ?? defaultFlags), signal).then(dispose => {
      release = dispose;
      if (stream.destroyed) { release(); release = undefined; callback(); return; }
      try {
        construct(error => {
          if (error) { release?.(); release = undefined; }
          callback(error);
        });
      } catch (error) { release?.(); release = undefined; callback(error as Error); }
    }, error => callback(stream.destroyed ? undefined : error));
  };
  const destroy = stream.destroy.bind(stream);
  stream.destroy = ((error?: Error) => {
    destroy(error);
    controller.abort();
    return stream;
  }) as T["destroy"];
  return stream;
}

export function createReadStream(path: native.PathLike, options?: BufferEncoding | PathStreamOptions<native.ReadStreamOptions>) {
  const stored = remote(path);
  if (stored) return stored.createReadStream(options as Parameters<typeof stored.createReadStream>[0]);
  return createPathStream(path, options, "r", native.createReadStream);
}

/** 只读文件开头。HTTP 存储忽略范围时立即取消，避免退回整份下载。 */
export async function readFilePrefix(path: string, length: number, signal?: AbortSignal) {
  return (await readFilePrefixWithSize(path, length, signal))?.bytes;
}

/** 总长度取自同一次范围响应，不能拿另一次查询的长度代替。 */
export async function readFilePrefixWithSize(path: string, length: number, signal?: AbortSignal): Promise<{ bytes: Uint8Array<ArrayBuffer>; totalSize?: number; modified?: string; etag?: string } | undefined> {
  if (!Number.isSafeInteger(length) || length <= 0) throw new RangeError("Invalid prefix length");
  signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(15000);
  const readSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const response = await openStorageResponse(path, { start: 0, end: length }, readSignal);
  if (!response) {
    const stream = addAbortSignal(readSignal, createReadStream(path, { start: 0, end: length - 1 }));
    const bytes = await readBounded(stream, length);
    if (bytes && bytes.length < length && bytes.length !== (await stat(path)).size) return;
    return bytes && { bytes, totalSize: bytes.length < length ? bytes.length : undefined };
  }
  const range = /^bytes 0-(\d+)\/(\d+|\*)$/i.exec(response.headers.get("content-range") ?? "");
  const totalSize = range && range[2] !== "*" ? Number(range[2]) : undefined;
  const expected = Math.min(length, totalSize ?? length);
  const declared = response.headers.get("content-length");
  if (response.status !== 206 || !response.body || !range || expected < 1 || Number(range[1]) + 1 !== expected
    || (declared !== null && Number(declared) !== expected)) {
    await response.body?.cancel();
    return;
  }
  const bytes = await readBounded(response.body, expected);
  if (bytes?.length === expected) return {
    bytes, totalSize,
    modified: response.headers.get("last-modified") ?? undefined,
    etag: response.headers.get("etag") ?? undefined,
  };
}

// 分块传输可以省略长度，按请求范围限制内存，超过上限立即停止读取。
async function readBounded(stream: AsyncIterable<Uint8Array>, limit: number) {
  const bytes = new Uint8Array(limit);
  let offset = 0;
  for await (const part of stream) {
    if (part.length > limit - offset) return;
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes.subarray(0, offset);
}

export function createWriteStream(path: native.PathLike, options?: BufferEncoding | PathStreamOptions<native.WriteStreamOptions>) {
  // ACT: 文件存储暂不支持流式写入，需要时用后端的分片上传实现。
  assertLocal("open", path);
  return createPathStream(path, options, "w", native.createWriteStream);
}

/**
 * 交给外部程序（ffprobe 等）或只认本机磁盘的第三方库读取的文件或目录：本机路径原样返回；文件存储里的复制到系统临时目录
 * （保留名称与扩展名，目录整棵复制），用完调用 release 删掉这份临时副本。
 */
export async function localCopy(path: string): Promise<{ path: string; release(): Promise<void> }> {
  if (!isStoragePath(path)) return { path, release: async () => {} };
  const directory = await promises.mkdtemp(join(tmpdir(), "toonflowStorage"));
  const release = () => promises.rm(directory, { recursive: true, force: true });
  const target = join(directory, basename(path));
  async function copyTree(source: string, destination: string) {
    if (!(await stat(source)).isDirectory()) return copyFile(source, destination);
    await promises.mkdir(destination);
    for (const entry of await readdir(source)) await copyTree(join(source, entry), join(destination, entry));
  }
  try { await copyTree(path, target); }
  catch (error) { await release(); throw error; }
  return { path: target, release };
}

export async function writeAtomic(path: string, content: string | Uint8Array, options: { exclusive?: boolean; mode?: number } = {}) {
  return withFileAccess([path], "write", async () => {
    // 存储后端的一次上传本身就是完整替换，不需要临时文件。
    const stored = remote(path);
    if (stored) return stored.writeAtomic(content, options.exclusive);
    const temporary = join(dirname(path), `.write-${crypto.randomUUID()}.tmp`);
    let failed = false;
    let created = false;
    try {
      const handle = await promises.open(temporary, "wx", options.mode ?? 0o600);
      created = true;
      try { await handle.writeFile(content); }
      catch (error) { failed = true; throw error; }
      finally {
        await handle.close().catch(error => {
          if (!failed) throw error;
          console.warn(`临时文件关闭失败：${temporary}`, error);
        });
      }
      if (options.exclusive) {
        if (useExclusiveRename) require("./renameExclusive.ts").renameExclusive(temporary, path);
        else await promises.link(temporary, path);
      }
      else await stubborn.retry.rename(retryOptions)(temporary, path);
    } finally {
      if (created) await promises.unlink(temporary).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return;
        // 清理失败不能覆盖原错误，也不能将已提交的保存报告为失败。
        console.warn(`临时文件清理失败：${temporary}`, error);
      });
    }
  });
}

export function writeAtomicSync(path: string, content: string | Uint8Array, options: { exclusive?: boolean; mode?: number } = {}) {
  assertLocal("open", path);
  return withSyncFileAccess([path], "write", () => {
    const temporary = join(dirname(path), `.write-${crypto.randomUUID()}.tmp`);
    let failed = false;
    let created = false;
    try {
      const fd = native.openSync(temporary, "wx", options.mode ?? 0o600);
      created = true;
      try { native.writeFileSync(fd, content); }
      catch (error) { failed = true; throw error; }
      finally {
        try { native.closeSync(fd); }
        catch (error) {
          if (!failed) throw error;
          console.warn(`临时文件关闭失败：${temporary}`, error);
        }
      }
      if (options.exclusive) {
        if (useExclusiveRename) require("./renameExclusive.ts").renameExclusive(temporary, path);
        else native.linkSync(temporary, path);
      }
      else stubborn.retry.renameSync(retryOptions)(temporary, path);
    } finally {
      try { if (created) native.unlinkSync(temporary); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          console.warn(`临时文件清理失败：${temporary}`, error);
        }
      }
    }
  });
}

export const readFileSync: typeof native.readFileSync = localOnly("open", ((path: native.PathOrFileDescriptor, options: any) =>
  typeof path === "number" ? native.readFileSync(path, options) : withSyncFileAccess([path], openKind(options?.flag ?? "r"), () => native.readFileSync(path, options))) as typeof native.readFileSync);
export const readdirSync: typeof native.readdirSync = localOnly("scandir", ((path: native.PathLike, options: any) =>
  withSyncFileAccess([path], "read", () => native.readdirSync(path, options))) as typeof native.readdirSync);
export const writeFileSync: typeof native.writeFileSync = localOnly("open", (path, data, options) =>
  typeof path === "number" ? native.writeFileSync(path, data, options) : withSyncFileAccess([path], "write", () => native.writeFileSync(path, data, options)));
export const renameSync: typeof native.renameSync = localOnly("rename", (source, target) =>
  withSyncFileAccess([source, target], "write", () => stubborn.retry.renameSync(retryOptions)(source, target)), 2);
export const copyFileSync: typeof native.copyFileSync = localOnly("copyfile", (source, target, mode) =>
  withSyncFileAccess([source, target], "write", () => native.copyFileSync(source, target, mode)), 2);
export const cpSync: typeof native.cpSync = localOnly("cp", (source, target, options) =>
  withSyncFileAccess([source, target], "write", () => native.cpSync(source, target, options)), 2);
export const mkdirSync: typeof native.mkdirSync = localOnly("mkdir", ((path: native.PathLike, options: any) =>
  withSyncFileAccess([path], "write", () => native.mkdirSync(path, options))) as typeof native.mkdirSync);
export const rmSync: typeof native.rmSync = localOnly("rm", (path, options) =>
  withSyncFileAccess([path], "write", () => native.rmSync(path, { maxRetries: 5, retryDelay: 100, ...options })));
