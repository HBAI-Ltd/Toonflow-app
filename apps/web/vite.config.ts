import { fileURLToPath } from "node:url";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { basename, join } from "node:path";
import { existsSync, readdirSync } from "@toonflow/file";
import { defineConfig, type Plugin } from "vite";
import vue from "@vitejs/plugin-vue";
import components from "unplugin-vue-components/vite";
import { ElementPlusResolver } from "unplugin-vue-components/resolvers";
import rootPackage from "../../package.json" with { type: "json" };
import postcssConfig from "../../postcss.config.ts";
import { i18nPlugin } from "@toonflow/i18n/vite";
import { catalogName, supportedLocales } from "@toonflow/i18n";
import { buildCatalogs } from "@toonflow/i18n/build";

const serverOrigin = `http://127.0.0.1:${process.env.TOONFLOW_SERVER_PORT || 3000}`;
const documentRequest = new AsyncLocalStorage<boolean>();

function languageCatalogs(singleHtml: boolean): Plugin {
  const { keys, values } = buildCatalogs();
  const files = new Map([["locales/keys.json", JSON.stringify(keys)]]);
  for (const { code } of supportedLocales) {
    if (code === "zh-CN" || (singleHtml && code !== "en")) continue;
    if (!values[code]) throw new Error(`缺少语言包 ${code}`);
    files.set(`locales/${catalogName(code)}.json`, JSON.stringify(values[code]));
  }
  const hashes = Object.fromEntries([...files].map(([path, source]) => [path, createHash("sha256").update(source).digest("base64")]));
  return {
    name: "toonflowLanguageCatalogs",
    config: () => ({ define: { toonflowCatalogHashes: JSON.stringify(hashes) } }),
    configureServer(server) {
      server.middlewares.use("/locales", (req, res, next) => {
        const source = files.get("locales" + req.url?.split("?")[0]);
        if (!source) return next();
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(source);
      });
    },
    buildStart() {
      if (this.environment.mode === "dev") return;
      // 单 HTML 构建由 webHook 将这些资源一并压缩进页面，读取路径不变。
      for (const [fileName, source] of files) this.emitFile({ type: "asset", fileName, source });
    },
  };
}

// ElementPlusResolver 注入无扩展名的样式入口，Vite 运行时按完整导入路径匹配排除项。
function elementPlusStyleImports() {
  const directory = fileURLToPath(new URL("./components/", import.meta.resolve("element-plus/es")));
  return readdirSync(directory)
    .filter(name => existsSync(join(directory, name, "style/css.mjs")))
    .map(name => `element-plus/es/components/${name}/style/css`);
}

export default defineConfig(({ command, mode }) => ({
  css: { postcss: postcssConfig },
  define: {
    "import.meta.env.appVersion": JSON.stringify(process.env.appVersion?.trim() || rootPackage.version),
  },
  // 组件代码统一预构建，样式按需直载，避免首次打开懒加载页面时重建依赖缓存。
  optimizeDeps: command === "serve" ? {
    // 显式预构建画布依赖，让开发环境使用安装时应用了连线补丁的同一份 Vue Flow。
    include: ["element-plus/es", "@vue-flow/core"],
    exclude: elementPlusStyleImports(),
  } : undefined,
  server: {
    port: 5273,
    proxy: mode === "browser" ? undefined : {
      "/mcp": { target: serverOrigin, changeOrigin: false },
      "/a2a": { target: serverOrigin, changeOrigin: false },
      "^/(?:[a-f0-9]{32}/)?api/": {
        target: serverOrigin,
        changeOrigin: false,
        configure(proxy) {
          proxy.on("proxyReq", (request, incoming) => {
            request.setHeader("x-toonflow-local-client", ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(incoming.socket.remoteAddress ?? "") ? "1" : "0");
          });
        },
      },
    },
  },
  resolve: {
    alias: [
      { find: "@", replacement: fileURLToPath(new URL("./src", import.meta.url)) },
      { find: /^shiki$/, replacement: fileURLToPath(new URL("./src/lib/shiki.ts", import.meta.url)) },
    ],
  },
  build: {
    outDir: "../../build/web",
    emptyOutDir: true,
  },
  plugins: [
    languageCatalogs(mode === "browser" && process.env.TOONFLOW_SINGLE_HTML === "1"),
    mode !== "browser" && {
      name: "pluginDBHost",
      apply: "serve",
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          const destination = req.headers["sec-fetch-dest"];
          const navigation = destination ? destination === "document" : !!req.headers.accept?.includes("text/html");
          documentRequest.run(navigation, next);
        });
      },
      async transformIndexHtml() {
        if (!documentRequest.getStore()) return;
        const response = await fetch(serverOrigin, {
          method: "HEAD", headers: { Accept: "text/html", "x-toonflow-vite": "1", "sec-fetch-dest": "document" },
          signal: AbortSignal.timeout(3000),
        }).catch(() => undefined);
        const content = response?.headers.get("x-toonflow-plugin-host");
        if (content) return [{ tag: "meta", attrs: { name: "toonflowPluginHost", content }, injectTo: "head-prepend" }];
      },
    },
    mode === "browser" && import("@toonflow2/webHook/build").then(({ webHook }) => webHook()),
    {
      name: "externalDependencySourcemaps",
      apply: "serve",
      enforce: "post",
      transform(code, id) {
        if (this.environment.mode !== "dev" || this.environment.config.consumer !== "client"
          || !this.environment.depsOptimizer?.isOptimizedDepFile(id)) return;
        // ACT: Vite 8 的大型内联映射会卡死 Edge DevTools；复用现有 .map 路由，上游修复后移除。
        return { code: `${code}\n//# sourceMappingURL=${basename(id.split("?")[0])}.map`, map: { mappings: "" } };
      },
    },
    i18nPlugin(),
    vue(),
    components({
      globsExclude: ["src/components/settings/panels/**/*Dialog.vue"],
      // ACT: 声明由开发服务生成，避免 dev 与 build 并行抢写同一源码文件。
      dts: command === "serve" ? "src/types/components.d.ts" : false,
      resolvers: [
        ElementPlusResolver(),
        (name) => {
          if (name.startsWith("Icon")) return { name, from: "@tabler/icons-vue" };
        },
      ],
    }),
  ],
}));
