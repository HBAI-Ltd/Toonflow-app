import { Buffer } from "node:buffer";
import { gzipSync } from "node:zlib";
import { readFile } from "@toonflow/file";
import { normalizePath, type Plugin } from "vite";
import { singleArtwork } from "./singleArtwork.ts";

// 简体中文直接使用源文案。保留语言名称供选择器展示，系统语言和已存偏好也只解析为中英。
function singleLocales(code: string) {
  return code
    .replace(/^import \w+ from "\.\/locales\/(?!en\.json).*$/gm, "")
    .replace(/const catalogs: Catalogs = \{[^}]*\};/, "const catalogs: Catalogs = { en };")
    .replace(/  const script = language\.maximize\(\)\.script;[\s\S]*?\n}/, `  if (language.language === "zh") return "zh-CN";
  if (language.language === "en") return "en";
}`);
}

// 节点各自内联了依赖的翻译。按逗号无损切片，同时保留同名词条的不同译文和原始顺序。
function indexNode(source: string, parts: Map<string, number>) {
  let previous = 0;
  return JSON.stringify(source.split(",").map(part => {
    if (!parts.has(part)) parts.set(part, parts.size);
    const index = parts.get(part)!;
    // 大段共享字典的索引通常连续，存差值便于 gzip 压缩。
    const delta = index - previous;
    previous = index;
    return delta;
  }));
}

function pack(source: string | Uint8Array) {
  return gzipSync(source, { level: 9 }).toString("base64");
}

