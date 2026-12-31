import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { lstat, mkdir, readFile, readdirSync, writeAtomic, writeFile } from "@toonflow/file";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";
import type { z } from "zod";
import postcss from "../../postcss.config.ts";
import { panelMetadataSchema, panelNameSchema } from "./src/metadata.ts";

export type PanelConfig = Omit<z.input<typeof panelMetadataSchema>, "version" | "readme">;

export function createPanelConfig(config: PanelConfig, configUrl: string) {
  const name = panelNameSchema.parse(config.name);
  // Windows 下 Bun 批量构建可能将工作目录转成小写，用实际目录名校验面板标识。
  const directory = fileURLToPath(new URL(".", configUrl));
  const parent = dirname(directory);
  const folder = basename(directory).toLowerCase();
  const matches = readdirSync(parent).filter(entry => entry.toLowerCase() === folder);
  if (matches.length !== 1 || matches[0] !== name) throw new Error(`面板名称必须与目录名一致：${name}`);
  const root = resolve(parent, name);
  const fileName = `${name}.panel.js`;
  const outDir = fileURLToPath(new URL("../../build/panel", import.meta.url));
  const dataDir = resolve(fileURLToPath(new URL("../../", import.meta.url)), process.env.TOONFLOW_DATA_DIR || "data", "panel");
  let syncToData = process.env.NODE_ENV === "dev";

  return defineConfig({
    root,
    publicDir: false,
    css: { postcss },
    plugins: [
      vue({
        features: {
          componentIdGenerator: (path, source, production, hash) => hash(`panel:${name}/${path}${production ? source : ""}`),
        },
      }),
      {
        name: "panelBundle",
        enforce: "post",
        configResolved(resolved) {
          syncToData ||= Boolean(resolved.build.watch) || resolved.mode === "development";
        },
        async generateBundle(_options, bundle) {
          const chunk = bundle[fileName];
          if (chunk?.type !== "chunk") throw new Error(`未生成面板文件：${fileName}`);
          const packagePath = resolve(root, "package.json");
          const readmePath = resolve(root, "readme.md");
          this.addWatchFile(packagePath);
          this.addWatchFile(readmePath);
          const { version } = JSON.parse(await readFile(packagePath, "utf8"));
          const readme = await readFile(readmePath, "utf8").catch((error: NodeJS.ErrnoException) => {
            if (error.code === "ENOENT") return "";
            throw error;
          });
          const metadata = panelMetadataSchema.parse({ ...config, version, readme });
          let css = "";
          for (const [path, asset] of Object.entries(bundle)) {
            if (path === fileName) continue;
            if (asset.type !== "asset" || !path.endsWith(".css")) throw new Error(`面板包含未内联的资源：${path}`);
            css += typeof asset.source === "string" ? asset.source : new TextDecoder().decode(asset.source);
            delete bundle[path];
          }
          const styleId = JSON.stringify(`toonflowPanel-${name}`);
          const style = css ? `{let style=document.getElementById(${styleId});if(!style){style=document.createElement("style");style.id=${styleId};document.head.appendChild(style)}style.textContent=${JSON.stringify(css)}}\n` : "";
          chunk.code = `/*! toonflowPanel:${JSON.stringify(metadata).replaceAll("/", "\\u002f")} */\n${style}${chunk.code}`;
          if (Buffer.byteLength(chunk.code, "utf8") > 20 * 1024 * 1024) throw new Error(`面板文件不能超过 20 MB：${name}`);
        },
        async writeBundle(_options, bundle) {
          if (!syncToData) return;
          const chunk = bundle[fileName];
          if (chunk?.type !== "chunk") throw new Error(`未生成面板文件：${fileName}`);
          await mkdir(dataDir, { recursive: true });
          if (!(await lstat(dataDir)).isDirectory()) throw new Error("面板目录必须是普通文件夹");
          // dev:plugins 可以先于宿主运行。仅首次同步时启用，监听重构建保留用户的启停选择。
          const path = resolve(dataDir, fileName);
          const removed = await lstat(resolve(dataDir, `${name}.removed`)).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== "ENOENT") throw error;
          });
          if (removed) return;
          try { await writeAtomic(path, chunk.code, { exclusive: true }); }
          catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
            return writeAtomic(path, chunk.code);
          }
          await writeFile(resolve(dataDir, `${name}.enabled`), "", { flag: "wx" }).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== "EEXIST") throw error;
          });
        },
      },
    ],
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      outDir,
      // 各面板共享输出目录，单独构建时保留其他面板。
      emptyOutDir: false,
      assetsInlineLimit: Number.MAX_SAFE_INTEGER,
      cssCodeSplit: false,
      lib: {
        entry: resolve(root, "src/index.vue"),
        name: `toonflowPanels.${name}`,
        formats: ["umd"],
        fileName: () => fileName,
      },
      rolldownOptions: {
        external: ["vue", "@vue/runtime-core", "@vue/runtime-dom", "element-plus"],
        output: {
          exports: "default",
          codeSplitting: false,
          globals: {
            vue: "toonflowPanelHost.vue",
            "@vue/runtime-core": "toonflowPanelHost.vue",
            "@vue/runtime-dom": "toonflowPanelHost.vue",
            "element-plus": "toonflowPanelHost.elementPlus",
          },
        },
      },
    },
  });
}
