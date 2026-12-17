import type { Response } from "express";
import { extname, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { createReadStream, isStoragePath, stat, withFileAccess } from "@toonflow/file";

// 文件存储里的文件没有本机路径，不能交给 res.sendFile：这里自己处理协商缓存和范围请求，按需从存储读取一段。
async function sendStoredFile(res: Response, path: string) {
  const req = res.req;
  const info = await stat(path);
  if (!info.isFile()) throw Object.assign(new Error("只能读取文件"), { status: 400 });
  res.type(extname(path) || "application/octet-stream");
  res.set({ "Accept-Ranges": "bytes", "Last-Modified": new Date(info.mtimeMs).toUTCString(), ETag: `W/"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"` });
  if (req.fresh) { res.status(304).end(); return; }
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
    await withFileAccess([resolve(options.root ?? "", path)], "read", () => new Promise<void>((done, reject) => {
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
    }), controller.signal);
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
