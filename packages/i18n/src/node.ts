import { readFileSync } from "@toonflow/file";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { catalogName, installCatalog, setCatalogLoader } from "./index.ts";

// 译文在请求上下文中同步使用。仅首次遇到该语言时读取本机资源，不切换进程语言。
export function useFileCatalogs(directory: string) {
  const source = import.meta.url.endsWith(".ts");
  const root = source ? fileURLToPath(new URL("./locales/", import.meta.url)) : directory;
  const read = (name: string) => JSON.parse(readFileSync(resolve(root, name + ".json"), "utf8"));
  let keys: unknown;
  setCatalogLoader(locale => {
    try {
      const data = read(catalogName(locale));
      if (source) installCatalog(locale, Object.keys(data), Object.values(data));
      else installCatalog(locale, keys ??= read("keys"), data);
    } catch (error) {
      // ACT: 安装资源损坏时本进程回退原文，避免错误处理中反复读盘。
      console.error(`读取语言词典失败：${locale}`, error);
      installCatalog(locale, [], []);
    }
  });
}
