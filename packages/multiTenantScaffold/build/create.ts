import { resolve, dirname } from "node:path";
import { mkdir, writeAtomic, readdir } from "@toonflow/file";
import { z } from "zod";
import { discoverModules } from "./workspace";
import { moduleName } from "./config";
import { starterFiles } from "./starter";

const [value, template = "full", ...extra] = process.argv.slice(2);
if (!value || extra.length) throw new Error("用法：bun run create:multiTenant <小驼峰模块名> [full|member|admin|server]");
const name = moduleName.parse(value);
const kind = z.enum(["full", "admin", "member", "server"]).parse(template);
const base = resolve(import.meta.dirname, "../../multiTenant");
const destination = resolve(base, name);
if ((await readdir(base)).some(item => item.toLowerCase() === name.toLowerCase())) throw new Error("同名模块已存在，不会覆盖：" + name);

const duplicate = (await discoverModules()).find(item => item.name.toLowerCase() === name.toLowerCase());
if (duplicate) throw new Error("已有同名槽位 " + duplicate.name + "，请使用独立的工作区名：" + duplicate.root);

const admin = kind === "full" || kind === "admin";
const member = kind === "full" || kind === "member";
const server = kind === "full" || kind === "server";
const web = admin || member;
const entries = {
  admin: admin ? "src/admin/index.ts" : undefined,
  member: member ? "src/member/index.ts" : undefined,
  server: server ? "src/server/index.ts" : undefined,
};
const config = {
  name, displayName: name, packageId: "custom." + name, entries,
  roles: kind === "admin" ? ["admin"] : kind === "member" ? ["user"] : ["admin", "user"],
  paths: server ? ["/api/multitenant/" + name.toLowerCase() + "/extensions/status"] : undefined,
  events: server ? [{ name: "project.create", mode: "observe", order: 100 }] : undefined,
  memberUi: member ? { points: ["home.menu", "settings.panel"], actions: [] } : undefined,
};
const command = (mode: string) => "bun ../../multiTenantScaffold/build/cli.ts " + mode + " " + name + ":" + name;
const info = {
  name: "@toonflow/multi-tenant-" + name.toLowerCase(), version: "0.1.0", private: true, type: "module",
  exports: Object.fromEntries(Object.entries(entries).filter(([, file]) => file).map(([key, file]) => ["./" + key, "./" + file])),
  scripts: {
    dev: command("dev"), build: command("build"), package: command("package"),
    typecheck: web ? "tsc && vue-tsc --noEmit -p tsconfig.web.json" : "tsc",
  },
  dependencies: {
    "@toonflow/multi-tenant-scaffold": "workspace:*",
    ...(admin ? { "@tabler/icons-vue": "^3.46.0" } : {}),
    ...(web ? { "@toonflow/i18n": "workspace:*" } : {}),
  },
  peerDependencies: web ? { vue: "^3.5.42", "element-plus": "^2.14.5" } : undefined,
  devDependencies: { typescript: "~6.0.3", ...(web ? { "vue-tsc": "^3.3.11", vite: "^8.2.2" } : {}) },
};
const json = (item: unknown) => JSON.stringify(item, null, 2);
const files = starterFiles(name, kind);
files["package.json"] = json(info);
files["multiTenantConfig.ts"] = 'import { createMultiTenantConfig } from "@toonflow/multi-tenant-scaffold/build";\n\n' +
  "export default createMultiTenantConfig(" + json(config) + ", import.meta.url);";
files["tsconfig.json"] = json({
  extends: "../../../tsconfig.base.json", include: ["multiTenantConfig.ts", ...(server ? ["src/server/**/*.ts"] : [])],
});
if (web) files["tsconfig.web.json"] = json({
  extends: "../../../tsconfig.base.json",
  compilerOptions: { lib: ["ESNext", "DOM", "DOM.Iterable"], types: ["vite/client"], resolveJsonModule: true },
  include: ["src/**/*.ts", "src/**/*.vue"], exclude: ["src/server"],
});
files["readme.md"] = [
  "# " + name, "", "模板类型为 " + kind + "。在仓库根目录安装工作区依赖后，在当前目录执行以下命令。", "",
  "- `bun run dev` 监听源码，生成本地开发产物。",
  "- `bun run typecheck` 检查当前包。",
  "- `bun run build` 单独构建。",
  "- `bun run package --scope demoA` 生成示例站点的版本包和审批草案。正式使用时请替换企业范围。",
  "", "入口与权限在 `multiTenantConfig.ts`，版本在 `package.json`。发布新版本前请更新版本号。",
  "详见[脚手架说明](../../multiTenantScaffold/readme.md)。",
].join("\n");

// 同名并发创建时，只有首次 mkdir 成功的进程可以写文件。
await mkdir(destination);
for (const [file, source] of Object.entries(files)) {
  const target = resolve(destination, file);
  await mkdir(dirname(target), { recursive: true });
  await writeAtomic(target, source.trimEnd() + "\n", { exclusive: true });
}
console.log("已创建 packages/multiTenant/" + name + "。请在仓库根目录执行 bun install，再运行 bun run build:multiTenant " + name);
