import type { Plugin } from "vite";
import { transformSource } from "./transform.ts";

// 宿主直接导入的界面，仅处理这些源码，不扫描插件元数据和配置。
export const hostPanelFiles = [
  "packages/ext/md/src/index.vue",
  "packages/ext/md/src/markdownContent.ts",
  "packages/tools/browser/src/browserPanel.vue",
];

export function i18nPlugin(): Plugin {
  return {
    name: "toonflowI18n",
    enforce: "pre",
    transform(source, id) {
      const path = id.replaceAll("\\", "/");
      if (!/\/(?:apps\/web\/src|packages\/providers\/ui)\//.test(path) && !hostPanelFiles.some(file => path.endsWith(`/${file}`))) return;
      return transformSource(source, path);
    },
  };
}
