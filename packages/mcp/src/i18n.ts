import { fileURLToPath } from "node:url";
import { useFileCatalogs } from "@toonflow/i18n/node";

declare const mcpCatalogPath: string;

export function useMcpCatalogs() {
  // 移动端直接构建 stdio 入口，web 和 stdio.js 位于同一资源目录。
  const path = typeof mcpCatalogPath === "string" ? mcpCatalogPath : "./web/locales/";
  useFileCatalogs(fileURLToPath(new URL(path, import.meta.url)));
}
