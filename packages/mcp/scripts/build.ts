import { cp, mkdir, rm, writeAtomic } from "@toonflow/file";
import { writeCatalogs } from "@toonflow/i18n/build";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

const packageRoot = resolve(import.meta.dir, "..");
const { values: { host } } = parseArgs({ options: { host: { type: "string" } } });
if (host !== undefined && host !== "desktop" && host !== "server") throw new Error("MCP 构建宿主无效");
const output = resolve(packageRoot, host === "desktop" ? "../../build/desktop/mcp" : "../../build/mcp");
const locales = host === "desktop" ? "../views/mainview/locales/" : host === "server" ? "../web/locales/" : "./locales/";
const result = await Bun.build({
  entrypoints: [resolve(packageRoot, "src/index.ts"), resolve(packageRoot, "src/stdio.ts")],
  outdir: output,
  target: "node",
  format: "esm",
  define: { mcpCatalogPath: JSON.stringify(locales) },
  external: ["express"],
  minify: true,
});
if (!result.success) throw new AggregateError(result.logs, "MCP 构建失败");
await mkdir(output, { recursive: true });
const catalogDirectory = resolve(output, "locales");
// 宿主发行包共用 Web 资源，单独发布 MCP 时带上可独立读取的词典。
if (host) await rm(catalogDirectory, { recursive: true, force: true });
else await writeCatalogs(catalogDirectory);
await cp(resolve(packageRoot, "skills"), resolve(output, "skills"), { recursive: true });
await cp(resolve(packageRoot, "README.md"), resolve(output, "README.md"));
await cp(resolve(packageRoot, "src/skill.d.ts"), resolve(output, "skill.d.ts"));
await writeAtomic(resolve(output, "package.json"), JSON.stringify({
  name: "@toonflow/mcp",
  version: "0.0.0",
  type: "module",
  exports: { ".": "./index.js", "./skill": { types: "./skill.d.ts", default: "./skills/toonflow/SKILL.md" } },
  bin: { "toonflow-mcp": "./stdio.js" },
  peerDependencies: { express: "^5.2.1" },
}, null, 2), { mode: 0o644 });
console.log(`MCP 已构建到 ${output}`);
