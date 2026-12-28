import { writeFileSync } from "@toonflow/file";
import { release } from "node:os";
import { resolve } from "node:path";
import { formatWithOptions } from "node:util";
import { getStartupLogPath, startupLog } from "./startupLog";

if (process.platform === "win32") {
  const logPath = resolve("app.log");
  const printError = console.error.bind(console);
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    const print = console[method].bind(console);
    console[method] = (...args: unknown[]) => {
      try {
        writeFileSync(logPath, `[${new Date().toISOString()}] [${method}] ${formatWithOptions({ colors: false }, ...args)}\n`, { flag: "a", mode: 0o600 });
      } catch (error) {
        printError("桌面日志写入失败：", error);
      }
      print(...args);
    };
  }
}

// 在加载桌面依赖前记录启动环境，入口模块本身出错时也有日志可查。
startupLog(`桌面进程启动 ${process.platform} ${release()} ${process.arch} Bun ${process.versions.bun}`);
if (getStartupLogPath()) console.info("启动日志", getStartupLogPath());
try { await import("./index"); }
catch (error) {
  startupLog("桌面入口加载失败", error);
  process.exit(1);
}
