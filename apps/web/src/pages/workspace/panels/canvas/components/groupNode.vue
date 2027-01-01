<template>
  <div class="groupNode" :class="{ selected: highlighted, resizing: !!resize }"
    :style="{ '--titleScale': highlighted ? groupTitleScale(flow.viewport.value.zoom) : 1 }">
    <input
      v-if="editingLabel && !readOnly"
      ref="labelInput"
      v-model="labelDraft"
      class="groupLabelInput nodrag nopan"
      aria-label="分组名称"
      @pointerdown.stop
      @mousedown.stop
      @click.stop
      @dblclick.stop
      @keydown.stop
      @keydown.enter="confirmLabel"
      @keydown.esc.prevent="editingLabel = false"
      @blur="saveLabel" />
    <span v-else class="groupLabel" :tabindex="readOnly ? undefined : 0" :title="readOnly ? data.label || '分组' : `${data.label || '分组'}（双击编辑名称）`" @dblclick.stop="editLabel" @keydown.enter.stop.prevent="editLabel">
      {{ data.label || "分组" }}
    </span>
    <button
      v-for="corner in readOnly ? [] : resizeCorners"
      :key="corner.name"
      class="resizeCorner nodrag nopan"
      :class="corner.name"
      type="button"
      :aria-label="`调整分组${corner.label}`"
      aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight"
      @keydown="resizeByKey($event, corner)"
      @pointerdown.stop.prevent="startResize($event, corner)"
      @pointermove.stop="moveResize"
      @pointerup.stop="finishResize"
      @pointercancel="finishResize"
      @lostpointercapture="finishResize"
      @mousedown.stop
      @click.stop
      @dblclick.stop>
      <span class="gripMark" aria-hidden="true" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { useVueFlow, type GraphNode, type NodeProps } from "@vue-flow/core";
import { ElMessage } from "element-plus";
import { moveResizeGrip, resetResizeGrip } from "@toonflow/nodes-scaffold/resizeGrip";
import { groupContentBounds, groupTitleScale } from "../selectionNodes";
import { selectionPreviewKey } from "../useSelectionPreview";

const props = withDefaults(defineProps<NodeProps & { readOnly?: boolean }>(), { readOnly: false });
const flow = useVueFlow();
const preview = inject(selectionPreviewKey, undefined);
const highlighted = computed(() => props.selected || preview?.has(props.id));
const batchHistory = inject<((action: () => Promise<void>) => Promise<void>) | undefined>("batchCanvasHistory", undefined);
const editingLabel = ref(false);
const labelDraft = ref("");
const labelInput = ref<HTMLInputElement>();
const resizeCorners = [
  { name: "topLeft", label: "左上角", x: -1, y: -1 },
  { name: "topRight", label: "右上角", x: 1, y: -1 },
  { name: "bottomLeft", label: "左下角", x: -1, y: 1 },
  { name: "bottomRight", label: "右下角", x: 1, y: 1 },
] as const;
type ResizeCorner = typeof resizeCorners[number];
type ResizeStart = {
  node: GraphNode;
  corner: ResizeCorner;
  position: { x: number; y: number };
  width: number;
  height: number;
};
const resize = shallowRef<ResizeStart & {
  element: HTMLElement;
  pointerId: number;
  point: { x: number; y: number };
  resolve: () => void;
}>();

async function editLabel() {
  if (props.readOnly) return;
  labelDraft.value = props.data.label || "分组";
  editingLabel.value = true;
  await nextTick();
  labelInput.value?.select();
}

function saveLabel() {
  if (props.readOnly || !editingLabel.value) return;
  const label = labelDraft.value.trim();
  if (label) flow.updateNodeData(props.id, { label });
  editingLabel.value = false;
}

function confirmLabel(event: KeyboardEvent) {
  if (props.readOnly || event.isComposing) return;
  event.preventDefault();
  saveLabel();
}

function startResize(event: PointerEvent, corner: ResizeCorner) {
  if (props.readOnly || event.button !== 0 || resize.value) return;
  const node = flow.findNode(props.id);
  if (!node) return;
  const action = () => new Promise<void>(resolve => {
    if (props.readOnly) return resolve();
    const element = event.currentTarget as HTMLElement;
    resetResizeGrip(element);
    resize.value = {
      node, corner, element, pointerId: event.pointerId,
      point: flow.screenToFlowCoordinate({ x: event.clientX, y: event.clientY }),
      position: { ...node.position }, width: node.dimensions.width, height: node.dimensions.height, resolve,
    };
    node.resizing = true;
    element.setPointerCapture(event.pointerId);
  });
  void (batchHistory ? batchHistory(action) : action()).catch(error => {
    finishResize();
    ElMessage.error(error instanceof Error ? error.message : "分组缩放失败");
  });
}

function moveResize(event: PointerEvent) {
  if (props.readOnly) return finishResize();
  const state = resize.value;
  if (!state || event.pointerId !== state.pointerId) return;
  if (flow.findNode(props.id) !== state.node) return finishResize();
  const point = flow.screenToFlowCoordinate({ x: event.clientX, y: event.clientY });
  resizeGroup(state, point.x - state.point.x, point.y - state.point.y, state.element);
}

