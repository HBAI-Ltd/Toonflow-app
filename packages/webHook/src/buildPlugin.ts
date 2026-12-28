import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { readFile } from "@toonflow/file";
import { normalizePath, type Plugin } from "vite";
import { nodeBuild } from "./nodeBuild.ts";
import { modelBuild } from "./modelBuild.ts";
import { extBuild } from "./extBuild.ts";
import { panelBuild } from "./panelBuild.ts";
import { singleHtml } from "./singleHtml.ts";

// 单机版只装配浏览器能执行的接口，不解析服务端 router 和 utils 的原生依赖。
export function webHook(): Plugin[] {
  const standalone = process.env.TOONFLOW_SINGLE_HTML === "1";
  let entry: string;
  return [nodeBuild(standalone), modelBuild(), extBuild(), panelBuild(), ...(standalone ? [singleHtml()] : []), {
    name: "toonflowWebHook",
    apply: "build",
    config: () => ({
      define: { "import.meta.env.singleHtml": standalone },
      build: { outDir: standalone ? "../../build/html" : "../../build/browser" },
      resolve: {
        alias: [
          { find: /^express$/, replacement: fileURLToPath(new URL("./expressHook/index.ts", import.meta.url)) },
          { find: /^@toonflow\/file$/, replacement: fileURLToPath(new URL("./fileHook/index.ts", import.meta.url)) },
        ],
      },
    }),
    configResolved(config) {
      entry = normalizePath(resolve(config.root, "src/main.ts"));
    },
    load(id) {
      if (normalizePath(id).endsWith("/components/settings/panels/pluginMarket/ffmpeg.vue")) {
        return readFile(new URL("./ffmpegPanel.vue", import.meta.url), "utf8");
      }
    },
    async buildStart() {
      if (!standalone) this.emitFile({ type: "chunk", fileName: "webWorker.js", id: fileURLToPath(new URL("./worker.ts", import.meta.url)) });
      const icon = await this.resolve("@toonflow/assets/logo.ico", entry);
      if (icon) this.emitFile({ type: "asset", fileName: "favicon.ico", source: await readFile(icon.id) });
    },
    transform(code, id) {
      if (normalizePath(id) === entry) return 'import "@toonflow2/webHook/start";\n' + code;
      if (normalizePath(id).endsWith("/utils/channel/toonflow.ts")) return code.replace('"@/lib/i18n"', '"@toonflow2/webHook/i18n"');
    },
  }];
}
