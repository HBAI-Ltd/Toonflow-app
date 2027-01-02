import * as native from "node:fs";
import * as promises from "node:fs/promises";
import { Readable } from "node:stream";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

// 取消挂载文件读取时，同时中止等待响应头的请求和已经开始传输的响应体。
export function storageStream(open: (signal: AbortSignal) => Promise<Response>, slice: (response: Response) => Promise<Uint8Array<ArrayBuffer> | undefined>) {
  const cancellation = new AbortController();
  const { signal } = cancellation;
  let reader: Pick<ReadableStreamDefaultReader<Uint8Array>, "read" | "cancel"> | undefined;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (!reader) {
        const response = await open(signal);
        const bytes = await slice(response);
        const body = bytes ? new Response(bytes).body : response.body;
        if (signal.aborted) {
          await body?.cancel(signal.reason).catch(() => {});
          return;
        }
        if (!body) return controller.close();
        reader = body.getReader();
      }
      const { done, value } = await reader.read();
      if (signal.aborted) return;
      if (done) controller.close();
      else controller.enqueue(value);
    },
    async cancel(reason) {
      cancellation.abort(reason);
      await reader?.cancel(reason).catch(() => {});
    },
  });
}

/** 文件存储后端里的一个对象；键是相对存储根、以 / 分隔的路径。 */
export type StorageObject = { key: string; size: number; sizeUnknown?: boolean; modifiedAt: number; etag?: string };
/**
 * 文件存储后端。本机磁盘不实现它：没有挂载后端时，本包的读写原样走本机。
 * 后端只提供对象级操作，目录、改名等文件语义由本文件在其上实现。
 */
export type StorageBackend = {
  /** 只读检查存储根和指定目录，未使用过的目录可以不存在。 */
  probe?(key: string): Promise<boolean>;
  /** 对象不存在时返回 undefined。 */
  head(key: string): Promise<StorageObject | undefined>;
  /** 读取整个对象或其中一段（end 不含）；对象不存在时抛出 code 为 ENOENT 的错误。 */
  read(key: string, range?: { start: number; end?: number }): Promise<Uint8Array>;
  stream(key: string, range?: { start: number; end?: number }): ReadableStream<Uint8Array>;
  /** 可选。返回同一次 GET 的原始响应，供文件接口验证版本和范围，end 不含。 */
  openResponse?(key: string, range?: { start: number; end?: number }, signal?: AbortSignal): Promise<Response>;
  /** exclusive 为真而对象已存在时抛出 code 为 EEXIST 的错误。 */
  write(key: string, content: Uint8Array, options?: { exclusive?: boolean }): Promise<void>;
  /** 列出以 prefix 开头的对象；delimited 为真时只列一层，更深的层折叠进 prefixes。limit 是够用即止的提示：结果（对象和目录合计）达到这个数就可以不再往下列。 */
  list(prefix: string, delimited: boolean, limit?: number): Promise<{ objects: StorageObject[]; prefixes: string[] }>;
  /** 对象不存在时也算成功。 */
  remove(key: string): Promise<void>;
};

/** 后端用来报告“对象不存在”“对象已存在”的错误：文件语义只认这两种 code，其余错误都算存储本身出了问题。 */
export function objectError(code: "ENOENT" | "EEXIST", key: string) {
  return Object.assign(new Error(`${code}: ${code === "ENOENT" ? "no such object" : "object already exists"}, '${key}'`), { code });
}

/**
 * 文件存储驱动：把某一家云端存储接到 StorageBackend 上。和工具插件一样是一个独立模块：声明自己的配置项、自己校验配置。
 * 换一家云只需要换驱动，上层的读写代码和设置界面都不用改。
 * 这两个类型还抄在生成驱动的提示词里（apps/web/src/components/settings/panels/storage/driverPrompt.ts），改动时一起改。
 */
export type StorageDriver = {
  /** 驱动标识，小驼峰；写进启动配置，也用来拼环境变量名。 */
  name: string;
  displayName: string;
  version?: string;
  description?: string;
  /** 配置表单，写法与工具插件的 configRules 相同（form-create 规则）。密码输入项（props.type 为 "password"）视为密钥：界面不回显，留空表示沿用已保存的。 */
  configRules: Record<string, unknown>[];
  /** 校验并规整配置；不合法时抛出带说明的错误。 */
  validateConfig(config: Record<string, unknown>): Record<string, unknown>;
  createStorage(config: Record<string, unknown>): StorageBackend;
  /** 从非密钥配置返回同一驱动内可比较的存储根（服务或桶/目录），用来防止迁移到自身或子目录。 */
  migrationRoot?(config: Record<string, unknown>): string;
  /** 给界面看的一行摘要，例如“桶 · 服务地址”；不得包含密钥。 */
  describe?(config: Record<string, unknown>): string;
};

