<template>
  <div :key="questionMode ? 'question-' + !!directory : 'message'" :class="['messageMarkdown', { questionMarkdown: questionMode }]">
    <markdown
      v-for="(block, index) in rendered.groups"
      :key="`${rendered.mode}-${index}`"
      v-memo="[block, codeOptions, directory, markdownLocale]"
      class="markdownChunk"
      :content="block"
      :mode="rendered.mode"
      :parseMarkdownIntoBlocks="splitCompleted"
      :enableAnimate="false"
      :shikiOptions="shikiOptions"
      :codeOptions="codeOptions"
      :cdnOptions="cdnOptions"
      :components="markdownOverlays"
      :nodeRenderers="nodeRenderers"
      :postnormalize="resolveReferences"
      :locale="markdownLocale" />
    <markdown
      v-if="activeBlock && !lightweightActiveBlock"
      v-memo="[activeMarkdownContent, codeOptions, directory, markdownLocale]"
      class="markdownChunk"
      :content="activeMarkdownContent"
      mode="streaming"
      :enableAnimate="false"
      :shikiOptions="shikiOptions"
      :codeOptions="codeOptions"
      :cdnOptions="cdnOptions"
      :components="markdownOverlays"
      :nodeRenderers="nodeRenderers"
      :postnormalize="resolveReferences"
      :parseMarkdownIntoBlocks="keepChunk"
      :locale="markdownLocale" />
    <pre v-if="activeBlock && lightweightActiveBlock" class="messageStreamingText">{{ activeBlock }}</pre>
  </div>
</template>

<script setup lang="ts">
import { computed, h, onBeforeUnmount, ref, shallowRef, toRef, watch } from "vue";
import { translate } from "@toonflow/i18n/vue";
import { resolveMarkdownPath } from "@toonflow/node-shared/markdownImage";
import { Markdown, NodeList, parseMarkdownIntoBlocks, useSanitizers } from "vue-stream-markdown";
import { MarkdownAstParser, postnormalize, type DefinitionNode, type ParsedNode, type SyntaxTree } from "@markmend/ast";
import type { CodeOptions, ImageNodeRendererProps, LinkNodeRendererProps, ShikiOptions } from "vue-stream-markdown";
import "vue-stream-markdown/index.css";
import "vue-stream-markdown/theme.css";
import markdownOverlays from "./markdownOverlays";
import markdownImage from "./markdownImage.vue";
import { markdownLocale } from "@/lib/i18n";

