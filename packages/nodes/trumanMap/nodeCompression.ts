import { constants, zstdCompressSync } from "node:zlib";
import { resolve } from "node:path";
import { createContext, runInContext } from "node:vm";
import { build, type Plugin } from "vite";
import { alphabet, unpackNode } from "./src/nodePayload.ts";

export function compressNode(): Plugin {
  let root = "";
  return {
    name: "compressTrumanMap",
    enforce: "post",
    configResolved(config) { root = config.root; },
    async generateBundle(_options, bundle) {
      const chunk = bundle["trumanMap.umd.js"];
      if (!chunk || chunk.type !== "chunk") throw new Error("未生成 TrumanMap 节点脚本");
      const source = chunk.code;
      const raw = Buffer.from(source, "utf8");
      // Worker 使用的 fzstd 最多支持 32 MiB 回溯距离。内联多语言素材后脚本超过此大小，须显式限制窗口。
      const compressed = zstdCompressSync(raw, { params: {
        [constants.ZSTD_c_compressionLevel]: 22,
        [constants.ZSTD_c_windowLog]: 25,
        [constants.ZSTD_c_contentSizeFlag]: 1,
      } });
      const encoded: string[] = [];
      let buffer = 0;
      let bits = 0;
      // 90 个无需 JS 转义的 ASCII 字符，每对承载 12 或 13 位。
      for (const byte of compressed) {
        buffer |= byte << bits;
        bits += 8;
        if (bits > 12) {
          const count = (buffer & 4095) > 4003 ? 12 : 13;
          const value = buffer & (1 << count) - 1;
          encoded.push(alphabet[value % 90]!, alphabet[Math.floor(value / 90)]!);
          buffer >>>= count;
          bits -= count;
        }
      }
      if (bits) {
        encoded.push(alphabet[buffer % 90]!);
        if (bits > 7 || buffer >= 90) encoded.push(alphabet[Math.floor(buffer / 90)]!);
      }
      const payload = encoded.join("");
      if (Buffer.compare(unpackNode(payload, compressed.length), raw)) throw new Error("节点解包器还原的脚本与构建结果不一致");
      // 只在首次显示节点时启动内联 Worker。开发监听也要覆盖这个独立构建的入口和依赖。
      for (const name of ["compressedNode", "nodePayload", "unpackWorker", "nodeOptions"]) this.addWatchFile(resolve(root, "src", name + ".ts"));
      // 宿主按脚本文本是否含 toonflowTiptapHost 决定先加载 marked/DOMPurify。
      const tiptapHost = source.includes("toonflowTiptapHost");
      const entry = resolve(root, "trumanMapCompressedEntry.js");
      const result = await build({
        root,
        configFile: false,
        logLevel: "silent",
        plugins: [{
          name: "trumanMapCompressedEntry",
          resolveId: id => id === entry ? entry : undefined,
          load: id => id === entry ? `
            import { registerNode } from "./src/compressedNode.ts";
            registerNode(${JSON.stringify(payload)}, ${compressed.length}, ${raw.length}, ${tiptapHost});
          ` : undefined,
        }],
        build: {
          write: false,
          minify: true,
          sourcemap: false,
          lib: { entry, name: "trumanMapCompressed", formats: ["iife"] },
          rolldownOptions: { external: ["vue"], output: { globals: { vue: "toonflowNodeHost.vue" } } },
        },
      });
      const outputs = (Array.isArray(result) ? result : [result]).flatMap(item => "output" in item ? item.output : []);
      if (outputs.length !== 1 || outputs[0]?.type !== "chunk") throw new Error("节点解包器构建失败");
      const loader = outputs[0].code;
      if (tiptapHost && !loader.includes("toonflowTiptapHost")) throw new Error("节点解包器缺少 toonflowTiptapHost 预加载标记");
      // 安装时只允许注册静态选项，脚本首次执行不需要浏览器的 Worker 和 DOM。
      const sandbox = createContext({ toonflowNodeHost: { vue: { h: () => null } } });
      runInContext(loader, sandbox, { filename: "trumanMapLoaderCheck.js" });
      const shell = sandbox.toonflowNodes?.trumanMap;
      if (!shell?.icon || shell.nodeProject !== "tab" || !Array.isArray(shell.handles) || typeof shell.load !== "function") throw new Error("节点外壳必须带静态选项且延后解包");
      chunk.code = loader;
      this.info(`原始 ${raw.length} 字节，zstd ${compressed.length} 字节，解包器 ${Buffer.byteLength(loader, "utf8")} 字节`);
    },
  };
}
