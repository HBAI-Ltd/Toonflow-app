<template>
  <section class="graphPreview" tabindex="0" aria-label="检测结果预览，可用方向键平移画布" @keydown.self="pan">
    <vue-flow :key="graph.id" :id="graph.id" :nodes="graph.nodes" :edges="graph.edges"
      :nodesDraggable="false" :nodesConnectable="false" :nodesFocusable="false" :edgesFocusable="false"
      :edgesUpdatable="false" :elementsSelectable="false" :deleteKeyCode="null" :selectionKeyCode="null"
      :multiSelectionKeyCode="null" :panOnDrag="true" :zoomOnDoubleClick="false" :onlyRenderVisibleElements="true"
      :minZoom="0.005" :maxZoom="3" :fitViewOnInit="true" defaultMarkerColor="var(--el-color-primary)" @init="init">
      <template #node-previewNode="{ data }">
        <div class="previewNode" :class="data.kind">
          <handle type="target" :position="data.vertical ? Position.Top : Position.Left" :connectable="false" />
          <div class="nodeHeader">
            <component :is="iconFor(data.kind)" :size="19" aria-hidden="true" />
            <strong dir="auto">{{ data.label }}</strong>
            <span v-if="data.assets" class="assetCount" :aria-label="`${data.assets} 份素材`">
              <icon-paperclip :size="14" aria-hidden="true" />{{ data.assets }}
            </span>
          </div>
          <p v-if="data.summary" dir="auto">{{ data.summary }}</p>
          <handle type="source" :position="data.vertical ? Position.Bottom : Position.Right" :connectable="false" />
        </div>
      </template>
      <template #node-previewGroup="{ data }">
        <div class="previewGroup"><icon-layout-grid :size="16" aria-hidden="true" /><strong dir="auto">{{ data.label }}</strong></div>
      </template>
      <canvasBackground />
      <panel class="zoomActions" position="bottom-left" role="group" aria-label="画布缩放">
        <el-button text :icon="IconFocusCentered" title="适应画布" aria-label="适应画布" @click="fit" />
        <el-button text :icon="IconMinus" title="缩小" aria-label="缩小" @click="flow?.zoomOut()" />
        <span>{{ zoom }}%</span>
        <el-button text :icon="IconPlus" title="放大" aria-label="放大" @click="flow?.zoomIn()" />
      </panel>
    </vue-flow>
  </section>
</template>

<script setup lang="ts">
import { computed, shallowRef } from "vue";
import { Handle, MarkerType, Panel, Position, VueFlow, type Edge, type Node, type VueFlowStore } from "@vue-flow/core";
import { IconFileText, IconFocusCentered, IconLayoutGrid, IconMinus, IconMusic, IconPaperclip, IconPhoto, IconPlus, IconVideo } from "@tabler/icons-vue";
import { importableEdges, type ImportCanvas, type ImportNode } from "@toonflow/contracts/canvasImport";
import canvasBackground from "@/components/canvasBackground.vue";
import "@vue-flow/core/dist/style.css";
import "@vue-flow/core/dist/theme-default.css";

const props = defineProps<{ canvas: ImportCanvas }>();
const flow = shallowRef<VueFlowStore>();
const zoom = computed(() => Math.max(0.5, Math.round((flow.value?.viewport.value.zoom ?? 1) * 100)));
const labels = { text: "文本", image: "图片", video: "视频", audio: "音频", group: "分组" };
const icons = { text: IconFileText, image: IconPhoto, video: IconVideo, audio: IconMusic, group: IconLayoutGrid };
const shifts: Record<string, [number, number]> = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] };
function iconFor(kind: ImportNode["kind"]) { return icons[kind]; }

type Box = { x: number; y: number; width: number; height: number; depth: number; summary: string; parent?: Box };

// 离屏分组也需要准确定位。先从外向内累加坐标，遇到孤立或循环引用就从断点开始布局。
function layout(source: ImportNode[]) {
  const originals = new Map(source.map(node => [node.id, node]));
  const boxes = new Map<string, Box>();
  for (const node of source) {
    let current: ImportNode | undefined = node;
    const chain = new Set<ImportNode>();
    while (current && !boxes.has(current.id) && !chain.has(current)) {
      chain.add(current);
      const group: ImportNode | undefined = current.parentId ? originals.get(current.parentId) : undefined;
      current = group?.kind === "group" ? group : undefined;
    }
    let parent = current && boxes.get(current.id);
    for (const item of [...chain].reverse()) {
      const group = item.kind === "group";
      const width = group ? Math.max(180, item.width ?? 0) : Math.max(166, Math.min(340, item.width ?? 260));
      const summary = (item.text?.trim() || item.prompt?.trim() || "").slice(0, 200);
      // 短文本只预留一行，避免固定的三行高度遮住上下相邻节点的连线。
      const lines = !summary ? 0 : summary.length * 14 <= width - 32 ? 1 : 3;
      const box: Box = {
        parent, depth: (parent?.depth ?? -1) + 1,
        x: item.x + (parent?.x ?? 0), y: item.y + (parent?.y ?? 0),
        summary, width, height: group ? Math.max(110, item.height ?? 0) : 56 + lines * 20,
      };
      boxes.set(item.id, box);
      parent = box;
    }
  }
  for (const box of [...boxes.values()].reverse()) {
    if (!box.parent) continue;
    box.parent.width = Math.max(box.parent.width, box.x - box.parent.x + box.width + 20);
    box.parent.height = Math.max(box.parent.height, box.y - box.parent.y + box.height + 20);
  }
  return boxes;
}

