import type { Response } from "express";
import { extname, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { createReadStream, isStoragePath, stat, storageEtag, withFileAccess } from "@toonflow/file";

// 只保留存储原生强 ETag；弱 ETag（W/"..."）和非法头值不作为强版本标记。
function strongEtag(value?: string) {
  const trimmed = value?.trim();
  if (!trimmed || /^w\//i.test(trimmed) || /[\r\n]/.test(trimmed)) return undefined;
  if (/^"[^"]+"$/.test(trimmed)) return trimmed;
  return trimmed.includes("\"") ? undefined : `"${trimmed}"`;
}

// 文件存储里的文件没有本机路径，不能交给 res.sendFile：这里自己处理协商缓存和范围请求，按需从存储读取一段。
async function sendStoredFile(res: Response, path: string) {
  const req = res.req;
  const info = await stat(path);
  if (!info.isFile()) throw Object.assign(new Error("只能读取文件"), { status: 400 });
  res.type(extname(path) || "application/octet-stream");
  const etag = strongEtag(storageEtag(info));
  res.set({ "Accept-Ranges": "bytes", "Last-Modified": new Date(info.mtimeMs).toUTCString() });
  if (etag) {
    res.set("ETag", etag);
    if (req.fresh) { res.status(304).end(); return; }
  } else {
    // 存储未提供强 ETag 时，秒级 Last-Modified 与按大小时间拼出的弱 ETag 在同秒等长覆盖下会碰撞，禁用旧缓存复用。
    res.set("Cache-Control", "no-store");
  }
  let start = 0;
  let end = info.size - 1;
  const ranges = req.range(info.size, { combine: true });
  if (ranges === -1) { res.status(416).set("Content-Range", `bytes */${info.size}`).end(); return; }
  if (Array.isArray(ranges) && ranges.type === "bytes" && ranges.length === 1) {
    ({ start, end } = ranges[0]!);
    res.status(206).set("Content-Range", `bytes ${start}-${end}/${info.size}`);
  }
  res.set("Content-Length", String(end - start + 1));
  if (req.method === "HEAD" || info.size === 0) { res.end(); return; }
  await pipeline(createReadStream(path, { start, end }), res);
}

export async function sendFile(res: Response, path: string, options: Parameters<Response["sendFile"]>[1] = {}, callback?: (error?: Error) => void) {
  const stored = resolve(options.root ?? "", path);
  if (isStoragePath(stored)) {
    let storedFailure: Error | undefined;
    try { await sendStoredFile(res, stored); }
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
        res.set("X-Toonflow-File-Version", `local:${localInfo.dev.toString(16)}-${localInfo.ino.toString(16)}-${localInfo.size.toString(16)}-${localInfo.mtimeNs.toString(16)}-${localInfo.ctimeNs.toString(16)}`);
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
          res.sendFile(path, options, error => {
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
