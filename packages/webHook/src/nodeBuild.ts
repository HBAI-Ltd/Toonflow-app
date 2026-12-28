import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { existsSync, readFile, readdir } from "@toonflow/file";
import { nodeSlotMetadataSchema } from "@toonflow/plugin-server/nodeSlots";
import { build, type Plugin } from "vite";

// 白模在自己的构建中已把字典和脚本一起压成 zstd。复用各节点的原配置，在压缩前裁剪字典。
// 单文件节点只在内存中生成，避免覆盖 build/nodes 中供其他版本使用的完整语言包。
async function singleNode(root: URL, fileName: string) {
  const result = await build({
    root: fileURLToPath(root),
    build: { write: false },
    plugins: [{
      name: "toonflowSingleNodeLocales",
      transform(code, id) {
        if (id !== "\0toonflowPluginI18n") return;
        const match = /createTranslator\((\{.*\}), (?:true|false)\)/s.exec(code);
        if (!match) throw new Error("未找到插件语言字典：" + fileName);
        const { en } = JSON.parse(match[1]);
        return code.replace(match[1], () => JSON.stringify({ en }));
      },
    }],
  });
  for (const output of [result].flat()) {
    if (!("output" in output)) continue;
    const chunk = output.output.find(file => file.fileName === fileName);
    if (chunk?.type === "chunk") return Buffer.from(chunk.code);
  }
  throw new Error("未生成单文件节点：" + fileName);
}

export function nodeBuild(standalone: boolean): Plugin {
  return {
    name: "toonflowBrowserNodes",
    apply: "build",
    async buildStart() {
      const directory = new URL(standalone ? "../../nodes/" : "../../../build/nodes/", import.meta.url);
      const nodes = [];
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        const name = standalone
          ? entry.isDirectory() && /^[a-z][a-zA-Z0-9]{0,95}$/.exec(entry.name)?.[0]
          : entry.isFile() && /^([a-z][a-zA-Z0-9]{0,95})\.umd\.js$/.exec(entry.name)?.[1];
        if (!name || !existsSync(new URL(`../../nodes/${name}/package.json`, import.meta.url))) continue;
        const fileName = name + ".umd.js";
        const source = standalone ? await singleNode(new URL(name + "/", directory), fileName) : await readFile(new URL(fileName, directory));
        // 脚手架已把样式和资源内联到 UMD。只读首行声明，脚本按原始字节发布，保留宿主的完整性校验。
        const header = /^\/\*! toonflowNode:([^\r\n]*) \*\/$/.exec(source.toString("utf8", 0, source.indexOf(10)).trimEnd())?.[1];
        const metadata = header && JSON.parse(header);
        if (!metadata || typeof metadata.displayName !== "string" || !metadata.displayName.trim()) {
          throw new Error(`节点声明无效，请重新构建节点：${fileName}`);
        }
        const { displayName, projectKind, version, author, github, readme, configRules } = metadata;
        const digest = createHash("sha256").update(source).digest();
        nodes.push({ name, displayName, projectKind, version, author, github, readme, configRules, ...nodeSlotMetadataSchema.parse(metadata),
          revision: digest.toString("hex"), integrity: `sha256-${digest.toString("base64")}` });
        this.emitFile({ type: "asset", fileName: `nodes/${fileName}`, source });
      }
      if (!nodes.length) throw new Error("未找到内置画布节点，请先构建节点");
      nodes.sort((a, b) => a.name.localeCompare(b.name));
      this.emitFile({ type: "asset", fileName: "nodes/index.json", source: JSON.stringify(nodes) });
    },
  };
}
