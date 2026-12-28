<template>
  <div class="agentMarkdown" :class="{ streaming }">
    <div v-if="dom" ref="body" class="markdownBody" />
    <p v-else class="plainText">{{ content }}</p>
    <span v-if="streaming" class="streamCaret" aria-hidden="true" />
  </div>
</template>

<script setup lang="ts">
import { computed, inject, ref, watch } from "vue";
import { marked, Renderer } from "marked";
import DOMPurify from "dompurify";
import { loadMarkdownImage } from "@toonflow/node-shared/markdownImage";
import type { WorkspaceFiles } from "@toonflow/nodes-scaffold/workspaceFiles";

const props = defineProps<{ content: string; streaming?: boolean; questionMode?: boolean }>();
const workspace = inject<() => WorkspaceFiles | undefined>("trumanMapFiles", () => undefined)();
const body = ref<HTMLElement>();

const dom = computed(() => {
  if (typeof document === "undefined") return;
  const renderer = new Renderer();
  if (props.questionMode) {
    // 问答中模型或用户写出的 HTML 示例按字面显示。
    renderer.html = ({ text }) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    renderer.checkbox = ({ checked }) => checked ? "[x] " : "[ ] ";
  }
  const html = marked.parse(props.content, { async: false, breaks: true, gfm: true, renderer });
  const result = DOMPurify.sanitize(html, {
    RETURN_DOM: true, USE_PROFILES: { html: true },
    ...(props.questionMode && { FORBID_TAGS: ["style", "form", "input"], FORBID_ATTR: ["style", "srcset"] }),
  });
  if (!(result instanceof HTMLElement)) return;
  return result;
});

watch([body, dom], ([element, content], _previous, onCleanup) => {
  if (!element || !content) return;
  const releases: (() => void)[] = [];
  for (const image of content.querySelectorAll("img")) {
    const src = image.getAttribute("src");
    if (!src) continue;
    if (!props.questionMode && /^(?:[a-z][a-z\d+.-]*:|[\\/]|#)/i.test(src)) continue;
    releases.push(loadMarkdownImage(image, src.startsWith("//") ? "https:" + src : src, "", workspace));
  }
  element.replaceChildren(...content.childNodes);
  onCleanup(() => releases.forEach(release => release()));
}, { flush: "post" });
</script>

<style scoped lang="scss">
.agentMarkdown {
  min-width: 0;
  color: var(--el-text-color-primary);
  font-size: 13px;
  line-height: 1.7;
  overflow-wrap: anywhere;

  .markdownBody { min-width: 0; }
  .plainText { white-space: pre-wrap; }

  :deep(p) { margin: 0 0 8px; }
  :deep(p:last-child) { margin-bottom: 0; }
  :deep(h1), :deep(h2), :deep(h3), :deep(h4), :deep(h5), :deep(h6) { margin: 12px 0 6px; font-weight: 600; line-height: 1.4; }
  :deep(h1) { font-size: 18px; }
  :deep(h2) { font-size: 16px; }
  :deep(h3) { font-size: 14px; }
  :deep(h4), :deep(h5), :deep(h6) { font-size: 13px; }
  :deep(ul), :deep(ol) { margin: 0 0 8px; padding-left: 20px; }
  :deep(li + li) { margin-top: 2px; }
  :deep(blockquote) { margin: 8px 0; padding: 4px 10px; border-left: 3px solid var(--el-border-color); color: var(--el-text-color-secondary); }
  :deep(code) { padding: 1px 4px; border-radius: 4px; background: var(--el-fill-color-light); font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px; }
  :deep(pre) { max-height: 320px; margin: 8px 0; padding: 12px; overflow: auto; border: 1px solid var(--el-border-color-lighter); border-radius: var(--ui-radius); background: var(--el-fill-color-light); }
  :deep(pre code) { padding: 0; background: transparent; white-space: pre; font-size: 12px; line-height: 1.6; }
  :deep(a) { color: var(--el-color-primary); text-decoration: underline; text-underline-offset: 3px; }
  :deep(table) { width: 100%; margin: 8px 0; border-collapse: collapse; font-size: 12px; }
  :deep(th), :deep(td) { padding: 5px 7px; border: 1px solid var(--el-border-color-lighter); text-align: left; vertical-align: top; }
  :deep(th) { background: var(--el-fill-color-light); font-weight: 500; }
  :deep(img) { max-width: 100%; height: auto; border-radius: var(--ui-radius); }
  :deep(hr) { margin: 12px 0; border: 0; border-top: 1px solid var(--el-border-color-lighter); }

  .streamCaret { display: inline-block; width: 2px; height: 13px; margin-left: 2px; border-radius: 1px; background: var(--el-color-primary); vertical-align: -2px; animation: agentCaret 1s steps(2, start) infinite; }
}

@keyframes agentCaret { 50% { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .agentMarkdown .streamCaret { animation: none; } }
</style>
