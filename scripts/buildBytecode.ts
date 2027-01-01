export async function buildBytecode(entrypoint: string, outdir: string, define: Record<string, string> = {}) {
  const result = await Bun.build({
    entrypoints: [entrypoint],
    outdir,
    naming: "index.js",
    target: "bun",
    format: "cjs",
    minify: true,
    bytecode: true,
    bytecodeDepth: 1,
    external: ["@silvia-odwyer/photon-node", "@firecrawl/anydoc", "@firecrawl/anydoc-wasm", "just-bash"],
    // CJS 中的静态 import.meta 路径会指向构建机。主入口与 Worker 均以发布目录为准。
    define: {
      ...define,
      "import.meta.path": "module.filename",
      "import.meta.dirname": "bundleDirectory",
      "import.meta.url": "bundleUrl",
      "import.meta.resolve": "resolveBundleUrl",
      "import.meta.main": "bundleMain",
    },
    banner: `const bundleDirectory = __dirname;
const bundleUrl = require("node:url").pathToFileURL(module.filename).href;
const resolveBundleUrl = name => require("node:url").pathToFileURL(Bun.resolveSync(name, bundleDirectory)).href;
const bundleMain = Bun.main === module.filename;`,
  });
  if (!result.outputs.some(output => output.kind === "bytecode" && output.size)) {
    throw new AggregateError(result.logs, `未生成字节码：${entrypoint}`);
  }
}
