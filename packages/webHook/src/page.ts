import express, { type Express, type ErrorRequestHandler } from "express";
import { z, ZodError } from "zod";
import { createApplication } from "./expressHook";
import { selectDirectory } from "./fileHook";
import { downloadMarketPlugin, installLocalNode } from "./localNodes";
import { installPanel } from "./panels";
import { success } from "./workspace";
import type { BrowserRequest } from "./expressHook/request";
import { registerTextGeneration } from "./textGeneration";
import { registerMediaGeneration } from "./mediaGeneration";
import { registerLocalModels } from "./localModels";
import { registerFfmpeg } from "./ffmpeg";

const application = createApplication();
const app = application as unknown as Express;
app.use((req, res, next) => {
  if (req.get("x-toonflow-workspace") !== "1") {
    return res.status(403).json({ code: 403, data: null, message: "仅允许当前工作区调用此接口" });
  }
  res.set("Cache-Control", "no-store");
  next();
});
app.use(express.json({ limit: "100mb" }));
app.get("/api/events", (_req, res) => {
  const channel = new BroadcastChannel("toonflow.assets");
  res.type("text/event-stream").flushHeaders();
  channel.onmessage = () => res.write('event: assets\ndata: "changed"\n\n');
  res.on("close", () => channel.close());
});
app.post("/api/workspaces/selectDirectory", async (_req, res) => {
  res.json(success({ native: true, directory: await selectDirectory() }));
});
app.post("/api/:category/install", async (req, res) => {
  const category = z.enum(["panels", "nodes"]).parse(req.params.category);
  const input = z.union([
    z.object({ fileName: z.string(), source: z.string() }),
    z.object({ url: z.url({ protocol: /^https$/ }), fileName: z.string().optional(), version: z.string().optional(), identifier: z.string().trim().min(1).max(200).optional() }),
  ]).parse(req.body);
  const signal = (req as unknown as BrowserRequest).source.signal;
  const file = "source" in input ? new File([input.source], input.fileName)
    : await downloadMarketPlugin(input.url, input.fileName ?? decodeURIComponent(new URL(input.url).pathname.split("/").pop()!), signal);
  const origin = "url" in input ? new URL(input.url).origin : "本地文件";
  if (category === "panels") {
    const result = await installPanel(file, revision => !signal.aborted &&
      window.confirm(`是否信任并安装 ${file.name}（${origin}）？\n面板启用后可执行代码，访问账号和已授权的文件、修改文件或向外发送数据。仅安装可信的插件。\nSHA-256 ${revision}`),
    "url" in input ? input : undefined);
    return res.json(success(result));
  }
  const node = await installLocalNode(file, async revision =>
    !signal.aborted && window.confirm(`是否信任并安装 ${file.name}（${origin}）？\n节点会自动加载，能访问账号和已授权的文件、修改文件或向外发送数据。仅安装可信的插件。\nSHA-256 ${revision}`),
  "version" in input ? input.version : undefined);
  if (!node) return res.status(400).json({ code: 400, data: null, message: "已取消安装" });
  res.json(success(node));
});
registerTextGeneration(app);
registerMediaGeneration(app);
registerLocalModels(app);
registerFfmpeg(app);
const handleError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);
  const invalid = error instanceof ZodError;
  const code = invalid ? 400 : error?.status ?? 500;
  const message = invalid ? "请求参数无效" : error instanceof Error ? error.message : "操作失败";
  res.status(code).json({ code, data: null, message });
};
app.use(handleError);
export const dispatch = application.fetch;
