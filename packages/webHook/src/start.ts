import "./browser";
import axios from "axios";
import { listen } from "./expressHook";

// 首次打开也要等 Worker 接管当前页面，避免会话请求先发往静态站点。
async function start() {
  if (import.meta.env.singleHtml) {
    axios.defaults.adapter = "fetch";
    await import("./singlePage");
    return;
  }
  if (!isSecureContext || !navigator.serviceWorker) throw new Error("请通过 HTTPS 或 localhost 打开纯前端版。");
  const workers = navigator.serviceWorker;
  const url = new URL("/webWorker.js", location.origin);
  const registration = await workers.register(url, { type: "module", updateViaCache: "none" });
  // 脚本地址固定，升级时旧 Worker 仍会接管页面。等本次检查得到的版本生效再请求接口。
  if (workers.controller && !registration.installing && !registration.waiting) await registration.update();
  const current = registration.installing ?? registration.waiting ?? registration.active;
  if (current && workers.controller === current) return;
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      workers.removeEventListener("controllerchange", ready);
      reject(new Error("浏览器未能启动本地文件服务，请刷新页面后重试。"));
    }, 15000);
    function ready() {
      if (!workers.controller || workers.controller !== current) return;
      clearTimeout(timeout);
      workers.removeEventListener("controllerchange", ready);
      resolve();
    }
    // 首次安装只刷新发起注册的页面，不接管同源已打开的服务端页面。
    if (!workers.controller) {
      void workers.ready.then(() => location.reload());
      return;
    }
    workers.addEventListener("controllerchange", ready);
    ready();
  });
}

try {
  await start();
  // 目录授权、安装确认和长任务需要当前页面。其余请求由 Service Worker 处理。
  const pageRoutes = new Set([
    "/api/workspaces/selectDirectory", "/api/nodes/install", "/api/panels/install", "/api/events",
    "/api/ffmpeg/execute",
    "/api/localModels/status", "/api/localModels/download", "/api/localModels/importFile", "/api/localModels/run",
    "/api/localModels/processImage", "/api/localModels/processAudio", "/api/localModels/processVideo",
    "/api/localModels/previewSubtitles",
    "/api/ai/generate", "/api/ai/media/generate", "/api/ai/media/price",
    "/api/ai/media/tasks/status", "/api/ai/media/tasks/cancel",
  ]);
  listen(async request => (await import("./page")).dispatch(request), pageRoutes);
  axios.interceptors.request.use(config => {
    if (config.url && pageRoutes.has(config.url)) config.adapter = "fetch";
    return config;
  }, undefined, { synchronous: true });
} catch (cause) {
  const app = document.getElementById("app");
  if (app) app.textContent = cause instanceof Error ? cause.message : "无法启动纯前端版";
  throw cause;
}
