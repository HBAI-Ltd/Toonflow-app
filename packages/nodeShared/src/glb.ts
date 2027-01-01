// 工作区只为新建的二进制 GLB 素材使用专用读取逻辑。其他文件仍走宿主的普通请求体解析器。
export function isGlbUpload(query: Record<string, unknown>) {
  return query.exclusive === "true" && query.encoding === undefined && query.parentIdentity === undefined && typeof query.path === "string"
    && query.path.startsWith("assets/") && /\.glb$/i.test(query.path);
}

function invalidFile(message: string) {
  return Object.assign(new Error(message), { status: 400 });
}

export function glbLength(header: Uint8Array) {
  if (header.byteLength < 12) throw invalidFile("GLB 文件头不完整");
  const view = new DataView(header.buffer, header.byteOffset, 12);
  const length = view.getUint32(8, true);
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2 || length <= 20 || length % 4 !== 0) {
    throw invalidFile("GLB 文件头、版本或文件长度无效");
  }
  return length;
}

// 文件头可能跨多个网络分块。按实际进度扩容，既不按外部声明预分配整份文件，也不保留所有块再整份复制。
export async function readGlb(chunks: AsyncIterable<Uint8Array>, expectedBytes?: number) {
  let bytes = new Uint8Array(12);
  let size = 0, length: number | undefined;
  for await (const chunk of chunks) {
    if (!chunk.byteLength) continue;
    const end = size + chunk.byteLength;
    if (length === undefined && end >= 12) {
      bytes.set(chunk.subarray(0, 12 - size), size);
      length = glbLength(bytes);
      if (expectedBytes !== undefined && expectedBytes !== length) throw invalidFile("GLB 文件长度与登记大小不一致");
    }
    if (length !== undefined && end > length) throw invalidFile("GLB 数据超出文件头声明的长度");
    if (length !== undefined && end > bytes.byteLength) {
      const capacity = Math.min(length, Math.max(end, 65536, bytes.byteLength * 2));
      if (typeof bytes.buffer.transferToFixedLength === "function") {
        bytes = new Uint8Array(bytes.buffer.transferToFixedLength(capacity));
      } else {
        const expanded = new Uint8Array(capacity);
        expanded.set(bytes);
        bytes = expanded;
      }
    }
    bytes.set(chunk, size);
    size = end;
  }
  if (size !== length) throw invalidFile("GLB 文件不完整");
  return bytes.buffer;
}

export async function readGlbStream(stream: ReadableStream<Uint8Array> | null, expectedBytes?: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (!stream) throw invalidFile("GLB 文件为空");
  const reader = stream.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener("abort", cancel, { once: true });
  async function* chunks() {
    while (true) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) return;
      yield value;
    }
  }
  try {
    return await readGlb(chunks(), expectedBytes);
  } catch (cause) {
    await reader.cancel().catch(() => {});
    throw cause;
  } finally {
    signal?.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}
