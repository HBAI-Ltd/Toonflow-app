<template>
  <div class="messageMarkdown">
    <markdown
      v-for="(block, index) in rendered.groups"
      :key="index"
      v-memo="[block, codeOptions, directory, markdownLocale]"
      class="markdownChunk"
      :content="block"
      mode="static"
      :enableAnimate="false"
      :shikiOptions="shikiOptions"
      :codeOptions="codeOptions"
      :cdnOptions="cdnOptions"
      :components="markdownOverlays"
      :nodeRenderers="nodeRenderers"
      :postnormalize="resolveImageReferences"
      :locale="markdownLocale" />
    <markdown
      v-if="activeBlock && !lightweightActiveBlock"
      :key="rendered.definitions ? 'references' : 'streaming'"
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
      :postnormalize="resolveImageReferences"
      :parseMarkdownIntoBlocks="rendered.definitions ? keepChunk : undefined"
      :locale="markdownLocale" />
    <pre v-if="activeBlock && lightweightActiveBlock" class="messageStreamingText">{{ activeBlock }}</pre>
  </div>
</template>

<script setup lang="ts">
import { computed, h, onBeforeUnmount, ref, shallowRef, toRef, watch } from "vue";
import { translate } from "@toonflow/i18n/vue";
import { Markdown, NodeList, useSanitizers } from "vue-stream-markdown";
import { MarkdownAstParser, postnormalize, type DefinitionNode, type ParsedNode, type SyntaxTree } from "@markmend/ast";
import type { CodeOptions, ImageNodeRendererProps, LinkNodeRendererProps, ShikiOptions } from "vue-stream-markdown";
import "vue-stream-markdown/index.css";
import "vue-stream-markdown/theme.css";
import markdownOverlays from "./markdownOverlays";
import markdownImage from "./markdownImage.vue";
import { releaseMarkdownBlocks, updateMarkdownBlocks } from "./agent/markdownBlockWorkerClient";
import type { MarkdownBlockResult } from "./agent/markdownBlockSegments";
import { markdownLocale } from "@/lib/i18n";

