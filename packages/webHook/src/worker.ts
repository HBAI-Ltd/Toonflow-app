import "./browser";
import express from "express";
import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import { isGlbUpload } from "@toonflow/node-shared/glb";
import { registerNodes } from "./nodes";
import { registerPanels } from "./panels";
import { registerAssets } from "./assets";
import { registerExtensions } from "./extensions";
import { registerChannel } from "./channel";
import { registerModels } from "./models";
import { registerSettings } from "./settings";
import { registerWorkspace } from "./workspace";

if ("clients" in globalThis) {
  const worker = globalThis as unknown as ServiceWorkerGlobalScope;
  worker.addEventListener("install", event => event.waitUntil(worker.skipWaiting()));
}

const app = express();
app.use((req, res, next) => {
  const request = (req as unknown as { source: Request }).source;
  const origin = req.get("origin");
  const asset = request.destination === "script" && ["/api/nodes/files", "/api/ext/read"].includes(req.path)
    || ["image", "audio", "video"].includes(request.destination) && ["/api/workspaces/files/read", "/api/assets/read"].includes(req.path);
  if (origin && origin !== location.origin || request.destination && !asset || request.mode === "navigate") {
    return res.status(403).json({ code: 403, data: null, message: "只允许当前应用访问本地接口" });
  }
  next();
});
const readBinary = express.raw({ limit: "100mb" });
app.use("/api/workspaces/files/write", (req, res, next) =>
  req.method === "PUT" && isGlbUpload(req.query) ? next() : readBinary(req, res, next));
app.use(express.json({ limit: "100mb" }));
registerSettings(app);
registerWorkspace(app);
if (import.meta.env.singleHtml) {
  app.use("/api/assets", (_req, res) => {
    res.status(501).json({ code: 501, data: null, message: "网页预览版不支持素材库" });
  });
} else {
  app.use("/api/assets/save", express.raw({ limit: "100mb" }));
  registerAssets(app);
}
registerExtensions(app);
registerPanels(app);
registerNodes(app);
registerChannel(app);
registerModels(app);

app.use((_req, res) => {
  res.status(404).json({ code: 404, data: null, message: "纯前端版暂不支持此功能" });
});

const fileErrors: Record<string, [number, string]> = {
  EINVAL: [400, "文件路径无效"], EISDIR: [400, "请选择文件"],
  ENOENT: [404, "文件或目录不存在"], ENOTDIR: [404, "目录不存在"],
  EACCES: [403, "工作目录未授权，请重新选择文件夹"], EPERM: [403, "没有权限访问文件"],
  EEXIST: [409, "已存在同名文件或文件夹"], ESTALE: [409, "文件已被其他程序修改，未覆盖原文件"],
  EBUSY: [409, "文件正在使用，请稍后重试"], ENOSPC: [507, "存储空间不足，写入失败"],
  ENOTSUP: [501, "浏览器暂不支持此操作"], EIO: [500, "读写文件失败"],
};
const handleError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);
  const code = typeof error?.code === "string" ? error.code : undefined;
  const mapped = code && Object.hasOwn(fileErrors, code) ? fileErrors[code] : undefined;
  const invalid = error instanceof ZodError;
  const status = invalid ? 400 : error?.status ?? mapped?.[0] ?? 500;
  const message = invalid ? "参数错误" : mapped?.[1] ?? (error instanceof Error ? error.message : "请求处理失败");
  res.status(status).json({ code: status, data: code ? { code } : null, message });
};
app.use(handleError);
app.listen();
