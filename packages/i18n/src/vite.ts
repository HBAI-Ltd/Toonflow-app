import { resolve } from "node:path";
import type { Plugin } from "vite";
import { readFile } from "@toonflow/file";
import { transformSource } from "./transform.ts";

const catalogFiles = {
  "zh-TW": "zhTw", en: "en", ja: "ja", ru: "ru", vi: "vi", th: "th", ko: "ko", hi: "hi",
  id: "id", ms: "ms", fil: "fil", bn: "bn", ur: "ur", ta: "ta", te: "te", mr: "mr",
  pa: "pa", ar: "ar", fa: "fa", tr: "tr", pt: "pt",
};

/** 提取 ICU 简单参数与 plural/select 参数编号；同一参数可以重复使用。 */
function placeholderIds(text: string): string {
  return [...new Set([...text.matchAll(/\{(\d+)(?=\s*[,}])/g)].map(match => match[1]))].sort().join(",");
}

async function validateCatalogs() {
  const directory = resolve(import.meta.dirname, "locales");
  const source = JSON.parse(await readFile(resolve(directory, "zhCn.json"), "utf8")) as Record<string, string>;
  const ids = Object.keys(source);
  return Promise.all(Object.entries(catalogFiles).map(async ([locale, file]) => {
    const catalog = JSON.parse(await readFile(resolve(directory, `${file}.json`), "utf8")) as Record<string, string>;
    const missing = ids.filter(id => typeof catalog[id] !== "string" || !catalog[id].trim());
    const placeholderMismatch = ids.filter(id =>
      typeof catalog[id] === "string" && catalog[id].trim() && placeholderIds(catalog[id]) !== placeholderIds(id));
    return { locale, missing, placeholderMismatch };
  }));
}

export function i18nPlugin(): Plugin {
  let isBuild = false;
  return {
    name: "toonflowI18n",
    enforce: "pre",
    configResolved(config) {
      isBuild = config.command === "build";
    },
    async buildStart() {
      if (!isBuild) return;
      // M7: 22 语言文案完整性门禁，新功能未同步译文时直接终止构建。
      const failures = (await validateCatalogs()).filter(item => item.missing.length || item.placeholderMismatch.length);
      if (!failures.length) return;
      const detail = failures.map(item => {
        const parts = [`缺失 ${item.missing.length} 条`];
        if (item.missing.length) parts.push(`如「${item.missing[0]}」`);
        if (item.placeholderMismatch.length) parts.push(`占位符不一致 ${item.placeholderMismatch.length} 条`);
        return `${item.locale} ${parts.join("，")}`;
      }).join("；");
      this.error(`I18N_MISSING：22 语言文案不完整 —— ${detail}`);
    },
    transform(source, id) {
      const path = id.replaceAll("\\", "/");
      if (!/\/(?:apps\/web\/src|packages\/providerWeb)\//.test(path)) return;
      return transformSource(source, path);
    },
  };
}
