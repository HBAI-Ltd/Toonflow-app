import { createHash } from "node:crypto";
import { existsSync, readFile, readdir } from "@toonflow/file";
import type { Plugin } from "vite";

export function extBuild(): Plugin {
  return {
    name: "toonflowBrowserExtensions",
    apply: "build",
    async buildStart() {
      const directory = new URL("../../../build/ext/", import.meta.url);
      const extensions = [];
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        const name = entry.isFile() && /^([a-z][a-zA-Z0-9]{0,91})\.ext\.js$/.exec(entry.name)?.[1];
        if (!name || !existsSync(new URL(`../../ext/${name}/package.json`, import.meta.url))) continue;
        const source = await readFile(new URL(entry.name, directory));
        const header = /^\/\*! toonflowExt:([^\r\n]*) \*\/$/.exec(source.toString("utf8", 0, source.indexOf(10)).trimEnd())?.[1];
        const metadata = header && JSON.parse(header);
        if (metadata?.id !== `ext-${name}`) throw new Error(`文件扩展声明无效，请重新构建：${entry.name}`);
        if (metadata.localModels?.length) continue;
        const digest = createHash("sha256").update(source).digest();
        extensions.push({ ...metadata, revision: digest.toString("hex"), integrity: `sha256-${digest.toString("base64")}` });
        this.emitFile({ type: "asset", fileName: `ext/${entry.name}`, source });
      }
      if (!extensions.length) throw new Error("未找到内置文件扩展，请先构建扩展");
      extensions.sort((a, b) => a.id.localeCompare(b.id));
      this.emitFile({ type: "asset", fileName: "ext/index.json", source: JSON.stringify(extensions) });
    },
  };
}
