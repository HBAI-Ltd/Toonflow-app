import { mkdir, readFileSync, writeAtomic } from "@toonflow/file";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { catalogName, supportedLocales, type Locale } from "./index.ts";

export function buildCatalogs() {
  const directory = fileURLToPath(new URL("./locales/", import.meta.url));
  const catalogs = new Map<Locale, Record<string, string>>();
  const allKeys = new Set<string>();
  for (const { code } of supportedLocales) {
    if (code === "zh-CN") continue;
    const catalog = JSON.parse(readFileSync(resolve(directory, catalogName(code) + ".json"), "utf8"));
    if (!catalog || typeof catalog !== "object" || Array.isArray(catalog)) throw new Error(`语言词典无效：${code}`);
    for (const [key, value] of Object.entries(catalog)) {
      if (typeof value !== "string") throw new Error(`译文无效：${code} ${key}`);
      allKeys.add(key);
    }
    catalogs.set(code, catalog);
  }
  const keys = [...allKeys].sort();
  const values: Partial<Record<Locale, (string | null)[]>> = {};
  for (const [locale, catalog] of catalogs) {
    values[locale] = keys.map(key => Object.hasOwn(catalog, key) ? catalog[key] : null);
  }
  return { keys, values };
}

export async function writeCatalogs(directory: string) {
  const { keys, values } = buildCatalogs();
  await mkdir(directory, { recursive: true });
  const save = (name: string, data: unknown) => writeAtomic(resolve(directory, name + ".json"), JSON.stringify(data), { mode: 0o644 });
  await save("keys", keys);
  for (const { code } of supportedLocales) {
    if (values[code]) await save(catalogName(code), values[code]);
  }
}
