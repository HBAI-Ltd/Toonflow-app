import { once } from "node:events";
import type { Server } from "node:http";
import { isAbsolute, resolve } from "node:path";
import { createInterface } from "node:readline";

export function prepareIosHost() {
  // Eliza 也会从启动参数传入应用支持目录，嵌入式 Bun 可能读不到宿主稍后设置的环境变量。
  const supportIndex = process.argv.indexOf("--eliza-ios-app-support-dir", 2);
  const eliza = supportIndex >= 0 || process.env.ELIZA_IOS_BRIDGE_TRANSPORT === "bun-host-ipc";
  if (!eliza && process.env.ELIZA_MOBILE_PLATFORM !== "ios" && process.env.TOONFLOW_PLATFORM !== "ios") return;
  process.env.TOONFLOW_PLATFORM = "ios";
  const support = supportIndex >= 0 ? process.argv[supportIndex + 1] : process.env.ELIZA_IOS_APP_SUPPORT_DIR;
  const dataDirectory = process.env.TOONFLOW_MOBILE_DATA_DIR || (support && isAbsolute(support) ? resolve(support, "data") : "");
  if (!isAbsolute(dataDirectory)) throw new Error("iOS 需要提供可写的应用数据目录");
  return {
    dataDirectory,
    async ready(url: string, server: Server) {
      if (eliza) return reportMobileUrl(url);
      console.log(`TOONFLOW_MOBILE_URL=${url}`);
      // One 在专用线程等待入口完成时会轮询网络 I/O，入口返回后只处理已就绪的任务。
      if (process.env.TOONFLOW_MOBILE_RESOURCES) await once(server, "close");
    },
  };
}

// ACT: 原生宿主会记录 ready 之前的输出，带令牌的地址只响应宿主管道里的 mobileUrl 请求。
function reportMobileUrl(url: string) {
  const input = createInterface({ input: process.stdin, terminal: false });
  input.on("line", line => {
    let request: { id?: number; method?: string } | null;
    try { request = JSON.parse(line); }
    catch { return; }
    if (!request || !Number.isSafeInteger(request.id)) return;
    const { id, method } = request;
    const reply = method === "mobileUrl" ? { id, ok: true, result: { url } } : { id, ok: false, error: "未知的原生请求" };
    process.stdout.write(JSON.stringify(reply) + "\n");
  });
  process.stdout.write(JSON.stringify({ type: "ready", ok: true }) + "\n");
}
