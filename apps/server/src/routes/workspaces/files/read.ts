import { lstat, readFile } from "@toonflow/file";
import { createHash } from "node:crypto";
import { extname } from "node:path";
import { mediaMimeTypes, thumbnailSizes } from "@toonflow/node-shared/mediaTypes";
import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const router = Router();

export default router.get("/", validateFields({ directory: z.string().min(1).max(4096), path: z.string().max(4096), snapshot: z.enum(["true"]).optional(), maxBytes: z.coerce.number().int().positive().max(20 * 1024 * 1024).optional(), thumbnail: z.coerce.number().refine(value => thumbnailSizes.includes(value), "缩略图档位无效").optional(), imageSize: z.enum(["true"]).optional(), digest: z.enum(["true", "content"]).optional(), mediaVersion: z.string().max(1024).optional(), mediaProbe: z.literal("true").optional() }, "query"), async (req, res, next) => {
  const resolved = await u.workspaceFile.resolveWorkspaceFile(req, req.query.directory as string, req.query.path as string);
  let { path } = resolved;
  const file = await lstat(path);
  if (!file.isFile()) throw Object.assign(new Error("只能读取文件"), { status: 400 });
  if (req.query.digest) {
    const result = await u.fileHttp.readMediaDigest(res, path, file.size, req.query.digest === "content");
    if (!result) return;
    const { digest, bytes } = result;
    res.set("Cache-Control", "no-store");
    if (bytes) {
      // 摘要和返回内容来自同一次读取，供缺少版本标记的存储探测媒体信息。
      res.set({ "X-Toonflow-Source-Digest": digest, "Content-Security-Policy": "sandbox", "X-Content-Type-Options": "nosniff" })
        .type("application/octet-stream").send(bytes);
    } else res.json(success({ digest, size: result.size }));
    return;
  }
  // 只要图片的像素尺寸：画布节点据此排版和显示分辨率，不必把原图读到页面里。
  if (req.query.imageSize === "true") {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    res.once("close", cancel);
    try {
      if (req.aborted || res.destroyed) return;
      const size = await u.mediaThumbnail.readImageSize(path, req.query.mediaProbe === "true", controller.signal);
      if (!size) throw Object.assign(new Error("无法读取这张图片的尺寸"), { status: 415 });
      res.set("Cache-Control", "no-store").json(success(size));
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      res.off("close", cancel);
    }
    return;
  }
  // 画布缩小显示时读取缩略图：与原文件放在同一目录，没有或已过期时先生成；原文件够小时仍返回原文件。
  if (req.query.thumbnail !== undefined) {
    const thumbnail = await u.mediaThumbnail.resolveThumbnail(path, Number(req.query.thumbnail), () => u.workspace.assertStorageAvailable(req));
    if (!thumbnail) throw Object.assign(new Error("这个文件没有缩略图"), { status: 404 });
    // 没能保存的缩略图直接返回这次缩好的内容，不让浏览器缓存，空间腾出来后改读保存的文件。
    if (typeof thumbnail !== "string") {
      res.set({ "Cache-Control": "no-store", "Content-Security-Policy": "sandbox", "X-Content-Type-Options": "nosniff" })
        .type("image/webp").send(Buffer.from(thumbnail.buffer, thumbnail.byteOffset, thumbnail.byteLength));
      return;
    }
    path = thumbnail;
  }
  // 图片、音视频允许浏览器缓存，但每次使用前向服务端确认（内容没变只回 304）：同一文件被显示和生成缩略图各读一次时只传输一次，再次打开项目也不重新下载。
  // 其余文件不缓存，避免画布等数据读到旧内容；.ts 在类型表里是视频分片，实际多为源码，按普通文件处理。
  const extension = extname(path).slice(1).toLowerCase();
  const cacheable = req.query.snapshot !== "true" && extension !== "ts" && extension in mediaMimeTypes;
  // 媒体元素直接读取本接口：项目里的 HTML、SVG 被当作页面打开时不得以站点身份运行脚本。
  res.set({ "Cache-Control": cacheable ? "private, no-cache" : "no-store", "Content-Security-Policy": "sandbox", "X-Content-Type-Options": "nosniff" });
  if (req.query.snapshot === "true") {
    const maxBytes = req.query.maxBytes === undefined ? undefined : Number(req.query.maxBytes);
    if (maxBytes !== undefined && file.size > maxBytes) throw Object.assign(new Error("文件超过本次文本读取的大小限制"), { status: 413 });
    const identity = await u.workspace.workspaceIdentity(resolved.directory, path);
    const bytes = await readFile(path);
    if (maxBytes !== undefined && bytes.length > maxBytes) throw Object.assign(new Error("文件超过本次文本读取的大小限制"), { status: 413 });
    const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le"
      : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be"
        : bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? "utf-8-bom" : "utf-8";
    let text: string;
    try {
      text = new TextDecoder(encoding === "utf-8-bom" ? "utf-8" : encoding, { fatal: true }).decode(bytes);
      if (text.includes("\0")) throw new Error("binary");
    } catch {
      throw Object.assign(new Error("文件不是受支持的 UTF-8 或带 BOM 的 UTF-16 文本，请先用原编辑器转换编码后再打开，原文件未修改"), { status: 415 });
    }
    res.json(success({ text, encoding, identity, revision: createHash("sha256").update(bytes).digest("hex") }));
    return;
  }
  await u.fileHttp.sendFile(res, path, {
    dotfiles: "allow",
    mediaVersion: req.query.mediaVersion as string | undefined,
    mediaProbe: req.query.mediaProbe === "true",
  }, err => { if (err) next(err); });
});
