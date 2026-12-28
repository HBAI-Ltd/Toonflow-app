import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { mkdir, readdir, readFile, rm, writeAtomic } from "@toonflow/file";
import { withBackground } from "./src/iconBackground.ts";

const library = dirname(createRequire(import.meta.url).resolve("@lobehub/icons-static-svg/package.json"));
const iconDir = join(library, "icons");
const localDir = join(import.meta.dirname, "src/icons");
const output = join(import.meta.dirname, "dist");

// 只保留图形。同一品牌有彩色版时，优先使用彩色版。
const icons = new Map<string, string>();
for (const file of await readdir(iconDir)) {
  const match = /^([a-z0-9]+)(-color)?\.svg$/.exec(file);
  if (match && (match[2] || !icons.has(match[1]))) icons.set(match[1], join(iconDir, file));
}
// 模型图形取自 https://github.com/SandAI-org/MAGI-1/blob/0fcefdef8ce2df37a3b8890979433c06eb003328/figures/logo_black.png
if (!icons.has("magi")) icons.set("magi", join(localDir, "magi.png"));

async function saveIcon(path: string, svg: string, monochrome: boolean) {
  const source = withBackground(svg, monochrome);
  // 避免其他构建触发正在运行的开发页面整批刷新。
  const previous = await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (previous !== source) await writeAtomic(path, source);
}

const stale = new Set<string>();
for (const folder of ["color", "monochrome"]) {
  const directory = join(output, folder);
  await mkdir(directory, { recursive: true });
  for (const file of await readdir(directory)) {
    if (file.endsWith(".svg")) stale.add(join(directory, file));
  }
}

for (const [name, path] of icons) {
  const monochrome = !path.endsWith("-color.svg");
  const target = join(output, monochrome ? "monochrome" : "color", name + ".svg");
  const svg = path.endsWith(".png")
    ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><image href="data:image/png;base64,${(await readFile(path)).toString("base64")}" width="24" height="24"/></svg>`
    : await readFile(path, "utf8");
  await saveIcon(target, svg, monochrome);
  stale.delete(target);
}
await saveIcon(join(output, "fallback.svg"), await readFile(join(localDir, "fallback.svg"), "utf8"), false);
// 依赖升级移除品牌或切换版本时，防止 glob 继续匹配旧产物。
for (const path of stale) await rm(path, { force: true });