// 这个函数作为入口内联到 HTML，只使用浏览器原生 API。
async function openSingleHtml() {
  const embedded = document.getElementById("toonflowFiles")!;
  const files: Record<string, string> = JSON.parse(embedded.textContent!);
  embedded.remove();

  function unpack(path: string) {
    const binary = atob(files[path]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const body = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    const type = path.endsWith(".js") ? "text/javascript" : path.endsWith(".css") ? "text/css" : "application/json";
    return new Response(body, { headers: { "Content-Type": type } });
  }

  let nodeParts: Promise<string[]> | undefined;
  async function nodeScript(path: string) {
    nodeParts ??= unpack("nodeParts").text().then(text => {
      delete files.nodeParts;
      return text.split(",");
    });
    const [parts, deltas] = await Promise.all([nodeParts, unpack(path).json()]);
    let index = 0;
    const source = deltas.map((delta: number) => parts[index += delta]).join(",");
    return new Blob([source], { type: "text/javascript" });
  }

  // 节点和扩展用到时才解压。把原始字节交还给浏览器，保留请求的 integrity 校验。
  const original = window.fetch.bind(window);
  window.fetch = (async (input, init) => {
    const path = typeof input === "string" && input.startsWith("/") && input.split("?", 1)[0];
    if (!path) return original(input, init);
    const index = path + ".parts";
    if (!files[index] && !files[path]) return original(input, init);
    const blob = files[index] ? await nodeScript(index) : await unpack(path).blob();
    const raw = files[path + ".raw"];
    const url = URL.createObjectURL(raw ? new Blob([blob, raw], { type: blob.type }) : blob);
    try { return await original(url, init); }
    finally { URL.revokeObjectURL(url); }
  }) as typeof fetch;

  const [script, css, modelIcons] = await Promise.all([
    unpack("app.js").blob(), unpack("app.css").text(), unpack("/modelIcons.json").json(),
  ]);
  Object.assign(window, { toonflowModelIcons: modelIcons });
  delete files["/modelIcons.json"];
  delete files["app.js"];
  delete files["app.css"];
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  const url = URL.createObjectURL(script);
  try { await import(url); }
  finally { URL.revokeObjectURL(url); }
}

export function singleHtml(): Plugin {
  const modelIcons: Record<string, string> = {};
  return {
    name: "toonflowSingleHtml",
    apply: "build",
    enforce: "pre",
    config: () => ({
      resolve: {
        dedupe: ["vue", "element-plus", "@form-create/element-ui"],
        alias: [
          { find: /^tdesign-vue-next\/es\/locale\/(?!zh_CN$|en_US$).+$/, replacement: "tdesign-vue-next/es/locale/en_US" },
        ],
      },
      build: {
        copyPublicDir: false,
        modulePreload: false,
        cssCodeSplit: false,
        assetsInlineLimit: () => true,
        rolldownOptions: { output: { codeSplitting: false } },
      },
    }),
    resolveId(id) {
      if (id === "beautiful-mermaid") return "\0optionalMermaidTheme";
    },
    async load(id) {
      if (id === "\0optionalMermaidTheme") return "export {}";
      const path = normalizePath(id);
      // 单文件版把图标单独压缩进 HTML，脚本仍只保留引用。
      const icon = /\/modelIcons\/dist\/(.+\.svg)\?url&no-inline$/.exec(path);
      if (icon) {
        const svg = await readFile(id.split("?")[0], "utf8");
        modelIcons[icon[1]] = "data:image/svg+xml," + encodeURIComponent(svg);
        return `export default window.toonflowModelIcons[${JSON.stringify(icon[1])}];`;
      }
      // SVG 的 <use> 无法引用 data URL。把图标集挂到当前文档，让原有地址变成 #cn、#us 等片段。
      if (path.endsWith("/apps/web/src/assets/languageFlags.svg?url")) return `
        import flags from "./languageFlags.svg?raw";
        const sprite = new DOMParser().parseFromString(flags, "image/svg+xml").documentElement;
        sprite.setAttribute("aria-hidden", "true");
        sprite.setAttribute("style", "position:absolute;width:0;height:0");
        document.body.prepend(sprite);
        export default "";`;
      if (/\/apps\/web\/src\/(?:assets\/image\.png|components\/updateBox\/images\/[^/]+\.webp)$/.test(path)) {
        const image = await singleArtwork(id);
        return `export default "data:image/webp;base64,${image.toString("base64")}";`;
      }
    },
    transform(code, id) {
      const path = normalizePath(id);
      // 两处 chat-item 都提供了 content 插槽，正文统一走宿主 Markdown，不再加载 Cherry 和 highlight.js。
      if (/\/@tdesign-vue-next\/chat\/es\/chat-item\/(index|chat-item)\.mjs$/.test(path)) {
        return code.replace(/^import ['"](?:marked|marked-highlight|highlight\.js|clipboard|\.\.\/chat-(?:content|markdown)\/[^'"]+|@tdesign\/web-components-chat\/chat-message)['"];/gm, "")
          .replace("../chat-content/chat-content.mjs", "@/components/messageMarkdown.vue");
      }
      // 保留完整 Mermaid 语法，只用内置的标准渲染器，省去第二套引擎及 ELK 布局库。
      if (path.endsWith("/components/messageMarkdown.vue")) {
        return code.replace(':shikiOptions="shikiOptions"', `:shikiOptions="shikiOptions" :mermaidOptions="{ renderer: 'vanilla', config: { securityLevel: 'strict' } }"`);
      }
      if (path.endsWith("/packages/i18n/src/index.ts")) return singleLocales(code);
      if (path.endsWith("/packages/i18n/src/elementPlus.ts")) return `
        import zhCn from "./elementPlus/zhCn.json";
        import en from "./elementPlus/en.json";
        export const elementLocales = { "zh-CN": zhCn, en };`;
      if (path.endsWith("/apps/web/src/lib/i18n.ts")) return code.replace(/^import "dayjs\/locale\/(?!zh-cn").*$/gm, "");
      if (path.endsWith("/components/languageSelect.vue")) {
        return code.replace('class="languageCard"', `class="languageCard" :disabled="language.code !== 'zh-CN' && language.code !== 'en'"`)
          .replace('[role="radio"]', '[role="radio"]:enabled')
          .replace(".languageCard {", ".languageCard { &:disabled { opacity: 0.4; cursor: not-allowed; }");
      }
      // Markdown 业务代码块只指定 JSON，未注册的语法由渲染器按纯文本展示。
      if (path.endsWith("/apps/web/src/lib/shiki.ts")) return `
        import { createBundledHighlighter } from "shiki/core";
        import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
        export { getTokenStyleObject } from "shiki/core";
        export { createJavaScriptRegexEngine };
        const langs = { json: () => import("shiki/langs/json.mjs") };
        const themes = {
          "github-light": () => import("shiki/themes/github-light.mjs"),
          "github-dark": () => import("shiki/themes/github-dark.mjs"),
        };
        export const bundledLanguagesInfo = Object.keys(langs).map(id => ({ id }));
        export const bundledThemesInfo = Object.keys(themes).map(id => ({ id }));
        export const createHighlighter = createBundledHighlighter({
          langs, themes, engine: () => createJavaScriptRegexEngine({ forgiving: true }),
        });`;
      if (path.endsWith("/lib/workspaceFiles.ts")) {
        const result = code.replace(/return\s*\{\s*url:\s*Promise\.resolve\(url\),\s*release\(\)\s*\{\s*\}\s*\};/, "return acquireMediaUrl(url);");
        if (result === code) throw new Error("未找到工作区媒体地址入口");
        return 'import { acquireMediaUrl } from "@toonflow2/webHook/singlePage";\n' + result.replaceAll("window.location.origin", "window.location.href");
      }
      if (path.endsWith("/panels/document/extensions.ts")) {
        code = code.replace('url.origin !== window.location.origin || !url.pathname.startsWith("/api/ext/")',
          '!url.href.startsWith(new URL("/api/ext/", window.location.href).href)');
      } else if (!path.endsWith("/panels/canvas/loadNodeComponent.ts")) return;
      // 两个加载器都已读取脚本内容。复用这份内容，保留原来的节点完整性校验。
      const result = code.replace(/script\.src = (?:url\.href|scriptUrl);/, "setPluginSource(script, code);");
      if (result === code) throw new Error("未找到插件脚本入口：" + path);
      return 'import { setPluginSource } from "@toonflow2/webHook/singlePage";\n' + result;
    },
    generateBundle: {
      order: "post",
      handler(_, bundle) {
        const html = bundle["index.html"];
        if (html?.type !== "asset") throw new Error("未找到网页入口");
        let page = String(html.source);
        const files: Record<string, string> = {};
        files["/modelIcons.json"] = pack(JSON.stringify(modelIcons));
        const nodeParts = new Map<string, number>();
        for (const [name, file] of Object.entries(bundle)) {
          if (name === "index.html") continue;
          let key = "/" + name;
          if (file.type === "chunk") {
            if (!file.isEntry || files["app.js"]) throw new Error("单文件构建仍有独立模块：" + name);
            key = "app.js";
          } else if (name.endsWith(".css")) {
            key = "app.css";
            page = page.replace(/<link rel="stylesheet"[^>]*>/, "");
          } else if (name === "favicon.ico") {
            const icon = Buffer.from(file.source).toString("base64");
            page = page.replace("</head>", () => '<link rel="icon" href="data:image/x-icon;base64,' + icon + '"></head>');
            delete bundle[name];
            continue;
          }
          let source = file.type === "chunk" ? file.code : file.source;
          if (name.endsWith(".umd.js")) {
            const script = Buffer.from(source).toString("utf8");
            if (name === "nodes/trumanMap.umd.js") {
              // 只 gzip 脚手架追加的安装头和样式。白模主体已用 zstd 压缩并转为可打印字符。
              const start = script.indexOf("\n", script.indexOf("\n") + 1) + 1;
              source = script.slice(0, start);
              files[key + ".raw"] = script.slice(start);
            } else if (script.includes(".createTranslator")) {
              key += ".parts";
              source = indexNode(script, nodeParts);
            }
          }
          files[key] = pack(source);
          delete bundle[name];
        }
        if (nodeParts.size) files.nodeParts = pack([...nodeParts.keys()].join(","));
        const entry = /<script [^>]*src="[^"]+"[^>]*><\/script>/;
        if (!files["app.js"] || !files["app.css"] || !entry.test(page)) throw new Error("未找到单文件入口脚本或样式");
        // 原文脚本中可能出现 HTML 的脚本结束标签或注释起始符。
        const embedded = JSON.stringify(files).replace(/<(?=\/script|!--)/gi, "\\u003c");
        html.source = page.replace(entry, () => '<script type="application/json" id="toonflowFiles">' + embedded +
          '</script>\n    <script type="module">(' + openSingleHtml.toString() + ')().catch(error => { document.getElementById("app").textContent = "单文件版启动失败：" + error.message; throw error; });</script>');
      },
    },
  };
}
