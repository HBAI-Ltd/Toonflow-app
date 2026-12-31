import { mkdir, readdir, writeFile } from "@toonflow/file";
import { panelMetadataSchema } from "./src/metadata.ts";

const [input, displayName = input, ...extra] = process.argv.slice(2);
const metadata = panelMetadataSchema.safeParse({ name: input, displayName, version: "0.1.0" });
if (!metadata.success || extra.length) {
  throw new Error("用法：bun run create:panel <小驼峰目录名> [显示名]，不能使用系统保留名称");
}

const { name, version } = metadata.data;
const root = new URL("../panel/", import.meta.url);
const directory = new URL(`${name}/`, root);
const packageName = name.toLowerCase();
await mkdir(root, { recursive: true });
if (packageName === "scaffold" || (await readdir(root)).some(entry => entry.toLowerCase() === packageName)) {
  throw new Error(`工作区包 @toonflow/panel-${packageName} 已存在，请使用其他名称`);
}

const files = {
  "package.json": JSON.stringify({
    name: `@toonflow/panel-${packageName}`,
    version,
    private: true,
    type: "module",
    scripts: {
      build: "vite build --config viteConfig.ts",
      dev: "vite build --config viteConfig.ts --watch",
      typecheck: "vue-tsc --noEmit",
    },
    peerDependencies: { vue: "^3.5.42", "element-plus": "^2.14.5" },
    devDependencies: {
      "@toonflow/panel-scaffold": "workspace:*",
      typescript: "~6.0.3",
      vite: "^8.2.2",
      "vue-tsc": "^3.3.11",
    },
  }, null, 2) + "\n",
  "tsconfig.json": JSON.stringify({
    extends: "../../../tsconfig.base.json",
    compilerOptions: { lib: ["ESNext", "DOM", "DOM.Iterable"], types: ["vite/client"] },
    include: ["src", "viteConfig.ts"],
  }, null, 2) + "\n",
  "viteConfig.ts": `import { createPanelConfig } from "@toonflow/panel-scaffold";

export default createPanelConfig({
  name: "${name}",
  displayName: ${JSON.stringify(metadata.data.displayName)},
  author: "",
  github: "",
}, import.meta.url);
`,
  "readme.md": `# ${metadata.data.displayName}\n`,
  "src/index.vue": "<template>\n  <div />\n</template>\n",
};

// 排他创建，写入中途失败保留已创建的文件，避免回滚时误删其他写入。
await mkdir(directory);
await mkdir(new URL("src/", directory));
for (const [path, content] of Object.entries(files)) await writeFile(new URL(path, directory), content, { flag: "wx" });
console.log(`已创建 packages/panel/${name}，请执行 bun install 和 bun run --cwd packages/panel/${name} build。`);
