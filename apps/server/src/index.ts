import { resolve } from "node:path";
import { createApp } from "./app";
import { readStartup } from "@/utils/multiTenant/startup";
import { siteRuntime } from "@/utils/multiTenant/siteRuntime";
import { version } from "../../../package.json";

const appVersion = process.env.appVersion?.trim() || version;
const startTime = Date.now();
const realPort = Number(process.env.TOONFLOW_SERVER_PORT || 3000);
if (!Number.isInteger(realPort) || realPort < 1 || realPort > 65535) throw new Error("TOONFLOW_SERVER_PORT 必须是 1–65535 之间的整数");
// 源码位于 apps/server/src，生产构建位于 build/server，均从文件位置定位根目录。
const fromSource = import.meta.path.endsWith(".ts");
const appDirectory = resolve(import.meta.dirname, fromSource ? "../../.." : "../..");
const dataDirectory = process.env.TOONFLOW_DATA_DIR ?? resolve(appDirectory, "data");
const webRoot = resolve(appDirectory, "build/web");

async function startServer() {
  const managed = !fromSource && process.env.TOONFLOW_CLUSTER !== "1" && !process.send &&
    (process.argv[2] === "--deploy" || (await readStartup(dataDirectory)).mode === "multiTenant");
  const runtime = managed ? await siteRuntime(dataDirectory, appVersion, appDirectory) : undefined;
  const site = process.argv[2] === "--deploy"
    ? await (await import("@/utils/multiTenant/prepareSite")).prepareSite(dataDirectory, webRoot, process.argv.slice(3))
    : undefined;
  const app = await createApp({
    webRoot,
    appVersion,
    dataDirectory: site?.directory ?? dataDirectory,
    mode: site ? "multiTenant" : undefined,
    toolsRoot: resolve(appDirectory, "build/tools"),
    nodesRoot: resolve(appDirectory, "build/nodes"),
    extRoot: resolve(appDirectory, "build/ext"),
    panelRoot: resolve(appDirectory, "build/panel"),
    // ACT: 暂不安装内置团队，随团队打包一同恢复。
    // agentsRoot: resolve(appDirectory, "build/agents"),
    skillsRoot: resolve(appDirectory, fromSource ? "packages/skills" : "build/skills"),
    // 构建产物按应用版本同步，受管工具、内置节点和面板同时核对构建内容。
    pluginRevision: fromSource ? undefined : appVersion,
  });
  const { initializeMcpRuntime } = await import("./utils/mcp/runtime");
  const { startAutomations, stopAutomations } = await import("./agent/runtime/automations");
  const { startMobileLinkRuntime } = await import("./utils/mobileLink");
  const multiTenant = app.locals.multiTenant as { enabled: boolean; port: number; restarting?: boolean; close?: () => Promise<void>; stopUpdate?: () => Promise<void> };
  const listenPort = multiTenant.enabled ? multiTenant.port : realPort;
  const host = process.env.TOONFLOW_SERVER_LOOPBACK === "1" ? "127.0.0.1" : site?.host;
  const server = app.listen({ port: listenPort, host }, async (error?: Error) => {
    if (error) throw error;
    if (multiTenant.enabled) await runtime?.markStarted();
    // 多租户进程只提供网址访问：不启动 MCP 运行时、设备互联和后台自动化任务。
    if (!multiTenant.enabled) {
      await initializeMcpRuntime(app, `http://127.0.0.1:${listenPort}`, resolve(appDirectory, fromSource ? "packages/mcp/src/stdio.ts" : "build/mcp/stdio.js"));
      await startMobileLinkRuntime(app).catch(error => console.error("设备互联启动失败：", error));
      startAutomations();
    }
    console.log(`[服务启动成功]: ${site?.url ?? `http://localhost:${listenPort}`}${multiTenant.enabled ? "（多租户模式）" : ""}`);
    if (multiTenant.enabled) console.log("[多租户] 成员访问站点根地址，管理后台路径请查看数据目录下 startup.json 的 adminPath");
    console.log(`[启动耗时]: ${(Date.now() - startTime).toFixed(2)}ms`);
  });

  if (runtime && multiTenant.enabled) {
    app.locals.siteRuntime = runtime;
    app.locals.restartSite = async (launch: () => Promise<void>) => {
      // 已停止接收写入并确认没有在途任务，关闭还在等待事件的只读长连接。
      await new Promise<void>(resolve => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
      await multiTenant.close?.();
      await launch();
    };
  }

  let stopping = false;
  async function shutdown() {
    if (stopping) return;
    stopping = true;
    if (multiTenant.close) {
      multiTenant.restarting = true;
      await multiTenant.stopUpdate?.();
      await new Promise<void>(resolve => server.close(() => resolve()));
      await multiTenant.close();
    } else server.close();
    await stopAutomations();
    const { closeBrowsers } = await import("./utils/browser");
    await closeBrowsers();
    process.exit(0);
  }
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

export const startup = startServer();
if (import.meta.main) startup.catch(error => {
  console.error(error);
  process.exit(1);
});