type Entry = { directory: boolean; size: number; sizeUnknown?: boolean; modifiedAt: number; etag?: string };
// 存储里没有真正的目录。空目录靠目录里的一个空标记对象存在；列目录时不显示它。
const marker = ".toonflowDirectory";
const statEtags = new WeakMap<native.Stats, string>();
const unknownSizes = new WeakSet<native.Stats>();
let mounted: { root: string; backend: StorageBackend } | undefined;

/** 取出挂载存储 stat 结果里保留的原生 ETag；本机磁盘或未提供原生 ETag 时返回 undefined。 */
export function storageEtag(info: native.Stats) { return statEtags.get(info); }

// 兼容需要数值的 stat 调用方，同时区分空文件和存储未提供长度的文件。
export function objectSize(length: string | null | undefined) {
  const size = Number(length);
  return length && /^\d+$/.test(length.trim()) && Number.isSafeInteger(size) ? { size } : { size: 0, sizeUnknown: true };
}

export function storageSize(info: native.Stats) {
  return unknownSizes.has(info) ? undefined : info.size;
}

/** 挂载文件存储：root 下面的路径从此交给 backend，其余路径仍是本机磁盘。进程内只挂载一次。 */
export function mountStorage(root: string, backend: StorageBackend) {
  if (mounted) throw new Error("文件存储已经挂载，不能重复挂载");
  mounted = { root: resolve(root), backend };
}

function storageKey(path: unknown) {
  if (!mounted || (typeof path !== "string" && !(path instanceof URL) && !Buffer.isBuffer(path))) return undefined;
  const offset = relative(mounted.root, resolve(path instanceof URL ? fileURLToPath(path) : String(path)));
  if (offset === ".." || offset.startsWith(`..${sep}`) || isAbsolute(offset)) return undefined;
  return offset.split(sep).join("/");
}

/** 只有能核对实际读取响应的挂载后端，才向文件接口提供强版本标记。 */
export function openStorageResponse(path: string, range: { start: number; end: number } | undefined, signal: AbortSignal) {
  const key = storageKey(path);
  if (key === undefined) return;
  return mounted!.backend.openResponse?.(key, range, signal);
}

/** 路径是否落在已挂载的文件存储里。 */
export function isStoragePath(path: unknown) { return storageKey(path) !== undefined; }

const messages: Record<string, string> = {
  ENOENT: "no such file or directory", EEXIST: "file already exists", EISDIR: "illegal operation on a directory",
  ENOTDIR: "not a directory", ENOTEMPTY: "directory not empty", EXDEV: "cross-device link not permitted", ENOTSUP: "operation not supported on file storage",
};
function fail(code: string, syscall: string, path: unknown): never {
  throw Object.assign(new Error(`${code}: ${messages[code]}, ${syscall} '${String(path)}'`), { code, syscall, path: String(path) });
}

/** 同步接口和只有本机磁盘才有的操作不能用在文件存储的路径上：明确报错，不悄悄落到本机。 */
export function assertLocal(syscall: string, ...paths: unknown[]) {
  if (!mounted) return;
  for (const path of paths) if (storageKey(path) !== undefined) fail("ENOTSUP", syscall, path);
}

function stats(item: Entry) {
  const time = new Date(item.modifiedAt);
  const result = {
    size: item.size, mode: item.directory ? 0o40700 : 0o100600, dev: 0, ino: 0, nlink: 1, uid: 0, gid: 0, rdev: 0, blksize: 4096, blocks: Math.ceil(item.size / 512),
    atimeMs: item.modifiedAt, mtimeMs: item.modifiedAt, ctimeMs: item.modifiedAt, birthtimeMs: item.modifiedAt, atime: time, mtime: time, ctime: time, birthtime: time,
    isFile: () => !item.directory, isDirectory: () => item.directory, isSymbolicLink: () => false,
    isBlockDevice: () => false, isCharacterDevice: () => false, isFIFO: () => false, isSocket: () => false,
  } as unknown as native.Stats;
  if (item.sizeUnknown) unknownSizes.add(result);
  if (item.etag && mounted?.backend.openResponse) statEtags.set(result, item.etag);
  return result;
}

