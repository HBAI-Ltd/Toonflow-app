import express from "express";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { resolve } from "node:path";
import { mkdir, readFile, readdir, rm, writeAtomic } from "@toonflow/file";
import { getMissingBrowserFeatures } from "@toonflow/web/browserCapabilities";
import { languageRequest, translateError, translateMessage } from "@toonflow/server/i18n";
import { getRuntimePlatform, setRuntimeHost } from "@toonflow/server/platform";
import config from "../../../electrobun.config";

const fromSource = import.meta.path.endsWith(".ts");
const resources = fromSource ? resolve(import.meta.dirname, "../../../build") : import.meta.dirname;
const directory = resolve(process.env.TOONFLOW_MOBILE_DATA_DIR ?? resolve(resources, "mobile/data"));
const exportDirectory = resolve(process.env.TMPDIR ?? resolve(directory, "cache"), "toonflowExports");
const token = randomUUID();
const exportId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const app = express();
let origin = "";

setRuntimeHost("mobile");
process.env.TOONFLOW_DATA_DIR = directory;
await mkdir(exportDirectory, { recursive: true });

// ---------------------------------------------------------
// تعديل: جعل السيرفر محلياً دائماً (بدون ربط بسيرفر خارجي)
// ---------------------------------------------------------
// تم تعطيل createRemoteConnection واستبداله بـ null لضمان التشغيل المحلي فقط
const connection = {
  remote: false,
  router: express.Router().get("/connection", (_request, response) => {
    response.json({ mode: "local", appVersion: config.app.version });
  }),
  proxy: undefined,
  stop() {}
};
// ---------------------------------------------------------

// ACT: 临时导出不属于项目数据；应用被系统终止后，下次启动清理未完成的导出。
for (const entry of await readdir(exportDirectory, { withFileTypes: true })) {
  if (entry.isFile() && exportId.test(entry.name)) await rm(resolve(exportDirectory, entry.name));
}

app.disable("x-powered-by");
app.use(languageRequest);
app.use((request, response, next) => {
  if (`http://${request.get("host")}` !== origin || (request.get("origin") && request.get("origin") !== origin)) {
    response.sendStatus(403);
    return;
  }
  response.setHeader("Content-Security-Policy", "frame-ancestors 'none'; object-src 'none'; base-uri 'self'");
  response.setHeader("Referrer-Policy", "same-origin");
  response.setHeader("Cache-Control", "no-store");
  // ACT: 一次启动凭据换同源 Cookie，覆盖 Axios、SSE、节点脚本和媒体请求，无须逐个修改前端接口。
  if (request.method === "GET" && request.path === "/" && request.query.token === token) {
    response.cookie("toonflowMobile", token, { httpOnly: true, sameSite: "strict", path: "/" });
    const engine = request.query.engine === "gecko" ? "&engine=gecko" : "";
    // تعديل: إزالة شرط remote=1 لأننا محليون دائماً
    response.redirect(request.query.probe === "1" ? `/?mobile=1&probe=1${engine}`
      : `/?mobile=1${engine}`);
    return;
  }
  if (!(request.get("cookie") ?? "").split(";").some(value => value.trim() === `toonflowMobile=${token}`)) {
    response.sendStatus(401);
    return;
  }
  next();
});

app.get("/", (request, response, next) => {
  if (request.query.probe !== "1") {
    // تعديل: إزالة التحقق من connection.remote
    return next();
  }
  // ACT: 旧内核先执行独立小页面，避免 Vue 或依赖在能力检测前就抛错。
  // 旧内核无法解析检测函数时仍有 ES5 基线结果，让原生壳能够进入备用内核流程。
  const bridge = request.query.engine === "gecko"
    ? `<meta name="toonflowBrowserProbe"><script>document.querySelector('meta[name="toonflowBrowserProbe"]').content=JSON.stringify(window.toonflowBrowserProbe);</script>` : "";
  response.type("html").send(`<!doctype html><html><head><meta charset="utf-8"><title>Toonflow</title></head><body><script>window.toonflowBrowserProbe={missing:["Browser capability probe"],userAgent:navigator.userAgent};</script><script>window.toonflowBrowserProbe={missing:(${getMissingBrowserFeatures.toString()})(),userAgent:navigator.userAgent};</script>${bridge}</body></html>`);
});

app.get("/api/mobile/runtime", (_request, response) => {
  response.json({ bun: Bun.version, platform: process.platform, arch: process.arch, environment: getRuntimePlatform() });
});
app.post("/api/mobile/exports", express.raw({ type: "application/octet-stream", limit: "1gb" }), async (request, response) => {
  if (!Buffer.isBuffer(request.body)) {
    response.status(400).json({ message: translateMessage("导出内容必须是文件数据") });
    return;
  }
  const id = randomUUID();
  const path = resolve(exportDirectory, id);
  await writeAtomic(path, request.body, { mode: 0o600 });
  // ACT: 当前完整接收最多 1 GB 的导出内容；更大导出需改为流式暂存。
  setTimeout(() => { void rm(path, { force: true }).catch(console.error); }, 30 * 60 * 1000).unref();
  response.json({ url: `/api/mobile/exports/${id}` });
});
app.route("/api/mobile/exports/:id")
  .all((request, response, next) => {
    if (!exportId.test(request.params.id)) return void response.sendStatus(400);
    next();
  })
  .get((request, response, next) => {
    response.type("application/octet-stream").sendFile(resolve(exportDirectory, request.params.id), error => {
      if (error) next(error);
    });
  })
  .delete(async (request, response) => {
    await rm(resolve(exportDirectory, request.params.id), { force: true });
    response.sendStatus(204);
  });
app.use("/api/connection", connection.router);

let toonflow: express.Express | undefined;
let stopAutomations: (() => Promise<void>) | undefined;
if (connection.proxy) {
  app.use(connection.proxy);
} else {
  const { createApp } = await import("@toonflow/server/app");
  toonflow = await createApp({
    webRoot: resolve(resources, "web"),
    appVersion: config.app.version,
    dataDirectory: directory,
    toolsRoot: resolve(resources, "tools"),
    nodesRoot: resolve(resources, "nodes"),
    extRoot: resolve(resources, "ext"),
    skillsRoot: resolve(resources, "skills"),
    pluginRevision: fromSource ? undefined : (await readFile(resolve(resources, "revision.txt"), "utf8")).trim(),
  });
  app.use(toonflow);
}
app.use((error: Error & { status?: number }, _request: express.Request, response: express.Response, next: express.NextFunction) => {
  if (response.headersSent) return next(error);
  console.error(error);
  response.status(error.status ?? 500).json({ message: translateError(error) });
});

const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const address = server.address();
if (!address || typeof address === "string") throw new Error("无法获取本地服务端口");
origin = `http://127.0.0.1:${address.port}`;
if (toonflow) {
  const { initializeMcpRuntime } = await import("@toonflow/server/mcp");
  await initializeMcpRuntime(toonflow, origin, resolve(resources, fromSource ? "mcp/stdio.js" : "stdio.js"), undefined, { Cookie: `toonflowMobile=${token}` });
  const automations = await import("@toonflow/server/agent/automations");
  stopAutomations = automations.stopAutomations;
  automations.startAutomations();
}
console.log(`TOONFLOW_MOBILE_URL=${origin}/?token=${token}`);
server.on("error", error => { console.error(error); process.exit(1); });
process.once("SIGTERM", async () => {
  connection.stop();
  await stopAutomations?.();
  server.close(() => process.exit(0));
});
