import { isCanvasCandidate, isPrivateProjectPath, isProjectCanvas } from "@toonflow/contracts/projectArchive";
import { isAtomicTemporary, mkdir, writeAtomic } from "@toonflow/file";

// ACT: 和单机版一样，普通 ZIP 在内存中校验完整后才写入。单文件还受浏览器工作区写入接口的 100 MB 限制。
const maxBytes = 512 * 1024 * 1024;
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

async function readLimited(stream: ReadableStream<Uint8Array>, limit: number, signal: AbortSignal) {
  const bounded = stream.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      limit -= chunk.length;
      if (limit < 0) throw new Error("项目包超过 512 MB 或解压大小超过声明值");
      controller.enqueue(chunk);
    },
  }), { signal });
  return new Uint8Array(await new Response(bounded).arrayBuffer());
}

function entries(bytes: Uint8Array<ArrayBuffer>) {
  const data = new DataView(bytes.buffer);
  const word = (at: number) => data.getUint16(at, true);
  const dword = (at: number) => data.getUint32(at, true);
  let end = bytes.length - 22;
  const minimum = Math.max(0, end - 65535);
  while (end >= minimum && (dword(end) !== 0x06054b50 || end + 22 + word(end + 20) !== bytes.length)) end--;
  if (end < minimum) throw new Error("项目不是有效的 ZIP 压缩包");
  const count = word(end + 10);
  const start = dword(end + 16);
  if (dword(end + 4) || word(end + 8) !== count || count > 20000 || start + dword(end + 12) !== end) {
    throw new Error("仅支持不超过 20000 个条目的普通 ZIP 项目包");
  }
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const paths = new Map<string, { path: string; directory: boolean }>();
  const files = [];
  let offset = start;
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end || dword(offset) !== 0x02014b50) throw new Error("项目包目录无效");
    const flags = word(offset + 8);
    const method = word(offset + 10);
    const compressed = dword(offset + 20);
    const size = dword(offset + 24);
    const length = word(offset + 28);
    const next = offset + 46 + length + word(offset + 30) + word(offset + 32);
    const attributes = dword(offset + 38);
    const kind = (attributes >>> 16) & 0xf000;
    const header = dword(offset + 42);
    if (next > end || word(offset + 34) || header + 30 > start || dword(header) !== 0x04034b50
      || word(header + 6) !== flags || word(header + 8) !== method || word(header + 26) !== length) throw new Error("项目包文件头无效");
    if (flags & ~0x080e || ![0, 8].includes(method) || ![0, 0x4000, 0x8000].includes(kind)) throw new Error("项目包不支持加密、特殊文件或非 Deflate 压缩");
    const content = header + 30 + length + word(header + 28);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + length));
    if (content + compressed > start || name !== decoder.decode(bytes.subarray(header + 30, header + 30 + length))) throw new Error("项目包条目不一致");
    const directory = name.endsWith("/") || !!(attributes & 0x10) || kind === 0x4000;
    if ((directory && size) || (!method && compressed !== size)) throw new Error("项目包文件大小无效");
    total += size;
    if (size > 100 * 1024 * 1024 || total > maxBytes) throw new Error("项目解压后不能超过 512 MB，单个文件不能超过 100 MB");
    const path = name.replace(/^(\.\/)+/, "").replace(/\/$/, "");
    if (!path || path.length > 1024 || isPrivateProjectPath(path)) throw new Error("项目包包含无效或私有目录");
    let prefix = "";
    for (const part of path.split("/")) {
      if (!part || /[\\<>:"|?*\u0000-\u001f]|[. ]$/.test(part) || isAtomicTemporary(part)
        || /^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])$/i.test(part.split(".")[0]!.trimEnd())) throw new Error("项目包包含不安全的文件路径");
      prefix = prefix ? prefix + "/" + part : part;
      const key = prefix.normalize().toLowerCase();
      const previous = paths.get(key);
      const folder = prefix !== path || directory;
      if (previous && (!previous.directory || !folder || previous.path !== prefix)) throw new Error("项目包包含重名或冲突的文件");
      paths.set(key, { path: prefix, directory: folder });
    }
    files.push({ path, directory, header, content, end: content + compressed, method, size, checksum: dword(offset + 16) });
    offset = next;
  }
  if (offset !== end) throw new Error("项目包目录长度无效");
  return files.sort((a, b) => a.header - b.header);
}

export async function cloneProject(parent: string, url: string, title: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer" }).catch(() => {
    signal.throwIfAborted();
    throw new Error("无法下载项目，请检查网络和下载站点的跨域设置");
  });
  if (!response.ok || !response.body) throw new Error("项目包下载失败，请重试");
  const bytes = await readLimited(response.body, maxBytes, signal);
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  let previousEnd = 0;
  let canvas = false;
  for (const entry of entries(bytes)) {
    signal.throwIfAborted();
    if (entry.header < previousEnd) throw new Error("项目包包含重叠条目");
    previousEnd = entry.end;
    if (entry.directory) continue;
    const raw = bytes.subarray(entry.content, entry.end);
    const content = entry.method === 0 ? raw
      : await readLimited(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw")), entry.size, signal);
    let crc = -1;
    for (const byte of content) crc = crcTable[(crc ^ byte) & 255]! ^ (crc >>> 8);
    if (content.length !== entry.size || (~crc >>> 0) !== entry.checksum) throw new Error("项目包文件校验失败，请重新下载");
    if (!canvas && isCanvasCandidate(entry.path, entry.size)) canvas = isProjectCanvas(content);
    files.set(entry.path, content);
  }
  if (!canvas) throw new Error("项目包必须包含有效的 Toonflow 画布 JSON 文件");
  signal.throwIfAborted();
  const name = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").slice(0, 80).replace(/[. ]+$/, "") || "Toonflow";
  const folder = name + "-" + crypto.randomUUID().slice(0, 8);
  const directory = parent + "/" + folder;
  await mkdir(directory);
  try {
    for (const [path, data] of files) {
      signal.throwIfAborted();
      const target = directory + "/" + path;
      if (path.includes("/")) await mkdir(target.slice(0, target.lastIndexOf("/")), { recursive: true });
      await writeAtomic(target, data, { exclusive: true });
    }
  } catch (cause) {
    // 浏览器无法证明目录仍属于本次写入，不自动清理可能已被用户修改的文件。
    throw new Error("项目未完整写入，已保留文件夹 " + folder + "。" + (cause instanceof Error ? cause.message : ""), { cause });
  }
  return { directory, name: folder };
}
