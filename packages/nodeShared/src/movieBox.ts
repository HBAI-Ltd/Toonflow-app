import { hasVersionConflict, type HeadSnapshot } from "./mediaSource";
import { nodeFetch } from "@toonflow/nodes-scaffold/nodeFetch";

// MP4 的尺寸、旋转和时长都在 moov 中。按顶层块长度跳过音视频数据，整块交给浏览器解码。
// ACT: 最多查找 16 个顶层块，只读取 2 MiB 以内的元数据。分片视频的时长可能需要完整索引。
const maxMovieBytes = 2 * 1024 * 1024;
const chunkSize = 64 * 1024;

async function readRange(url: URL, head: HeadSnapshot, start: number, length: number, signal: AbortSignal) {
  const end = start + length - 1;
  const response = await nodeFetch(url, { headers: { Range: `bytes=${start}-${end}` }, cache: "no-store", signal });
  const range = response.headers.get("content-range")?.toLowerCase();
  const prefix = `bytes ${start}-${end}/`;
  if (response.status !== 206 || (range !== prefix + head.size && range !== prefix + "*")
    || hasVersionConflict(head, response.headers.get("last-modified"), response.headers.get("etag"))
    || Number(response.headers.get("content-length")) !== length) {
    await response.body?.cancel();
    return;
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length === length) return bytes;
}

export async function readMovieBox(src: string, head: HeadSnapshot, signal: AbortSignal) {
  const size = head.size;
  if (!size) return;
  const url = new URL(src, document.baseURI);
  let fileType: Uint8Array<ArrayBuffer> | undefined;
  let start = 0;
  let offset = 0;
  let bytes: Uint8Array<ArrayBuffer> | undefined;
  for (let index = 0; index < 16 && offset + 8 <= size; index++) {
    if (!bytes || offset + 16 > start + bytes.length) {
      start = offset;
      bytes = await readRange(url, head, start, Math.min(chunkSize, size - start), signal);
      if (!bytes) return;
    }
    const header = new DataView(bytes.buffer, offset - start);
    let length = header.getUint32(0);
    // 顶层块长度为零表示一直延伸到文件末尾。
    if (length === 0) length = size - offset;
    else if (length === 1) {
      if (header.byteLength < 16) return;
      length = Number(header.getBigUint64(8));
      if (length < 16) return;
    }
    if (length < 8 || length > size - offset) return;
    if (header.getUint32(4) === 0x66747970 && length <= header.byteLength) { // ftyp
      fileType = bytes.slice(offset - start, offset - start + length);
    }
    if (header.getUint32(4) === 0x6d6f6f76) { // moov
      if (length > maxMovieBytes) return;
      // 跨段时重新读取整个块，避免把不同版本的片段拼到一起。
      const movie = length <= header.byteLength ? bytes.slice(offset - start, offset - start + length)
        : await readRange(url, head, offset, length, signal);
      if (!movie) return;
      // 整个 moov 来自同一次范围响应。跨段重取时确认路径上的文件仍然在同一位置存放索引。
      const actual = new DataView(movie.buffer);
      if (actual.getUint32(4) !== 0x6d6f6f76 || actual.getUint32(0) !== header.getUint32(0)) return;
      if (actual.getUint32(0) === 1 && Number(actual.getBigUint64(8)) !== length) return;
      if (!actual.getUint32(0)) actual.setUint32(0, length);
      return new Blob(fileType ? [fileType, movie] : [movie], { type: "video/mp4" });
    }
    offset += length;
  }
}
