import { $ } from "bun";
import { existsSync, readdir } from "@toonflow/file";
import { resolve } from "node:path";

const projectDir = resolve(import.meta.dirname, "..");
// 单文件版本由 webHook 在内存中构建裁剪语言包后的节点。
const groups = process.env.TOONFLOW_SINGLE_HTML === "1" ? ["ext", "panel"] : ["nodes", "ext", "panel"];

// ACT: Bun 1.4.5 在 Linux 上用 --filter 构建这些工作区会报 FileNotFound，按实际目录执行。
for (const group of groups) {
  const directory = resolve(projectDir, "packages", group);
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const pluginDir = resolve(directory, entry.name);
    if (!entry.isDirectory() || !existsSync(resolve(pluginDir, "package.json"))) continue;
    await $`${process.execPath} run build`.cwd(pluginDir).env({ ...process.env, NODE_ENV: "production" });
  }
}

await $`${process.execPath} run build:browser`.cwd(resolve(projectDir, "apps/web"));
