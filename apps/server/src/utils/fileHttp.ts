import type { Response } from "express";
import { createHash } from "node:crypto";
import { extname, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { createReadStream, isStoragePath, openStorageResponse, stat, storageEtag, withFileAccess } from "@toonflow/file";

// 供兼容预览及无可信版本存储核对原文件内容，流式计算摘要并限制实际读取字节数，客户端断开时立即中止。
export async function readMediaDigest(res: Response, path: string, size: number, includeContent: boolean) {
  const req = res.req;
  const chunks: Buffer[] | undefined = includeContent ? [] : undefined;
  const maxDigestBytes = (chunks ? 10 : 100) * 1024 * 1024;
  if (size > maxDigestBytes) throw Object.assign(new Error("文件过大，无法校验内容摘要"), { status: 413 });
  const hash = createHash("sha256");
  const stream = createReadStream(path);
  let aborted = req.aborted || res.destroyed;
  const cancel = () => {
    aborted = true;
    stream.destroy();
  };
  req.once("aborted", cancel);
  res.once("close", cancel);
  if (aborted) cancel();
  let total = 0;
  try {
    for await (const chunk of stream) {
      if (aborted) return;
      total += typeof chunk === "string" ? Buffer.byteLength(chunk) : chunk.byteLength;
      if (total > maxDigestBytes) {
        stream.destroy();
        throw Object.assign(new Error("文件过大，无法校验内容摘要"), { status: 413 });
      }
      hash.update(chunk);
      if (chunks) chunks.push(Buffer.from(chunk));
    }
  } catch (error) {
    if (aborted || req.aborted || res.destroyed) return;
    throw error;
  } finally {
    req.off("aborted", cancel);
    res.off("close", cancel);
    stream.destroy();
  }
  if (aborted || req.aborted || res.destroyed) return;
  return { digest: hash.digest("hex"), bytes: chunks && Buffer.concat(chunks, total) };
}

// 只保留存储原生强 ETag；弱 ETag（W/"..."）和非法头值不作为强版本标记。
function strongEtag(value?: string) {
  const trimmed = value?.trim();
  if (!trimmed || /^w\//i.test(trimmed) || /[\r\n]/.test(trimmed)) return undefined;
  if (/^"[^"]+"$/.test(trimmed)) return trimmed;
  return trimmed.includes("\"") ? undefined : `"${trimmed}"`;
}

function weakEtag(value?: string) {
  const tag = value?.trim();
  return tag && /^W\/"[^"\r\n]*"$/.test(tag) ? tag : undefined;
}

// 上游忽略 Range 时仍按调用方的范围返回数据，读到末尾就关闭上游流。
async function* sliceBody(body: ReadableStream<Uint8Array>, start: number, end: number) {
  let offset = 0;
  for await (const chunk of body) {
    const next = offset + chunk.length;
    if (next > start) yield chunk.subarray(Math.max(0, start - offset), end + 1 - offset);
    if (next > end) return;
    offset = next;
  }
}

type MediaOptions = { mediaVersion?: string; mediaProbe?: boolean };

// 文件存储里的文件没有本机路径，不能交给 res.sendFile：这里自己处理协商缓存和范围请求，按需从存储读取一段。
async function sendStoredFile(res: Response, path: string, { mediaVersion, mediaProbe }: MediaOptions) {
  const req = res.req;
  const info = await stat(path);
  if (!info.isFile()) throw Object.assign(new Error("只能读取文件"), { status: 400 });
  res.type(extname(path) || "application/octet-stream");
  const storedTag = storageEtag(info);
  const etag = strongEtag(storedTag);
  // 只在普通整文件读取时沿用上游的弱缓存标记。分段读取和媒体校验仍要求强版本。
  const allowWeak = !mediaProbe && !mediaVersion && !req.get("Range");
  const cacheTag = etag ?? (allowWeak ? weakEtag(storedTag) : undefined);
  if (mediaVersion && mediaVersion !== etag) { res.status(412).end(); return; }
  res.set("Accept-Ranges", "bytes");
  // 缓存命中时没有正文，直接用存储的当前标签复核。未命中则只向客户端发送实际 GET 的标签。
  if (cacheTag && req.get("If-None-Match")) {
    res.set("ETag", cacheTag);
    if (req.fresh) { res.status(304).end(); return; }
    res.removeHeader("ETag");
  }
  const ranges = req.range(info.size, { combine: true });
  if (ranges === -1) { res.status(416).set("Content-Range", `bytes */${info.size}`).end(); return; }
  const range = Array.isArray(ranges) && ranges.type === "bytes" && ranges.length === 1 ? ranges[0] : undefined;
  const contentRange = range && `bytes ${range.start}-${range.end}/${info.size}`;
  const length = range ? range.end - range.start + 1 : info.size;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  res.once("close", cancel);
  try {
    // 每个返回正文的请求都核对实际版本，包括浏览器的视频分段请求。
    const head = req.method === "HEAD";
    const response = head ? undefined : await openStorageResponse(path, range && { start: range.start, end: range.end + 1 }, controller.signal);
    const actual = head ? etag : strongEtag(response?.headers.get("etag") ?? undefined);
    // Bun 自动解压响应体，但保留压缩前的传输头。仅对未编码的响应比较字节数。
    const encoding = response?.headers.get("content-encoding");
    const actualLength = encoding && encoding !== "identity" ? null : response?.headers.get("content-length");
    const partial = response?.status === 206;
    if ((response && info.size && !response.body) || (mediaVersion && mediaVersion !== actual) || (partial && response.headers.get("content-range") !== contentRange)
      || (actualLength != null && Number(actualLength) !== (partial ? length : info.size))) {
      await response?.body?.cancel();
      res.status(412).end();
      return;
    }
    const responseTag = head ? cacheTag : actual ?? (allowWeak ? weakEtag(response?.headers.get("etag") ?? undefined) : undefined);
    if (responseTag) {
      res.set("ETag", responseTag);
      if (!actual) res.set("Cache-Control", "no-cache");
      if (req.fresh) { await response?.body?.cancel(); res.status(304).end(); return; }
    } else res.set("Cache-Control", "no-store");
    const modified = head ? new Date(info.mtimeMs).toUTCString() : response?.headers.get("last-modified");
    if (modified) res.set("Last-Modified", modified);
    if (range && response && !partial && mediaProbe) {
      // 不支持分段的存储不能为了读取文件尾而下载完整视频。
      await response.body?.cancel();
      res.status(416).end();
      return;
    }
    if (contentRange) res.status(206).set("Content-Range", contentRange);
    res.set("Content-Length", String(length));
    if (head || !info.size) { await response?.body?.cancel(); res.end(); return; }
    const body = response?.body;
    if (range && body && !partial) await pipeline(sliceBody(body, range.start, range.end), res);
    else await pipeline(body ?? createReadStream(path, range), res);
  } finally {
    res.off("close", cancel);
    cancel();
  }
}

export async function sendFile(res: Response, path: string, options: Parameters<Response["sendFile"]>[1] & MediaOptions = {}, callback?: (error?: Error) => void) {
  const { mediaVersion, mediaProbe, ...fileOptions } = options;
  const stored = resolve(fileOptions.root ?? "", path);
  if (isStoragePath(stored)) {
    let storedFailure: Error | undefined;
    try { await sendStoredFile(res, stored, { mediaVersion, mediaProbe }); }
    catch (error) { storedFailure = error instanceof Error ? error : new Error(String(error)); }
    // 浏览器中途断开（拖动视频进度时很常见）不算失败。
    if (res.req.aborted || res.destroyed) return;
    if (callback) callback(storedFailure);
    else if (storedFailure) throw storedFailure;
    return;
  }
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const req = res.req;
  req.once("aborted", cancel);
  res.once("close", cancel);
  if (req.aborted || res.destroyed) cancel();
  let failure: Error | undefined;
  try {
    await withFileAccess([stored], "read", async () => {
      if (req.aborted || res.destroyed) return;
      // 本机磁盘补充含 inode 与纳秒级 mtime/ctime 的精确变化标记，避免弱 ETag 在等长同秒覆盖下碰撞，且不读取文件内容。
      const localInfo = await stat(stored, { bigint: true }).catch(() => undefined);
      if (!req.aborted && !res.destroyed && !res.headersSent && localInfo?.isFile()) {
        const version = `local:${localInfo.dev.toString(16)}-${localInfo.ino.toString(16)}-${localInfo.size.toString(16)}-${localInfo.mtimeNs.toString(16)}-${localInfo.ctimeNs.toString(16)}`;
        if (mediaVersion && mediaVersion !== version) { res.status(412).end(); return; }
        res.set("X-Toonflow-File-Version", version);
      }
      await new Promise<void>((done, reject) => {
        if (req.aborted || res.destroyed) return done();
        const finish = () => complete();
        const complete = (error?: Error) => {
          res.off("finish", finish);
          res.off("close", finish);
          if (error) reject(error); else done();
        };
        res.once("finish", finish);
        res.once("close", finish);
        try {
          res.sendFile(path, fileOptions, error => {
            if (error) complete(error);
            else if (res.writableFinished || res.destroyed) complete();
          });
        } catch (error) { complete(error instanceof Error ? error : new Error(String(error))); }
      });
    }, controller.signal);
  } catch (error) {
    failure = error instanceof Error ? error : new Error(String(error));
  } finally {
    req.off("aborted", cancel);
    res.off("close", cancel);
  }
  if (req.aborted || res.destroyed) return;
  if (callback) callback(failure);
  else if (failure) throw failure;
}