function bytes(data: unknown, syscall: string, path: unknown) {
  if (typeof data === "string") return Buffer.from(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return fail("ENOTSUP", syscall, path);
}

// 有目录标记，或有以它为前缀的对象，就算目录存在。
async function entry(backend: StorageBackend, key: string): Promise<Entry | undefined> {
  if (key === "") return { directory: true, size: 0, modifiedAt: 0 };
  const object = await backend.head(key);
  if (object) return { directory: false, size: object.size, sizeUnknown: object.sizeUnknown, modifiedAt: object.modifiedAt, etag: object.etag };
  const below = await backend.list(`${key}/`, false, 1);
  return below.objects.length ? { directory: true, size: 0, modifiedAt: below.objects[0]!.modifiedAt } : undefined;
}

async function removeAll(backend: StorageBackend, key: string) {
  const { objects } = await backend.list(`${key}/`, false);
  // ACT: 逐个删除，一次并发 16 个；对象很多的目录会比较慢，需要时改用批量删除接口。
  for (let index = 0; index < objects.length; index += 16) await Promise.all(objects.slice(index, index + 16).map(object => backend.remove(object.key)));
}

// ACT: 复制经本进程读出再写回，文件越大越慢；需要时改用存储服务自己的复制接口。
async function copyObject(backend: StorageBackend, source: string, target: string, exclusive: boolean) {
  await backend.write(target, await backend.read(source), { exclusive });
}

/** 路径在文件存储里时返回一组按文件语义工作的操作，否则返回 undefined，由调用方继续走本机磁盘。 */
export function remote(path: unknown) {
  const key = storageKey(path);
  if (key === undefined) return undefined;
  const { backend } = mounted!;
  const text = String(path);
  const required = async (syscall: string) => await entry(backend, key) ?? fail("ENOENT", syscall, path);
  return {
    async probe() {
      if (backend.probe) return backend.probe(key);
      // 对象存储的根和空前缀是虚拟目录，实际查询后端，但不枚举所有对象。
      if (key) return (await entry(backend, key))?.directory ?? true;
      await backend.list("", true, 1);
      return true;
    },
    async stat() { return stats(await required("stat")); },
    async access() { await required("access"); },
    async realpath() { await required("realpath"); return resolve(text); },
    async readFile(options?: BufferEncoding | { encoding?: BufferEncoding | null } | null) {
      const content = Buffer.from(await backend.read(key).catch((error: NodeJS.ErrnoException) => error.code === "ENOENT" ? fail("ENOENT", "open", path) : Promise.reject(error)));
      const encoding = typeof options === "string" ? options : options?.encoding;
      return encoding ? content.toString(encoding) : content;
    },
    // ACT: 对象存储不需要先有父目录，这里不像本机磁盘那样在父目录缺失时报 ENOENT；工作区接口在解析路径时已经核对过父目录。
    async writeFile(data: unknown, options?: BufferEncoding | { flag?: string | number } | null) {
      const flag = typeof options === "object" && options ? options.flag : undefined;
      if (flag !== undefined && flag !== "w" && flag !== "wx") fail("ENOTSUP", "open", path);
      await backend.write(key, bytes(data, "write", path), { exclusive: flag === "wx" });
    },
    // ACT: 追加是“读出全部、接上、整份写回”，不是原子的，只适合小文件；大日志要另行设计。
    async appendFile(data: unknown) {
      const previous = await backend.read(key).catch((error: NodeJS.ErrnoException) => error.code === "ENOENT" ? new Uint8Array() : Promise.reject(error));
      await backend.write(key, Buffer.concat([previous, bytes(data, "write", path)]));
    },
    async writeAtomic(content: string | Uint8Array, exclusive = false) { await backend.write(key, bytes(content, "write", path), { exclusive }); },
    async directorySize(include?: (name: string) => boolean) {
      // ACT: 直接使用列表里的大小，无需逐个查询。当前整棵目录树的元数据驻留内存，大目录可改为后端逐页累加。
      const { objects } = await backend.list(key ? `${key}/` : "", false);
      let size = 0;
      for (const item of objects) {
        const name = item.key.slice(item.key.lastIndexOf("/") + 1);
        if (!name || name === marker || (include && !include(name))) continue;
        if (!Number.isSafeInteger(item.size) || item.size < 0) throw new Error("文件大小无效");
        size += item.size;
      }
      return size;
    },
    async readdir(options?: { withFileTypes?: boolean; recursive?: boolean } | BufferEncoding | null) {
      const settings = typeof options === "object" && options ? options : {};
      if (settings.recursive) fail("ENOTSUP", "scandir", path);
      // 同名对象优先视为文件。过滤空目录标记之前就能从本次列举判断目录是否存在。
      if (key && await backend.head(key)) fail("ENOTDIR", "scandir", path);
      const prefix = key ? `${key}/` : "";
      const listed = await backend.list(prefix, true);
      if (key && !listed.objects.length && !listed.prefixes.length) fail("ENOENT", "scandir", path);
      const entries = [
        ...listed.prefixes.map(item => ({ name: item.slice(prefix.length).replace(/\/$/, ""), directory: true })),
        ...listed.objects.map(item => ({ name: item.key.slice(prefix.length), directory: false })).filter(item => item.name !== marker),
      ];
      if (!settings.withFileTypes) return entries.map(item => item.name);
      return entries.map(item => ({
        name: item.name, parentPath: resolve(text), path: resolve(text),
        isFile: () => !item.directory, isDirectory: () => item.directory, isSymbolicLink: () => false,
        isBlockDevice: () => false, isCharacterDevice: () => false, isFIFO: () => false, isSocket: () => false,
      })) as unknown as native.Dirent[];
    },
    async mkdir(options?: number | string | { recursive?: boolean } | null) {
      const recursive = typeof options === "object" && options ? !!options.recursive : false;
      if (key === "") { if (recursive) return undefined; fail("EEXIST", "mkdir", path); }
      if (!recursive) {
        if (await entry(backend, key)) fail("EEXIST", "mkdir", path);
        const parent = storageKey(dirname(resolve(text)));
        if (parent === undefined || !(await entry(backend, parent))?.directory) fail("ENOENT", "mkdir", path);
      } else if ((await backend.head(key))) fail("EEXIST", "mkdir", path);
      // 多个实例可能同时通过目录检查，非递归创建由后端独占写入标记，冲突时抛出 EEXIST。
      await backend.write(`${key}/${marker}`, new Uint8Array(), { exclusive: !recursive });
      return undefined;
    },
    async rmdir() {
      if (!(await required("rmdir")).directory) fail("ENOTDIR", "rmdir", path);
      if ((await backend.list(`${key}/`, false, 2)).objects.some(item => item.key !== `${key}/${marker}`)) fail("ENOTEMPTY", "rmdir", path);
      await backend.remove(`${key}/${marker}`);
    },
    async unlink() {
      if ((await required("unlink")).directory) fail("EISDIR", "unlink", path);
      await backend.remove(key);
    },
    async rm(options?: { recursive?: boolean; force?: boolean }) {
      const item = await entry(backend, key);
      if (!item) { if (options?.force) return; fail("ENOENT", "rm", path); }
      if (!item.directory) return backend.remove(key);
      if (!options?.recursive) fail("EISDIR", "rm", path);
      await removeAll(backend, key);
    },
    // 只支持只读打开：读指定位置的一段，或读出全部。
    async open(flags?: string | number) {
      if (flags !== undefined && flags !== "r") fail("ENOTSUP", "open", path);
      const item = await required("open");
      if (item.directory) fail("EISDIR", "open", path);
      return {
        fd: -1,
        async read(buffer: Uint8Array, offset = 0, length = buffer.byteLength - offset, position: number | null = 0) {
          const start = position ?? 0;
          const end = Math.min(start + length, item.size);
          const chunk = end > start ? await backend.read(key, { start, end }) : new Uint8Array();
          buffer.set(chunk, offset);
          return { bytesRead: chunk.byteLength, buffer };
        },
        readFile: (options?: BufferEncoding | { encoding?: BufferEncoding | null } | null) => remote(path)!.readFile(options),
        stat: async () => stats(item),
        // 与本机句柄一样可以从句柄建读取流（autoClose、highWaterMark 等本机选项不适用，忽略）。
        createReadStream: (options?: { start?: number; end?: number; encoding?: BufferEncoding }) =>
          remote(path)!.createReadStream(options && { start: options.start, end: options.end, encoding: options.encoding }),
        async close() {},
      } as unknown as promises.FileHandle;
    },
    createReadStream(options?: BufferEncoding | { start?: number; end?: number; encoding?: BufferEncoding } | null) {
      const settings = typeof options === "object" && options ? options : {};
      const range = settings.start === undefined && settings.end === undefined ? undefined
        : { start: settings.start ?? 0, end: settings.end === undefined ? undefined : settings.end + 1 };
      const stream = Readable.fromWeb(backend.stream(key, range) as unknown as import("node:stream/web").ReadableStream<Uint8Array>);
      if (settings.encoding) stream.setEncoding(settings.encoding);
      return stream as unknown as native.ReadStream;
    },
  };
}

/** 改名或移动。两边都在文件存储里时在存储内完成；只有一边在存储里时拒绝，由调用方改用复制。 */
export function remoteRename(source: unknown, target: unknown) {
  const from = storageKey(source), to = storageKey(target);
  if (from === undefined && to === undefined) return undefined;
  if (from === undefined || to === undefined) return Promise.reject(Object.assign(new Error(`EXDEV: ${messages.EXDEV}, rename '${String(source)}' -> '${String(target)}'`), { code: "EXDEV" }));
  const { backend } = mounted!;
  // ACT: 存储里没有改名：文件是复制后删除，目录是逐个对象复制后删除，中途失败会留下两边各一部分，不是原子的。
  return (async () => {
    const item = await entry(backend, from) ?? fail("ENOENT", "rename", source);
    if (from === to) return;
    if (!item.directory) { await copyObject(backend, from, to, false); await backend.remove(from); return; }
    if ((await backend.list(`${to}/`, false, 2)).objects.some(object => object.key !== `${to}/${marker}`)) fail("ENOTEMPTY", "rename", target);
    const { objects } = await backend.list(`${from}/`, false);
    for (const object of objects) await copyObject(backend, object.key, `${to}/${object.key.slice(from.length + 1)}`, false);
    await removeAll(backend, from);
  })();
}

/** 复制单个文件；任意一边在文件存储里都由这里处理，所以本机文件与存储之间可以互相复制。 */
export function remoteCopyFile(source: unknown, target: unknown, mode?: number) {
  const from = storageKey(source), to = storageKey(target);
  if (from === undefined && to === undefined) return undefined;
  const exclusive = !!mode && (mode & native.constants.COPYFILE_EXCL) !== 0;
  return (async () => {
    const content = from === undefined ? await promises.readFile(source as native.PathLike)
      : await mounted!.backend.read(from).catch((error: NodeJS.ErrnoException) => error.code === "ENOENT" ? fail("ENOENT", "copyfile", source) : Promise.reject(error));
    if (to === undefined) await promises.writeFile(target as native.PathLike, content, { flag: exclusive ? "wx" : "w" });
    else await mounted!.backend.write(to, content, { exclusive });
  })();
}

/** 递归复制目录或复制单个文件，两边都要在文件存储里；filter 的用法与标准库一致。 */
export function remoteCp(source: unknown, target: unknown, options?: { recursive?: boolean; force?: boolean; errorOnExist?: boolean; filter?(source: string, destination: string): boolean | Promise<boolean> }) {
  const from = storageKey(source), to = storageKey(target);
  if (from === undefined && to === undefined) return undefined;
  if (from === undefined || to === undefined) return Promise.reject(Object.assign(new Error(`ENOTSUP: ${messages.ENOTSUP}, cp '${String(source)}' -> '${String(target)}'`), { code: "ENOTSUP" }));
  const { backend, root } = mounted!;
  const exclusive = options?.force === false && !!options.errorOnExist;
  const local = (key: string) => resolve(root, ...key.split("/"));
  return (async () => {
    const item = await entry(backend, from) ?? fail("ENOENT", "cp", source);
    if (options?.filter && !await options.filter(local(from), local(to))) return;
    if (!item.directory) return copyObject(backend, from, to, exclusive);
    if (!options?.recursive) fail("EISDIR", "cp", source);
    const { objects } = await backend.list(`${from}/`, false);
    await backend.write(`${to}/${marker}`, new Uint8Array());
    for (const object of objects) {
      const destination = `${to}/${object.key.slice(from.length + 1)}`;
      // 目录标记代表它所在的目录：过滤时按目录的路径询问，复制时不受“目标已存在”的限制。
      const directory = object.key.endsWith(`/${marker}`);
      const shown = (key: string) => local(directory ? key.slice(0, -marker.length - 1) : key);
      if (directory && object.key === `${from}/${marker}`) continue;
      if (options.filter && !await options.filter(shown(object.key), shown(destination))) continue;
      await copyObject(backend, object.key, destination, exclusive && !directory);
    }
  })();
}