function resizeByKey(event: KeyboardEvent, corner: ResizeCorner) {
  if (props.readOnly || resize.value || event.metaKey || event.ctrlKey || event.altKey) return;
  const dx = Number(event.key === "ArrowRight") - Number(event.key === "ArrowLeft");
  const dy = Number(event.key === "ArrowDown") - Number(event.key === "ArrowUp");
  if (!dx && !dy) return;
  event.preventDefault();
  event.stopPropagation();
  const node = flow.findNode(props.id);
  if (!node) return;
  const step = event.shiftKey ? 10 : 1;
  const action = () => {
    resizeGroup({ node, corner, position: { ...node.position }, ...node.dimensions }, dx * step, dy * step);
    return nextTick();
  };
  void (batchHistory ? batchHistory(action) : action()).catch(error => ElMessage.error(error instanceof Error ? error.message : "分组缩放失败"));
}

function resizeGroup(state: ResizeStart, offsetX: number, offsetY: number, element?: HTMLElement) {
  const children = flow.getNodes.value.filter(node => node.parentNode === props.id);
  const bounds = groupContentBounds(children);
  if (children.length && !bounds) return;
  const requestedWidth = state.width + offsetX * state.corner.x;
  const requestedHeight = state.height + offsetY * state.corner.y;
  // 对角固定，按子项实际边界分别限制四条边。移动左边或上边时补偿子项位置。
  const minWidth = bounds ? state.corner.x < 0 ? state.node.dimensions.width - bounds.left : bounds.right : 0;
  const minHeight = bounds ? state.corner.y < 0 ? state.node.dimensions.height - bounds.top : bounds.bottom : 0;
  const width = Math.max(120, requestedWidth, minWidth);
  const height = Math.max(80, requestedHeight, minHeight);
  if (element) moveResizeGrip(element, (requestedWidth - width) * state.corner.x, (requestedHeight - height) * state.corner.y, flow.viewport.value.zoom);
  const position = {
    x: state.position.x + (state.corner.x < 0 ? state.width - width : 0),
    y: state.position.y + (state.corner.y < 0 ? state.height - height : 0),
  };
  const dx = position.x - state.node.position.x;
  const dy = position.y - state.node.position.y;
  if (!dx && !dy && width === state.node.dimensions.width && height === state.node.dimensions.height) return;
  if (dx || dy) for (const child of children) {
    flow.updateNode(child.id, { position: { x: child.position.x - dx, y: child.position.y - dy } });
  }
  flow.updateNode(props.id, {
    position,
    style: { ...(typeof state.node.style === "object" ? state.node.style : {}), width: `${width}px`, height: `${height}px` },
  });
  state.node.dimensions = { width, height };
}

function finishResize(event?: PointerEvent) {
  const state = resize.value;
  if (!state || (event && event.pointerId !== state.pointerId)) return;
  resize.value = undefined;
  state.node.resizing = false;
  resetResizeGrip(state.element, event?.type === "pointerup");
  if (state.element.hasPointerCapture(state.pointerId)) state.element.releasePointerCapture(state.pointerId);
  state.resolve();
}

onBeforeUnmount(() => finishResize());
watch(() => props.readOnly, readOnly => {
  if (!readOnly) return;
  editingLabel.value = false;
  finishResize();
});

watch(
  () => props.readOnly ? [] : flow.getNodes.value.filter(node => node.parentNode === props.id),
  children => {
    if (props.readOnly) return;
    // ACT: 拖动期间保持分组框不变，松手后由画布统一贴合内容。
    children.forEach(node => { node.expandParent = false; });
  },
  { immediate: true },
);
</script>

<style lang="scss" scoped>
.groupNode {
  position: relative;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  border: 1px solid var(--el-border-color);
  border-radius: var(--el-border-radius-base);
  background: color-mix(in srgb, var(--groupColor, var(--el-fill-color-light)) var(--groupOpacity, 25%), transparent);

  &.selected {
    border-color: var(--canvasCardSelected, var(--el-color-primary));
    box-shadow: 0 0 0 max(0px, var(--selectionWidth, 2px) * 0.75 - 1px) var(--canvasCardSelected, var(--el-color-primary));

    .groupLabel {
      color: color-mix(in srgb, var(--canvasCardSelected, var(--el-color-primary)) 65%, var(--el-text-color-primary));
      font-weight: 500;
    }
  }

  &:hover,
  &.selected,
  &.resizing {
    .resizeCorner .gripMark { opacity: 1; }
  }

  .groupLabel,
  .groupLabelInput {
    position: absolute;
    left: 0;
    bottom: calc(100% + 8px);
    height: 22px;
    max-width: calc(100% / var(--titleScale));
    transform: scale(var(--titleScale));
    transform-origin: left bottom;
    line-height: 20px;
  }

  .groupLabel {
    color: var(--el-text-color-secondary);
    font-size: 12px;
    user-select: none;
    display: inline-block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .groupLabelInput {
    box-sizing: border-box;
    width: 100%;
    padding: 0 3px;
    border: 1px solid var(--el-color-primary);
    border-radius: var(--el-border-radius-small);
    outline: none;
    background: var(--el-bg-color);
    color: var(--el-text-color-primary);
    font-family: inherit;
    font-size: 12px;
  }

  .resizeCorner {
    position: absolute;
    width: 9px;
    height: 9px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 2px;
    background: transparent;
    touch-action: none;

    .gripMark {
      position: absolute;
      inset: -1px;
      border: 1px solid var(--el-color-primary);
      border-radius: inherit;
      background: var(--el-bg-color);
      opacity: 0;
      pointer-events: none;
    }

    &:focus-visible .gripMark { opacity: 1; }
    &.topLeft { top: -5px; left: -5px; cursor: nwse-resize; }
    &.topRight { top: -5px; right: -5px; cursor: nesw-resize; }
    &.bottomLeft { bottom: -5px; left: -5px; cursor: nesw-resize; }
    &.bottomRight { bottom: -5px; right: -5px; cursor: nwse-resize; }
  }
}
</style>
