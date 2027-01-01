import { createReadStream, isStoragePath, lstat, openStorageResponse, readFile } from "@toonflow/file";
import { basename } from "node:path";
import { buffer } from "node:stream/consumers";
import { isThumbnailName, thumbnailKind, thumbnailPath, thumbnailSizes } from "@toonflow/node-shared/mediaTypes";
import { writeWorkspaceFile } from "@/utils/workspace/files";
import { withWorkspaceWrite } from "@/utils/workspace/projects";

const generating = new Map<string, Promise<string | Uint8Array | undefined>>();
// 不落盘的结果（原文件已经够小、无法解码）记在进程里，原文件没变就不再整份读取；条目只有路径和时间，过多时清空后重新判断。
const settled = new Map<string, { since: number; path: string | undefined }>();
// ACT: 同时缩放的图片按像素合计限额：每张都要把原文件整份读入并解码，PNG、WebP 解码时每像素约占 4～8 字节（JPEG 解码时就缩小，占得少）。
// 限额相当于两张 4800 万像素；单张超过限额的等其他缩放都结束后独自进行（2.5 亿像素的 PNG 约占 1GB），更多请求按先后排队。
const pixelBudget = 96_000_000;
let pixelsInFlight = 0;
const waiting: { pixels: number; start(): void }[] = [];

async function limit<T>(pixels: number, task: () => Promise<T>) {
  if (!waiting.length && (!pixelsInFlight || pixelsInFlight + pixels <= pixelBudget)) pixelsInFlight += pixels;
  else await new Promise<void>(start => waiting.push({ pixels, start }));
  try { return await task(); }
  finally {
    pixelsInFlight -= pixels;
    while (waiting.length && (!pixelsInFlight || pixelsInFlight + waiting[0]!.pixels <= pixelBudget)) {
      const next = waiting.shift()!;
      pixelsInFlight += next.pixels;
      next.start();
    }
  }
}

function find(path: string) {
  return lstat(path).then(info => info.isFile() ? info : undefined, (error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
}

// 文件被覆盖时修改时间更新，被改名或复制到这个位置时状态变更时间更新：两者都早于缩略图的修改时间才算没有过期。
function changedAt(info: { mtimeMs: number; ctimeMs: number }) {
  return Math.max(info.mtimeMs, info.ctimeMs);
}

// 仅探测远程大图时，存储若忽略 Range，立即取消，避免回退成整份下载。
async function readPrefix(path: string, headerOnly: boolean) {
  const length = 64 * 1024;
  if (!headerOnly || !isStoragePath(path)) return buffer(createReadStream(path, { start: 0, end: length - 1 }));
  const response = await openStorageResponse(path, { start: 0, end: length }, AbortSignal.timeout(15000));
  if (response?.status !== 206 || !response.headers.get("content-range")?.startsWith("bytes 0-65535/")
    || Number(response.headers.get("content-length")) !== length) {
    await response?.body?.cancel();
    return;
  }
  return new Uint8Array(await response.arrayBuffer());
}

// 尺寸和格式写在文件头里：先只读开头一段，文件头特别长（内嵌预览图、色彩配置）读不出来时再读整份；不是能解码的位图时返回 undefined。
// 超过 Bun 默认的像素上限（约 2.68 亿，与 Sharp 相同，防止伪造尺寸的图片撑爆内存）同样读不出。
async function readHeader(path: string, headerOnly = false) {
  for (const head of [true, false]) {
    if (!head && headerOnly) return;
    const bytes = head ? await readPrefix(path, headerOnly) : await readFile(path);
    if (!bytes) return;
    try {
      return await new Bun.Image(bytes).metadata();
    } catch (error) {
      if (!String((error as NodeJS.ErrnoException).code).startsWith("ERR_IMAGE_")) throw error;
    }
  }
}

async function createThumbnail(source: string, size: number) {
  // 先按文件头判断，排队时不占着整份原文件：实际内容是动图的保留原样，原文件不比这一档大多少时直接使用原文件，读不出的不做缩略图、由页面显示原文件。
  const header = await readHeader(source);
  if (!header || header.format === "gif") return undefined;
  if (Math.max(header.width, header.height) <= size * 1.25) return source;
  return limit(header.width * header.height, async () => {
    try {
      return await new Bun.Image(await readFile(source)).resize(size, size, { fit: "inside" }).webp({ quality: 82 }).bytes();
    } catch (error) {
      if (String((error as NodeJS.ErrnoException).code).startsWith("ERR_IMAGE_")) return undefined;
      throw error;
    }
  });
}

/** 图片的像素尺寸（已按拍摄方向），页面据此排版和显示分辨率，不必读取原图；不是能解码的位图时返回 undefined。 */
export async function readImageSize(path: string, headerOnly = false) {
  const header = await readHeader(path, headerOnly);
  return header && { width: header.width, height: header.height };
}

/**
 * 取得一个文件指定档位的缩略图路径，没有或已过期时生成并保存到原文件所在目录；原文件不比这一档大多少时返回原文件。
 * 保存不了（空间已满、生成期间原文件又被改写）时返回这次缩好的内容。
 * 无法提供时返回 undefined：不做缩略图的文件类型、无法解码的图片、还没有封面的视频。
 */
export async function resolveThumbnail(path: string, size: number, assertWritable: () => Promise<void>): Promise<string | Uint8Array | undefined> {
  const name = basename(path);
  if (isThumbnailName(name)) return path;
  const kind = thumbnailKind(name);
  if (!kind) return;
  let source = path;
  let since = changedAt(await lstat(path));
  if (kind === "video") {
    // 视频最大的一档是播放器写入的封面帧，其余档位从它缩小。
    source = thumbnailPath(path, thumbnailSizes.at(-1)!);
    const poster = await find(source);
    if (!poster || poster.mtimeMs < since) return;
    if (source === thumbnailPath(path, size)) return source;
    since = changedAt(poster);
  }
  const target = thumbnailPath(path, size);
  const known = settled.get(target);
  if (known?.since === since) return known.path;
  const existing = await find(target);
  if (existing && existing.mtimeMs >= since) return target;
  // 空间已满时照样缩小，只是不保存：改用原文件的话，画布上每个看得见的节点都要把原图读进页面。
  // ACT: 存不下时每次读取都重新缩小一遍，靠 limit 限制同时缩放的像素量；空间腾出来后恢复保存。
  const writable = await assertWritable().then(() => true, () => false);
  let task = generating.get(target);
  if (!task) {
    task = (async () => {
      const result = await createThumbnail(source, size);
      if (typeof result !== "object") {
        if (settled.size >= 5000) settled.clear();
        settled.set(target, { since, path: result });
        return result;
      }
      // 生成期间原文件又被改写时不保存这份结果，这次先用它显示，下次读取时重新生成。
      if (!writable || changedAt(await lstat(source)) !== since) return result;
      try {
        await withWorkspaceWrite({ bytes: result.byteLength, replace: target }, () => writeWorkspaceFile(target, result));
      } catch (cause) {
        if ((cause as { status?: number })?.status === 413) return result;
        throw cause;
      }
      return target;
    })().finally(() => generating.delete(target));
    generating.set(target, task);
  }
  return task;
}
