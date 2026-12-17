import { buildDistribution } from "@toonflow/multi-tenant-scaffold/build/workspace";
import { hostExtensions as extensions, serverEntries as entries } from "./hostArtifacts";
import { resolve } from "node:path";
import { mkdir, writeAtomic } from "@toonflow/file";

// 业务实现随模块打包。宿主单例（当前请求、文件挂载、数据库连接和驱动）由同一个 SDK 注入。
const root = resolve(import.meta.dirname, "../src/utils/multiTenant");
const output = resolve(import.meta.dirname, "../../../build/multiTenant");
const targets = process.argv.slice(2).filter(name => name !== "--host");
await mkdir(output, { recursive: true });
for (const slot of targets.length ? targets : entries) {
  if (!entries.includes(slot)) throw new Error(`未知模块 ${slot}`);
  const result = await Bun.build({
    entrypoints: [resolve(root, extensions.includes(slot) ? "extensions" : ".", slot === "identity" ? "accounts.ts" : slot + ".ts")], format: "cjs", target: "node",
    external: ["@toonflow/multi-tenant-scaffold", "@toonflow/file", "zod"],
    plugins: [{
      name: "tenantHost",
      setup(builder) {
        builder.onResolve({ filter: /^(@\/|\.\/(accounts|control|mode|modules|registry)$)/ }, args => {
          if (args.path.startsWith("@/") || args.importer.startsWith(root)) return { path: args.path, external: true };
        });
      },
    }],
  });
  if (!result.success || !result.outputs[0]) throw new AggregateError(result.logs, "无法构建模块 " + slot);
  const body = await result.outputs[0].text();
  if (/import\(["']@\//.test(body)) throw new Error("服务端模块须通过宿主接口获取依赖 " + slot);
  // CommonJS 入口仅在 Bun 端加载。按实例执行，避免打包器在不同版本间复用顶层业务状态。
  const source = `module.exports = function createModule({ imports }) {
  const native = require;
  const module = { exports: {} };
  (function (module, exports, require) {
${body}
  })(module, module.exports, name => {
    if (Object.hasOwn(imports, name)) return imports[name];
    if (name.startsWith("node:")) return native(name);
    throw new Error("未声明的宿主接口 " + name);
  });
  return module.exports;
};\n`;
  await writeAtomic(resolve(output, slot + ".server.umd.cjs"), source);
  console.log("[multiTenant]", slot);
}

if (!process.argv.slice(2).length) {
  process.chdir(resolve(import.meta.dirname, "../../.."));
  await buildDistribution(output);
}