const props = withDefaults(defineProps<{ content: string; streaming?: boolean; paused?: boolean; codeOptions?: CodeOptions; directory?: string }>(), { streaming: false, paused: false });
const content = toRef(props, "content");
const streaming = toRef(props, "streaming");
const paused = toRef(props, "paused");
const codeOptions = toRef(props, "codeOptions");
const directory = toRef(props, "directory");
const workerId = crypto.randomUUID();
const completedBlocks = shallowRef<string[]>([]);
const activeBlock = ref("");
// ACT: 仅限制未完成段落的反复解析，长段和代码围栏在切块完成后统一渲染 Markdown。
const streamingMarkdownLimit = 2048;
const codeFence = /^ {0,3}(?:`{3,}|~{3,})/m;
let previousContent = "";
let previousStreaming = streaming.value;
let pendingBlocks: string[] | undefined;
let pendingResult: MarkdownBlockResult | undefined;
let renderTimer: ReturnType<typeof setTimeout> | undefined;
const renderImage = (image: ImageNodeRendererProps) => h(markdownImage, { image: { ...image }, directory: directory.value! });
const nodeRenderers = computed(() => ({ link: renderLink, ...(directory.value ? { image: renderImage } : {}) }));
const shikiOptions: ShikiOptions = { theme: ["github-light", "github-dark"] };
const cdnOptions = { shiki: false } as const;
const { transformHardenUrl } = useSanitizers({});
const keepChunk = (value: string) => [value];
const definitionParser = new MarkdownAstParser({ mode: "static" });
const isDefinition = (block: string) => /^ {0,3}\[(?!\^)[^\]\n]+\]:/.test(block)
  && definitionParser.markdownToAst(block).children.every(node => node.type === "definition");
const rendered = computed(() => {
  const groups: string[] = [];
  const references: string[] = [];
  let previousHasCode = false;
  for (const block of completedBlocks.value) {
    if (isDefinition(block)) {
      references.push(block);
      continue;
    }
    const previous = groups.at(-1);
    // 代码围栏所在组不再追加正文，避免后续段落反复触发整组高亮。
    if (previous && !previousHasCode && previous.length + block.length <= 8192) groups[groups.length - 1] = previous + block;
    else groups.push(block);
    previousHasCode = codeFence.test(block);
  }
  const definitions = references.join("\n\n");
  return { definitions, groups: definitions ? groups.map(group => `${definitions}\n\n${group}`) : groups };
});
const activeMarkdownContent = computed(() => rendered.value.definitions ? `${rendered.value.definitions}\n\n${activeBlock.value}` : activeBlock.value);
const lightweightActiveBlock = computed(() => activeBlock.value.length > streamingMarkdownLimit || codeFence.test(activeBlock.value));

// 完成块和尾段必须一起提交。等待最终结果时仍显示上一帧，避免先清空或提前高亮尾段。
function flushBlocks() {
  clearTimeout(renderTimer);
  renderTimer = undefined;
  if (paused.value || !pendingResult || (!previousStreaming && !pendingResult.done)) return;
  if (pendingBlocks) completedBlocks.value = pendingBlocks;
  activeBlock.value = previousContent.slice(pendingResult.activeStart, pendingResult.activeEnd);
  pendingBlocks = undefined;
  pendingResult = undefined;
}

function receiveBlocks(result: MarkdownBlockResult | undefined) {
  if (!result) {
    // Worker 已停用，从最后提交的完整文本重建同步切块状态，包含尚未返回的增量。
    pendingBlocks = [];
    updateMarkdownBlocks(workerId, previousContent, !previousStreaming, receiveBlocks);
    return;
  }
  if (result.done && /^ {0,3}\[\^[^\]\r\n]+\]:/m.test(previousContent)) {
    // 脚注引用和定义需要在同一棵语法树中解析。
    pendingBlocks = [previousContent];
  } else if (result.ranges.length) {
    pendingBlocks ??= completedBlocks.value.slice();
    for (const [start, end] of result.ranges) {
      const block = previousContent.slice(start, end);
      if (block.trim()) pendingBlocks.push(block);
    }
  }
  pendingResult = result;
  if (result.done) flushBlocks();
  else if (!paused.value && !renderTimer) renderTimer = setTimeout(flushBlocks, 60);
}

watch([content, streaming], ([value, isStreaming]) => {
  if (!previousStreaming || !value.startsWith(previousContent)) {
    releaseMarkdownBlocks(workerId);
    clearTimeout(renderTimer);
    renderTimer = undefined;
    pendingBlocks = [];
    pendingResult = undefined;
    previousContent = "";
  }
  if (!isStreaming && !previousStreaming) {
    // 静态历史消息在滚动进入视口时也要立即显示。
    completedBlocks.value = value ? [value] : [];
    activeBlock.value = "";
    pendingBlocks = undefined;
    previousContent = value;
    return;
  }
  const delta = value.slice(previousContent.length);
  previousContent = value;
  previousStreaming = isStreaming;
  updateMarkdownBlocks(workerId, delta, !isStreaming, receiveBlocks);
}, { immediate: true });

watch(paused, isPaused => {
  if (!isPaused) flushBlocks();
});

onBeforeUnmount(() => {
  clearTimeout(renderTimer);
  releaseMarkdownBlocks(workerId);
});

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
  if (!directory.value || !allowed) return renderedLink;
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

function resolveImageReferences(tree: SyntaxTree) {
  const imageDefinitions = new Map<string, DefinitionNode>();
  function collect(nodes: ParsedNode[]) {
    for (const node of nodes) {
      if (node.type === "definition" && !imageDefinitions.has(node.identifier)) imageDefinitions.set(node.identifier, node);
      if ("children" in node) collect(node.children);
    }
  }
  function resolve(nodes: ParsedNode[]) {
    for (const [index, node] of nodes.entries()) {
      if (node.type === "imageReference") {
        const definition = imageDefinitions.get(node.identifier);
        if (definition) nodes[index] = { type: "image", alt: node.alt, title: definition.title, url: definition.url, loading: node.loading || definition.loading };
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
