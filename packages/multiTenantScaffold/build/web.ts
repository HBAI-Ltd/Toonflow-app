import { resolve } from "node:path";
import { pluginI18n } from "@toonflow/i18n/plugin";
import vue from "@vitejs/plugin-vue";
import { build, normalizePath } from "vite";
import { tenantWebFile } from "../extension";
import postcss from "../../../postcss.config.ts";

const webFields = ["admin", "member", "activate", "maintenance", "shell", "overview", "password", "account"] as const;
type WebFields = Partial<Record<typeof webFields[number], string>>;

const modulesRoot = normalizePath(resolve(import.meta.dirname, "../../multiTenant")).toLowerCase() + "/";
const scaffoldRoot = normalizePath(resolve(import.meta.dirname, "..")).toLowerCase() + "/";

// 构建时提示误引。企业 UMD 与页面同权，部署时仍需审核产物。
function checkWebImport(id: string, root: string) {
  const path = normalizePath(id.split("?")[0]).toLowerCase();
  if (path.startsWith("@/") || /^@toonflow\/(web|server)(\/|$)/.test(path)
    || path.startsWith(normalizePath(resolve(import.meta.dirname, "../../../apps")).toLowerCase() + "/")) {
    throw new Error(`企业页面不能引用宿主内部文件：${id}`);
  }
  if (path.startsWith("@toonflow/multi-tenant-") && !/^@toonflow\/multi-tenant-scaffold\/(?:runtime|admin|member)(?:\/|$)/.test(path)
    || path.startsWith(modulesRoot) && !path.startsWith(normalizePath(root).toLowerCase() + "/")
    || path.startsWith(scaffoldRoot) && !/^(?:runtime\.ts$|admin\/|member\/)/.test(path.slice(scaffoldRoot.length))) {
    throw new Error("企业页面只能引用本模块和脚手架的 runtime、admin、member 页面接口：" + id);
  }
}

/** 将页面入口的默认导出装入同一个 UMD，样式交给宿主在激活时挂载、卸载时撤回。 */
export async function buildTenantWeb(slot: string, root: string, fields: WebFields, options: { plugin?: boolean } = {}): Promise<string> {
  const name = tenantWebFile(slot);
  const imports = Object.entries(fields).map(([key, file]) => {
    if (!webFields.some(field => field === key) || typeof file !== "string" || !file.trim()) throw new Error(`页面入口无效：${key}`);
    return `import ${key} from ${JSON.stringify(normalizePath(resolve(root, file)))};`;
  });
  if (!imports.length) throw new Error(`缺少页面入口：${slot}`);
  const globals = {
    vue: "toonflowTenantHost.vue",
    "@vue/runtime-core": "toonflowTenantHost.vue",
    "@vue/runtime-dom": "toonflowTenantHost.vue",
    "vue-router": "toonflowTenantHost.router",
    "element-plus": "toonflowTenantHost.elementPlus",
    "@toonflow/model-icons": "toonflowTenantHost.modelIcons",
    // 企业包由 pluginI18n 将 @toonflow/i18n/vue 转成自带字典的翻译器。
    [options.plugin ? "toonflow:i18n" : "@toonflow/i18n/vue"]: "toonflowTenantHost.i18n",
  };
  const buildRoot = options.plugin ? resolve(root) : resolve(import.meta.dirname, "../../../apps/web");
  const entry = resolve(buildRoot, "tenantWebEntry.js");
  const result = await build({
    configFile: false,
    root: buildRoot,
    publicDir: false,
    css: { postcss },
    logLevel: "warn",
    plugins: [
      {
        name: "toonflowTenantEntry",
        enforce: "pre",
        resolveId(id, importer) {
          if (normalizePath(id) === normalizePath(entry)) return "\0tenantWebEntry";
          if (options.plugin) checkWebImport(id, buildRoot);
          // UMD 没有静态资源目录，模块自带的图片由 Vite 内联。
          if (/\.(?:svg|png|webp|jpe?g|gif|avif)\?url&no-inline$/i.test(id)) return this.resolve(id.replace(/no-inline$/, "inline"), importer, { skipSelf: true });
        },
        load(id) {
          if (id === "\0tenantWebEntry") return [...imports, `export default { apiVersion: 1, slot: ${JSON.stringify(slot)}, ${Object.keys(fields).join(", ")} };`].join("\n");
          if (options.plugin) checkWebImport(id, buildRoot);
        },
      },
      options.plugin && pluginI18n(resolve(root), { hostFallback: true }),
      vue(options.plugin ? { features: {
        componentIdGenerator: (path, source, production, hash) => hash(`multiTenant:${slot}/${path}${production ? source : ""}`),
      } } : {}),
    ],
    build: {
      write: false,
      emptyOutDir: false,
      cssCodeSplit: false,
      lib: { entry, name: `toonflowTenantModules.${slot}`, formats: ["umd"], fileName: () => name },
      rolldownOptions: {
        external: Object.keys(globals),
        output: { exports: "default", globals, codeSplitting: false },
      },
    },
  });
  const files = (Array.isArray(result) ? result : [result]).flatMap(item => "output" in item ? item.output : []);
  const chunk = files.find(item => item.type === "chunk" && item.isEntry);
  if (chunk?.type !== "chunk") throw new Error(`没有生成 ${name}`);
  const extra = files.filter(item => item !== chunk && !(item.type === "asset" && item.fileName.endsWith(".css")));
  if (extra.length) throw new Error(`多租户页面 ${slot} 必须为单文件，请内联额外资源：${extra.map(item => item.fileName).join(", ")}`);
  const css = files.flatMap(item => item.type === "asset" && item.fileName.endsWith(".css") ? [String(item.source)] : []).join("\n");
  return `${chunk.code}\n;window.toonflowTenantModules.${slot}.css = ${JSON.stringify(css)};\n`;
}
