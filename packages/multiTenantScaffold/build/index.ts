import { isBuiltin } from "node:module";
import { basename, relative, resolve, isAbsolute } from "node:path";
import { mkdir, readFile, readdir, realpath, writeAtomic } from "@toonflow/file";
import { selection, tenantWebFile } from "../extension";
import type { TenantBuild } from "./config";
import { buildTenantWeb } from "./web";
import { createTenantBundle, describePackage, digest, type TenantFiles } from "./package";

export { createMultiTenantConfig, type MultiTenantConfig, type TenantBuild } from "./config";
export { publishTenantModule } from "./package";

// 将模块内的 Express 路由编入同一入口。每个版本拥有自己的 Router，切换后旧路由随实例退出。
async function routeSource(config: TenantBuild) {
  const lines = ['import { Router as createTenantRouter } from "express";', 'export const router = createTenantRouter();'];
  const used = new Set<string>();
  for (const { directory, prefix } of config.routes) {
    const base = resolve(config.root, directory);
    async function walk(folder: string, rel = "") {
      const items = await readdir(folder, { withFileTypes: true });
      for (const item of items.sort((a, b) => a.name.localeCompare(b.name))) {
        const path = resolve(folder, item.name);
        if (item.isSymbolicLink()) throw new Error("模块路由不允许链接：" + path);
        if (item.isDirectory()) { await walk(path, rel + item.name + "/"); continue; }
        if (!item.name.endsWith(".ts") || item.name.endsWith(".d.ts")) continue;
        const tail = (rel + item.name.slice(0, -3)).replace(/(^|\/)index$/, "").replace(/\/$/, "");
        const url = ("/api/multiTenant/" + prefix + (tail ? "/" + tail : ""))
          .replace(/\/\[([a-z][a-zA-Z0-9]*)\](?=\/|$)/g, "/:$1");
        if (!/^(?:\/:?[a-zA-Z0-9]+)+$/.test(url) || used.has(url.toLowerCase())) throw new Error("路由无效或重复：" + url);
        used.add(url.toLowerCase());
        const id = "tenantRoute" + used.size;
        lines.push("import " + id + " from " + JSON.stringify(path) + ";",
          "router.use(" + JSON.stringify(url) + ", " + id + ");");
      }
    }
    await walk(base);
  }
  return lines.join("\n");
}

async function buildServer(config: TenantBuild, file: string) {
  const { root, api } = config;
  const adapter = api === "module";
  const main = resolve(root, file);
  const routes = config.routes.length ? await routeSource(config) : "";
  // 模块接口使用显式 SDK 注入，轻量事件工厂保持不依赖 require。
  const result = await Bun.build({
    entrypoints: [main], target: adapter ? "node" : "browser",
    external: adapter ? ["express", "@toonflow/file", "@toonflow/multi-tenant-scaffold", "zod"] : [], format: "cjs", packages: "bundle", splitting: false,
    plugins: [{
      name: "tenantBoundary",
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path }) => {
          if (adapter && (isBuiltin(path) || path.startsWith("@toonflow/multi-tenant-scaffold/host/") ||
              ["express", "@toonflow/file", "@toonflow/multi-tenant-scaffold", "zod"].includes(path))) return { path, external: true };
          if (isBuiltin(path) || path.startsWith("bun:") || path.startsWith("@/") ||
              /^@toonflow\/(web|server|multi-tenant-)/.test(path) && path !== "@toonflow/multi-tenant-scaffold/runtime") {
            throw new Error("独立服务包不支持该宿主依赖：" + path);
          }
        });
        builder.onLoad({ filter: /[\\/](apps[\\/](web|server)|packages[\\/]multiTenant(?:Scaffold)?)[\\/]/ }, async ({ path }) => {
          if (routes && resolve(path) === main) return { loader: "ts", contents: await readFile(main, "utf8") + "\n" + routes };
          const entry = relative(root, path);
          const framework = relative(resolve(import.meta.dirname, ".."), path).replaceAll("\\", "/");
          if ((entry.startsWith("..") || isAbsolute(entry)) && !["runtime.ts", "member/ui.ts"].includes(framework)) {
            throw new Error("不可直接打包宿主或其他模块源码：" + path);
          }
        });
      },
    }],
  });
  if (!result.success || result.outputs.length !== 1) throw new AggregateError(result.logs, "服务端必须构建为单文件");
  const body = await result.outputs[0]!.text();
  // Bun 将 ES 默认导出包装成 CommonJS 命名空间。
  return adapter ? body : body + "\nmodule.exports = module.exports.default;\n";
}

export async function buildTenantModule(config: TenantBuild, options: { outDir?: string } = {}) {
  const { root, name, entries, displayName, packageId } = config;
  const version = config.version ?? selection.shape.version.parse(JSON.parse(await readFile(resolve(root, "package.json"), "utf8")).version);
  const base = await realpath(root);
  for (const file of [...Object.values(entries), ...config.routes.map(item => item.directory)]) {
    if (!file) continue;
    const local = relative(base, await realpath(resolve(root, file)));
    if (isAbsolute(local) || local.startsWith("..")) throw new Error("模块入口超出当前目录");
  }
  const { server, ...pages } = entries;
  const { api, description, provides, priority, disableNotice, roles, memberUi, paths, posts, events } = config;
  const info = { api, description, provides, priority, disableNotice, displayName };
  const access = { roles, memberUi, paths, posts, events };
  const id = { slot: name, packageId, version, dataVersion: config.dataVersion };
  const files: TenantFiles = {};
  const fields = Object.fromEntries(Object.entries(pages).filter(([, file]) => file));
  if (Object.keys(fields).length) files.web = await buildTenantWeb(name, root, fields, { plugin: true });
  if (server) files.server = await buildServer(config, server);
  const local = basename(resolve(root));
  const directory = resolve(options.outDir ?? resolve(root, "../../../build/multiTenantDev", local === name ? "" : local, name));
  const metadata = {
    slot: name, displayName, packageId, version, hostApi: 1,
    web: files.web && digest(files.web), server: files.server && digest(files.server),
  };
  const { manifest } = describePackage(id, files, info, access);
  await mkdir(directory, { recursive: true });
  const file = resolve(directory, tenantWebFile(name));
  await writeAtomic(file, createTenantBundle(manifest, files));
  return { directory, file, files, metadata, info, id, access };
}
