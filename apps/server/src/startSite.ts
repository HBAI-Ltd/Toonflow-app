import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// 向导使用独立入口，旧版缺少这个文件时直接失败。复用主包，避免把服务端依赖再打包、加载一次。
process.argv.splice(2, 0, "--deploy");
process.env.NODE_ENV = "production";
const entry = resolve(import.meta.dirname, import.meta.path.endsWith(".ts") ? "index.ts" : "index.js");
try {
  const { startup } = await import(pathToFileURL(entry).href);
  await startup;
} catch (cause) {
  console.error("站点启动失败", cause instanceof Error ? cause.message : "请检查运行环境和站点配置");
  process.exit(1);
}
