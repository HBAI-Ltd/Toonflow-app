import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createServer as createHttpsServer } from "node:https";
import { createApp } from "./app";
import config from "../../../electrobun.config";

const startTime = Date.now();
const realPort = Number(process.env.TOONFLOW_SERVER_PORT || 3000);
if (!Number.isInteger(realPort) || realPort < 1 || realPort > 65535) throw new Error("TOONFLOW_SERVER_PORT 必须是 1–65535 之间的整数");
// 源码位于 apps/server/src，生产构建位于 build/server，均从文件位置定位根目录。
const fromSource = import.meta.path.endsWith(".ts");
const appDirectory = resolve(import.meta.dirname, fromSource ? "../../.." : "../..");
const dataDirectory = process.env.TOONFLOW_DATA_DIR ?? resolve(appDirectory, "data");
const app = await createApp({
  webRoot: resolve(appDirectory, "build/web"),
  appVersion: config.app.version,
  dataDirectory,
  toolsRoot: resolve(appDirectory, "build/tools"),
  nodesRoot: resolve(appDirectory, "build/nodes"),
  extRoot: resolve(appDirectory, "build/ext"),
  // ACT: 暂不安装内置团队，随团队打包一同恢复。
  // agentsRoot: resolve(appDirectory, "build/agents"),
  skillsRoot: resolve(appDirectory, fromSource ? "packages/skills" : "build/skills"),
});
const { initializeMcpRuntime } = await import("./utils/mcp/runtime");
const { startMobileLinkRuntime } = await import("./utils/mobileLink");
const { startMultiTenantRuntime } = await import("./utils/multiTenant");
await startMultiTenantRuntime(app);
app.listen(realPort, async (error?: Error) => {
  if (error) throw error;
  await initializeMcpRuntime(app, `http://127.0.0.1:${realPort}`, resolve(appDirectory, fromSource ? "packages/mcp/src/stdio.ts" : "build/mcp/stdio.js"));
  await startMobileLinkRuntime(app).catch(error => console.error("设备互联启动失败：", error));
  const { getRuntimePlatform } = await import("./lib/platform");
  const platform = getRuntimePlatform();
  const hostKind = platform.desktop ? "desktop" : platform.mobile ? "mobile" : "server";
  console.log(`[运行宿主]: ${hostKind}`);
  console.log(`[运行模式]: ${platform.development ? "development" : "production"}`);
  console.log(`[数据目录]: ${resolve(dataDirectory)}`);
  if (platform.development) {
    console.log(`[访问入口]: 开发双进程，页面 http://localhost:5173，接口 http://localhost:${realPort}`);
    console.log(`[代理目标]: http://127.0.0.1:${realPort}`);
  } else {
    console.log(`[访问入口]: 生产单端口 http://localhost:${realPort}（不依赖 5173）`);
  }
  console.log(`[服务启动成功]: http://localhost:${realPort}`);
  console.log(`[启动耗时]: ${(Date.now() - startTime).toFixed(2)}ms`);
});

// 本地 HTTPS：默认读取数据目录下的自签证书，HTTP 监听保留给本机内部调用。
const httpsCertFile = process.env.TOONFLOW_HTTPS_CERT ?? resolve(dataDirectory, "certs/toonflow.crt");
const httpsKeyFile = process.env.TOONFLOW_HTTPS_KEY ?? resolve(dataDirectory, "certs/toonflow.key");
if (existsSync(httpsCertFile) && existsSync(httpsKeyFile)) {
  const httpsPort = Number(process.env.TOONFLOW_HTTPS_PORT || 3443);
  if (!Number.isInteger(httpsPort) || httpsPort < 1 || httpsPort > 65535) throw new Error("TOONFLOW_HTTPS_PORT 必须是 1–65535 之间的整数");
  createHttpsServer({ cert: readFileSync(httpsCertFile), key: readFileSync(httpsKeyFile) }, app).listen(httpsPort, () => {
    console.log(`[HTTPS 入口]: https://localhost:${httpsPort}`);
  });
}
