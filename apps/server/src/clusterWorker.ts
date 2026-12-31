import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// PM2 的 Bun 容器通过 require 加载入口，须先设好进程环境再加载服务端。
// 为两个进程保留独立端口，便于代理把插件、对话的后续控制请求交回原进程。
async function startWorker() {
  const slot = process.env.NODE_APP_INSTANCE;
  const root = process.env.TOONFLOW_DATA_DIR;
  if ((slot !== "0" && slot !== "1") || !root || process.env.TOONFLOW_MODE !== "multiTenant") {
    throw new Error("请使用双进程多租户配置，并指定数据目录");
  }
  const basePort = process.env.TOONFLOW_WORKER_BASE_PORT ?? "24201";
  if (!/^\d{1,5}$/.test(basePort) || Number(basePort) < 1 || Number(basePort) > 65534) {
    throw new Error("TOONFLOW_WORKER_BASE_PORT 必须是 1–65534 之间的整数，下一端口留给第二个进程");
  }
  process.env.TOONFLOW_CLUSTER = "1";
  process.env.TOONFLOW_DATA_DIR = resolve(root, "worker" + slot);
  process.env.TOONFLOW_SERVER_PORT = String(Number(basePort) + Number(slot));
  process.env.TOONFLOW_SERVER_LOOPBACK = "1";
  const entry = process.env.TOONFLOW_SERVER_ENTRY || resolve(import.meta.dirname, "index.js");
  const { startup } = await import(pathToFileURL(resolve(entry)).href);
  await startup;
}

startWorker().catch(error => {
  console.error(error);
  process.exit(1);
});