const graph = computed(() => {
  const source = props.canvas.nodes;
  const boxes = layout(source);
  const links = importableEdges(props.canvas);
  // 自上而下的图从上下边缘连线，避免左右端口的折返线穿过节点正文。
  const vertical = links.length > 0 && links.every(edge => {
    const from = boxes.get(edge.source)!;
    return from.y + from.height <= boxes.get(edge.target)!.y;
  });
  const ids = new Map(source.map((item, index) => [item.id, "node" + index]));
  const nodes: Node[] = source.map(item => {
    const { x, y, width, height, depth, summary } = boxes.get(item.id)!;
    const group = item.kind === "group";
    const label = item.name?.trim().slice(0, 120) || labels[item.kind];
    const assets = Number(!!item.asset) + (item.history?.length ?? 0);
    return {
      id: ids.get(item.id)!, type: group ? "previewGroup" : "previewNode", position: { x, y },
      zIndex: group ? depth : source.length, width, height, dimensions: { width, height },
      ariaLabel: label, deletable: false, data: { kind: item.kind, label, summary, assets, vertical },
    };
  });
  const edges: Edge[] = links.map(({ source, target }, index) => ({
    id: "edge" + index, source: ids.get(source)!, target: ids.get(target)!, type: "simplebezier", deletable: false,
    markerEnd: { type: MarkerType.ArrowClosed, width: 15, height: 15 }, style: { stroke: "var(--el-color-primary)", strokeWidth: 2 },
  }));
  return { id: "graphPreview" + crypto.randomUUID(), nodes, edges };
});

function init(store: VueFlowStore) {
  flow.value = store;
  fit();
}

function fit() {
  void flow.value?.fitView({ padding: { x: "30px", top: "30px", bottom: "72px" }, maxZoom: 1.15 });
}

function pan(event: KeyboardEvent) {
  const view = flow.value?.getViewport();
  if (!view || event.ctrlKey || event.altKey || event.metaKey) return;
  const shift = shifts[event.key];
  if (!shift) return;
  event.preventDefault();
  event.stopPropagation();
  void flow.value?.setViewport({ x: view.x + shift[0], y: view.y + shift[1], zoom: view.zoom });
}
</script>

<style scoped lang="scss">
.graphPreview {
  width: 100%;
  height: 100%;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
  background: var(--el-bg-color);
  border-radius: var(--ui-radius-large);
  &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
  :deep(.vue-flow__node) { cursor: grab; }
  strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }

  .previewNode, .previewGroup {
    height: 100%;
    box-sizing: border-box;
    border-radius: var(--ui-radius-large);
    color: var(--el-text-color-primary);
    font-size: 15px;
  }
  .previewGroup {
    display: flex;
    align-items: flex-start;
    padding: 10px 14px;
    gap: 7px;
    line-height: 16px;
    border: 1px dashed var(--el-color-primary-light-5);
    background: color-mix(in srgb, var(--el-color-primary) 6%, transparent);
    color: var(--el-text-color-regular);
  }
  .previewNode {
    --accent: var(--el-color-primary);
    &.video { --accent: #9b76df; }
    &.audio { --accent: var(--el-color-warning); }
    &.text { --accent: var(--el-color-success); }
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 9px;
    padding: 12px 15px;
    border: 1px solid var(--el-border-color-light);
    background: var(--el-bg-color-overlay);
    box-shadow: var(--el-box-shadow-lighter);
    :deep(.vue-flow__handle) { width: 8px; height: 8px; border: 1px solid var(--el-bg-color); background: var(--el-color-primary); }
    .nodeHeader {
      display: flex;
      align-items: center;
      gap: 8px;
      > svg { flex: none; color: var(--accent); }
      .assetCount {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        margin-left: auto;
        color: var(--el-text-color-secondary);
        font-size: 13px;
      }
    }
    p {
      margin: 0;
      overflow: hidden;
      display: -webkit-box;
      -webkit-line-clamp: 3;
      -webkit-box-orient: vertical;
      overflow-wrap: anywhere;
      font-size: 14px;
      line-height: 20px;
      color: var(--el-text-color-regular);
    }
  }
  .zoomActions {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 4px;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: var(--ui-radius-large);
    background: var(--el-bg-color-overlay);
    box-shadow: var(--el-box-shadow-light);
    .el-button {
      width: 32px;
      height: 32px;
      margin: 0;
      padding: 0;
      font-size: 17px;
      @media (pointer: coarse) { width: 40px; height: 40px; }
    }
    span { min-width: 43px; text-align: center; font-size: 12px; font-variant-numeric: tabular-nums; }
  }
}
</style>
