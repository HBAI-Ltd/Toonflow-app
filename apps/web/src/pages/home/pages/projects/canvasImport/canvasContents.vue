<template>
  <details class="canvasContents" :open="!!view">
    <summary>{{ view ? title + " · " + items.length : "查看画布内容" }}</summary>
    <div v-if="items.length" class="results" tabindex="0" role="region" :aria-label="title">
      <ul>
        <li v-for="(item, index) in items.slice(0, limit)" :key="index">
          <strong dir="auto">{{ item.label }}</strong>
          <template v-if="item.node">
            <div class="metadata">
              <span v-if="item.node.name?.trim()">{{ kinds[item.node.kind] }}</span>
              <span v-if="item.assets">{{ item.assets }} 份素材</span>
              <span v-if="item.inputs">{{ item.inputs }} 条输入</span>
              <span v-if="item.outputs">{{ item.outputs }} 条输出</span>
            </div>
            <p v-if="view !== 'prompts' && view !== 'assets' && item.node.text?.trim()" dir="auto">{{ item.node.text }}</p>
            <p v-if="view !== 'text' && view !== 'assets' && item.node.prompt?.trim()" dir="auto">
              <span v-if="view !== 'prompts'">提示词　</span>{{ item.node.prompt }}
            </p>
          </template>
        </li>
      </ul>
      <el-button v-if="limit < items.length" text type="primary" @click="limit += pageSize">显示更多</el-button>
    </div>
    <p v-else class="empty" role="status">本次未检测到{{ title }}。</p>
  </details>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import type { CanvasView, ImportCanvas } from "@toonflow/contracts/canvasImport";

const props = defineProps<{ canvas: ImportCanvas; view?: CanvasView }>();
const kinds = { text: "文本", image: "图片", video: "视频", audio: "音频", group: "分组" };
const titles = {
  nodes: "节点", edges: "连线", text: "文本内容", prompts: "提示词", assets: "含素材的节点",
  image: "图片节点", video: "视频节点", audio: "音频节点",
};
const title = computed(() => titles[props.view ?? "nodes"]);
const pageSize = 10;
const limit = ref(pageSize);

type ResultItem = { label: string; node?: ImportCanvas["nodes"][number]; assets?: number; inputs?: number; outputs?: number };
const items = computed<ResultItem[]>(() => {
  const { canvas, view } = props;
  const nodes = canvas.nodes.map((node, index) => {
    const excerpt = view === "edges" && (node.text?.trim() || node.prompt?.trim())?.slice(0, 40);
    const label = `${index + 1}. ${node.name?.trim() || excerpt || kinds[node.kind]}`;
    return { node, label, assets: Number(!!node.asset) + (node.history?.length ?? 0), inputs: 0, outputs: 0 };
  });
  const byId = new Map(nodes.map(item => [item.node.id, item]));
  if (view === "edges") {
    const endpoint = (id: string) => byId.get(id)?.label ?? "未识别的节点";
    return canvas.edges.map(edge => ({ label: `${endpoint(edge.source)} → ${endpoint(edge.target)}` }));
  }
  for (const edge of canvas.edges) {
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (source) source.outputs++;
    if (target) target.inputs++;
  }
  if (!view || view === "nodes") return nodes;
  if (view === "assets") return nodes.filter(item => item.assets);
  if (view === "text") return nodes.filter(item => item.node.text?.trim());
  if (view === "prompts") return nodes.filter(item => item.node.prompt?.trim());
  return nodes.filter(item => item.node.kind === view);
});
</script>

<style scoped lang="scss">
.canvasContents {
  margin-bottom: 12px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--ui-radius);
  overflow-wrap: anywhere;
  font-size: 13px;
  line-height: 1.6;
  color: var(--el-text-color-regular);
  summary {
    padding: 9px 12px;
    cursor: pointer;
    color: var(--el-color-primary);
    @media (pointer: coarse) { padding-block: 12px; }
  }
  summary:focus-visible, .results:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
  .results {
    max-height: min(34vh, 320px);
    overflow: auto;
    padding-inline: 12px;
    user-select: text;
    ul { margin: 0; padding: 0; list-style: none; }
    li {
      border-top: 1px solid var(--el-border-color-lighter);
      padding-block: 9px;
      strong { color: var(--el-text-color-primary); font-weight: 600; }
      .metadata, p span { color: var(--el-text-color-secondary); font-size: 12px; }
      .metadata span + span::before { content: " · "; }
      p { margin: 5px 0 0; white-space: pre-wrap; }
    }
    .el-button { width: 100%; margin-bottom: 6px; }
  }
  .empty { margin: 0; padding: 0 12px 10px; }
}
</style>