const props = withDefaults(defineProps<{ content: string; streaming?: boolean; paused?: boolean; codeOptions?: CodeOptions; directory?: string; questionMode?: boolean }>(), { streaming: false, paused: false });
const content = toRef(props, "content");
const streaming = toRef(props, "streaming");
const paused = toRef(props, "paused");
const codeOptions = toRef(props, "codeOptions");
const directory = toRef(props, "directory");
const rendered = shallowRef<{ groups: string[]; definitions?: Map<string, string>; mode: "streaming" | "static" }>({ groups: [], mode: "static" });
const activeBlock = ref("");
// 脚注文本库会整篇返回单块，此时整段仍按 Markdown 渲染，不走纯文本预览。
const wholeBlock = ref(false);
// ACT: 仅限制未完成段落的反复解析，长段和代码围栏在切块完成后统一渲染 Markdown。
const streamingMarkdownLimit = 2048;
const blankBlock = /^[ \t\n]*$/;
const codeFence = /^ {0,3}(?:`{3,}|~{3,})/m;
let completedBlocks: string[] = [];
let previousContent: string | undefined;
let renderTimer: ReturnType<typeof setTimeout> | undefined;
let pendingStream = false;
const renderImage = (image: ImageNodeRendererProps) => h(markdownImage, { image: { ...image }, directory: directory.value! });
const nodeRenderers = computed(() => ({ link: renderLink, ...(directory.value ? { image: renderImage } : {}) }));
const shikiOptions: ShikiOptions = { theme: ["github-light", "github-dark"] };
const cdnOptions = { shiki: false } as const;
const { transformHardenUrl } = useSanitizers({});
const keepChunk = (value: string) => [value];
const definitionParser = new MarkdownAstParser({ mode: "static" });

function separateDefinitions(blocks: string[]) {
  const definitions = new Map<string, string>();
  const body = blocks.filter(block => {
    if (!/^ {0,3}\[(?!\^)[^\]\n]+\]:/.test(block)) return true;
    const nodes = definitionParser.markdownToAst(block).children;
    if (!nodes.length || !nodes.every(node => node.type === "definition")) return true;
    for (const node of nodes) {
      if (!definitions.has(node.identifier)) definitions.set(node.identifier, block);
    }
    return false;
  });
  return { body, definitions };
}

// ACT: 流式预览只附加块内出现的标签定义，避免每段都缓存全部定义。复杂转义由收尾全文解析处理。
function withDefinitions(block: string, definitions?: Map<string, string>) {
  if (!definitions?.size || !block.includes("[")) return block;
  const used = new Set<string>();
  for (const match of block.matchAll(/\[([^\[\]]+)\]/g)) {
    const identifier = match[1]!.trim().replace(/[ \t\n]+/g, " ").toLowerCase();
    const definition = definitions.get(identifier);
    if (definition) used.add(definition);
  }
  return used.size ? [...used, block].join("\n\n") : block;
}

// 组内按语法块复用 AST，避免每新增一段都缓存整组前缀。空尾块让已完成内容跳过流式补全。
function splitCompleted(value: string) {
  const blocks = parseMarkdownIntoBlocks(value);
  if (blocks.join("") !== value) return [value, ""];
  const { body, definitions } = separateDefinitions(blocks);
  const chunks = body.filter(block => !blankBlock.test(block));
  return [...chunks.map(block => withDefinitions(block, definitions)), ""];
}

function groupBlocks(completed: string[]) {
  const { body, definitions } = separateDefinitions(completed);
  const groups: string[] = [];
  let previousHasCode = false;
  for (const block of body) {
    const previous = groups.at(-1);
    // 代码围栏所在组不再追加正文，避免后续段落反复触发整组高亮。
    if (previous && !previousHasCode && previous.length + block.length <= 8192) groups[groups.length - 1] = previous + block;
    else groups.push(block);
    previousHasCode = codeFence.test(block);
  }
  return { definitions, groups: groups.map(group => withDefinitions(group, definitions)), mode: "streaming" as const };
}
const activeMarkdownContent = computed(() => withDefinitions(activeBlock.value, rendered.value.definitions));
const lightweightActiveBlock = computed(() =>
  !wholeBlock.value && (activeBlock.value.length > streamingMarkdownLimit || codeFence.test(activeBlock.value) || activeMarkdownContent.value.length > streamingMarkdownLimit)
);

function containerMarker(block: string) {
  // 带空格的分隔线也以列表标记开头，交给 Lexer 单独分块。
  if (/^ {0,3}([-*])(?:[ \t]*\1){2,}[ \t]*(?:\n|$)/.test(block)) return;
  return /^ {0,3}(?:>|(?:[-+*]|\d{1,9}[.)])(?=[ \t\n]|$))/.exec(block)?.[0].at(-1);
}

function isPendingNumber(line: string, marker: string) {
  return (marker === "." || marker === ")") && /^ {0,3}\d{1,9}$/.test(line);
}

function continuesLongList(delta: string) {
  if (activeBlock.value.length <= streamingMarkdownLimit) return false;
  const marker = containerMarker(activeBlock.value);
  if (!marker || marker === ">") return false;
  // ACT: 同类列表续写只检查变化的行。遇到正文或其他块时交回 Lexer 确认边界。
  const lastLine = activeBlock.value.slice(activeBlock.value.lastIndexOf("\n") + 1);
  const lines = (lastLine + delta).split("\n");
  return lines.every((line, index) => {
    if (index === lines.length - 1 && isPendingNumber(line, marker)) return true;
    return blankBlock.test(line) || containerMarker(line) === marker;
  });
}

function renderStream() {
  renderTimer = undefined;
  const normalized = content.value.replace(/\r\n?/g, "\n");
  if (normalized === previousContent) return;

  let index = 0;
  let offset = 0;
  if (previousContent && normalized.startsWith(previousContent) && !normalized.includes("[^")) {
    const delta = normalized.slice(previousContent.length);
    if (continuesLongList(delta)) {
      activeBlock.value += delta;
      previousContent = normalized;
      return;
    }
    index = completedBlocks.length;
    offset = previousContent.length - activeBlock.value.length;
    // 只有相邻行可能重新并入容器。已隔空行开始正文时，复用前面的完整列表。
    if (index && containerMarker(completedBlocks[index - 1]!)) {
      index--;
      offset -= completedBlocks[index]!.length;
    }
  }
  const parsed = parseMarkdownIntoBlocks(normalized.slice(offset));
  // Lexer 可能改写列表尾空格或吞掉重复引用定义。保留匹配的块，剩余原文作为活动块。
  for (const [i, block] of parsed.entries()) {
    if (!normalized.startsWith(block, offset)) {
      parsed.length = i;
      break;
    }
    offset += block.length;
  }
  if (offset < normalized.length) parsed.push(normalized.slice(offset));
  let active = parsed.pop() ?? "";
  // 空行或下一项的半个编号仍可能属于上一个容器，避免反复挂载整张列表。
  let last = parsed.length - 1;
  while (last >= 0 && blankBlock.test(parsed[last]!)) last--;
  const marker = last >= 0 ? containerMarker(parsed[last]!) : undefined;
  if (marker && (blankBlock.test(active) || isPendingNumber(active, marker))) active = parsed.splice(last).join("") + active;
  // 尾段内持续追加时，跳过整段的数组复制、分组和引用定义解析。
  if (previousContent === undefined || index + parsed.length !== completedBlocks.length || parsed.some((block, i) => block !== completedBlocks[index + i])) {
    completedBlocks = completedBlocks.slice(0, index).concat(parsed);
    rendered.value = groupBlocks(completedBlocks);
  }
  activeBlock.value = active;
  // 脚注文本被库整篇作为单块返回，此时仍按 Markdown 渲染，避免落入纯文本预览。
  wholeBlock.value = normalized.includes("[^") && !!active && active.length === normalized.length;
  previousContent = normalized;
}

watch([content, streaming, paused], ([value, running, isPaused], [previous, , wasPaused]) => {
  if (!running || isPaused) {
    clearTimeout(renderTimer);
    renderTimer = undefined;
  }
  if (running) pendingStream = true;
  // 滚动期间直接保留最新 props。历史消息首次进入视口仍立即显示。
  if (isPaused && pendingStream) return;
  if (running) {
    if (wasPaused) renderStream();
    else if (!renderTimer) renderTimer = setTimeout(renderStream, 60);
    return;
  }
  if (!pendingStream && previous === value) return;

  // 收尾和历史消息共用全文解析，保留列表、引用定义等跨块上下文。
  pendingStream = false;
  completedBlocks = [];
  previousContent = undefined;
  activeBlock.value = "";
  wholeBlock.value = false;
  rendered.value = { groups: value ? [value] : [], mode: "static" };
}, { immediate: true });

onBeforeUnmount(() => clearTimeout(renderTimer));

function renderLink(link: LinkNodeRendererProps) {
  // ACT: 解析器会把端口后紧跟的全角括号说明并入网址；仅修正端口尾部，保留路径中的括号。
  const href = link.node.url.replace(/^(https?:\/\/[^/?#（）]+:\d+)（[^（）]*）$/i, "$1");
  const allowed = transformHardenUrl(href) !== null;
  const loading = streaming.value && link.markdownParser.hasLoadingNode([link.node]);
  // ACT: 只复用协议过滤，保留相对链接地址；正常链接仍直接交给浏览器打开。
  const renderedLink = h("a", {
    class: "messageLink", href: loading || !allowed ? undefined : href, title: link.node.title,
    target: "_blank", rel: "noreferrer", "data-stream-markdown": "link", "data-stream-markdown-loading": loading,
  }, h(NodeList, { ...link, parentNode: link.node, nodes: link.node.children, deep: link.deep + 1 }));
  if (props.questionMode || !directory.value || !allowed) return renderedLink;
  let url: URL;
  try { url = new URL(href.startsWith("//") ? `https:${href}` : href); }
  catch { return renderedLink; }
  // ACT: 只预览带图片后缀的纯文字链接；普通网页和已含缩略图的链接保持原样。
  if (!/^https?:$/.test(url.protocol) || !/\.(?:png|jpe?g|webp|gif|avif|bmp)$/i.test(url.pathname)
    || !link.node.children.every(node => node.type === "text")) return renderedLink;
  return h("span", { class: "imageLink" }, [renderedLink, h("br"), renderImage({
    ...link, nodeKey: `${link.nodeKey}:image`,
    node: { type: "image", url: url.href, alt: translate("网络图片"), loading: link.markdownParser.hasLoadingNode([link.node]) },
  })]);
}

function canShowQuestionImage(url: string) {
  if (/^(?:https?:)?\/\//i.test(url)) return true;
  try { return !!directory.value && !!resolveMarkdownPath(url); }
  catch { return false; }
}

function resolveReferences(tree: SyntaxTree) {
  const definitions = new Map<string, DefinitionNode>();
  function collect(nodes: ParsedNode[]) {
    for (const node of nodes) {
      if (node.type === "definition" && !definitions.has(node.identifier)) definitions.set(node.identifier, node);
      if ("children" in node) collect(node.children);
    }
  }
  function resolve(nodes: ParsedNode[]) {
    for (const [index, node] of nodes.entries()) {
      if (node.type === "imageReference" || node.type === "linkReference") {
        const definition = definitions.get(node.identifier);
        if (definition) {
          const target = { title: definition.title, url: definition.url, loading: node.loading || definition.loading };
          nodes[index] = node.type === "imageReference"
            ? { type: "image", alt: node.alt, ...target }
            : { type: "link", children: node.children, ...target };
        }
      }
      if (props.questionMode) {
        const resolved = nodes[index]!;
        if (resolved.type === "listItem" && typeof resolved.checked === "boolean") {
          const marker = { type: "text", value: resolved.checked ? "[x] " : "[ ] " } as const;
          resolved.checked = null;
          const first = resolved.children[0];
          if (first?.type === "paragraph") first.children.unshift(marker);
          else resolved.children.unshift({ type: "paragraph", children: [marker] });
        }
        if (resolved.type === "html") nodes[index] = { type: "text", value: resolved.value };
        if (resolved.type === "image" && !canShowQuestionImage(resolved.url)) nodes[index] = { type: "text", value: resolved.alt || resolved.url };
      }
      if ("children" in node) resolve(node.children);
    }
  }
  collect(tree.children);
  tree = postnormalize(tree);
  resolve(tree.children);
  return tree;
}

</script>

<style scoped lang="scss">
.messageMarkdown {
  min-width: 0;

  // 问答文本统一按 Markdown 渲染；保留段落内的单换行，避免纯文本换行被折叠。
  &.questionMarkdown :deep([data-stream-markdown="paragraph"]) {
    white-space: pre-wrap;
  }

  .messageStreamingText {
    margin: 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font: inherit;
    line-height: inherit;
  }

  .markdownChunk {
    --background: var(--el-bg-color);
    --foreground: var(--el-text-color-primary);
    --muted: var(--el-fill-color-light);
    --muted-foreground: var(--el-text-color-secondary);
    --border: var(--el-border-color-lighter);
    --primary: var(--el-color-primary);
    font-size: inherit;
    line-height: inherit;

    & + .markdownChunk {
      margin-top: 12px;
    }

    :deep([data-stream-markdown="code-block-header"]) {
      position: relative;
    }

    :deep(.messageLink) {
      color: var(--el-color-primary);
      text-decoration: underline;
      overflow-wrap: anywhere;

      &[data-stream-markdown-loading="true"] {
        text-decoration: none;
        pointer-events: none;
      }
    }
  }
}
</style>
