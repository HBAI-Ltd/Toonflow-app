import { nodeFetch } from "@toonflow/nodes-scaffold/nodeFetch";

// MP4 的尺寸、旋转和时长都在 moov 中。按顶层块长度跳过音视频数据，整块交给浏览器解码。
// ACT: 最多查找 16 个顶层块，只读取 2 MiB 以内的元数据。分片视频的时长可能需要完整索引。
const maxMovieBytes = 2 * 1024 * 1024;
const chunkSize = 64 * 1024;

async function readRange(url: URL, size: number, start: number, length: number, signal: AbortSignal) {
  const end = start + length - 1;
  const response = await nodeFetch(url, { headers: { Range: `bytes=${start}-${end}` }, cache: "no-store", signal });
  if (response.status !== 206 || response.headers.get("content-range") !== `bytes ${start}-${end}/${size}`
    || Number(response.headers.get("content-length")) !== length) {
    await response.body?.cancel();
    return;
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length === length) return bytes;
}

export async function readMovieBox(src: string, size: number, signal: AbortSignal) {
  const url = new URL(src, document.baseURI);
  if (url.pathname !== "/api/workspaces/files/read") return;
  url.searchParams.set("mediaProbe", "true");
  let start = 0;
  let offset = 0;
  let bytes: Uint8Array<ArrayBuffer> | undefined;
  for (let index = 0; index < 16 && offset + 8 <= size; index++) {
    if (!bytes || offset + 16 > start + bytes.length) {
      start = offset;
      bytes = await readRange(url, size, start, Math.min(chunkSize, size - start), signal);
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
    if (header.getUint32(4) === 0x6d6f6f76) { // moov
      if (length > maxMovieBytes) return;
      // 跨段时重新读取整个块，避免把不同版本的片段拼到一起。
      return length <= header.byteLength ? bytes.slice(offset - start, offset - start + length)
        : readRange(url, size, offset, length, signal);
    }
    offset += length;
  }
}
