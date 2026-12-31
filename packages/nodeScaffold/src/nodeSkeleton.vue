<template>
  <div v-if="documentTarget" class="nodeDocumentPlaceholder" :style="canvasSize" aria-hidden="true" />
  <teleport :to="documentTarget ?? 'body'" :disabled="!documentTarget">
  <div ref="skeletonElement" v-bind="$attrs" class="nodeSkeleton" :class="{ documentNode: documentTarget, resized: !!resizedStyle.height || !!mediaWidth, mediaSized: !!mediaWidth, resizing: !!resize }" :style="resizedStyle" @wheel.capture="zoomCanvas" @dblclick.stop="focusNode" @contextmenu="documentTarget && openMenu($event)" @pointerenter="engaged = true" @focusin="engaged = true">
    <el-dropdown
      v-if="interactive && menuAnchor"
      ref="menu"
      class="nodeContextMenu"
      trigger="contextmenu"
      virtualTriggering
      :virtualRef="menuAnchor"
      placement="bottom-start"
      :popperOptions="{ strategy: 'fixed', modifiers: [{ name: 'preventOverflow', options: { altAxis: true, padding: 8 } }] }"
      maxHeight="calc(100vh - 18px)"
      :showArrow="false"
      :showTimeout="0"
      :hideTimeout="0"
      @visibleChange="menuVisible = $event"
      @command="handleCommand">
      <template #dropdown>
        <el-dropdown-menu>
          <el-dropdown-item v-if="assetOutputs.length && saveNodeToAssets" command="saveAsset" :icon="IconLibraryPlus">保存到素材库</el-dropdown-item>
          <el-dropdown-item :divided="!!(assetOutputs.length && saveNodeToAssets)" command="rename" :icon="IconPencil">重命名</el-dropdown-item>
          <el-dropdown-item command="copy" :icon="IconCopy">复制节点</el-dropdown-item>
          <el-dropdown-item command="duplicate" :icon="IconCopyPlus">创建副本</el-dropdown-item>
          <el-dropdown-item command="delete" :icon="IconTrash">删除节点</el-dropdown-item>
          <el-dropdown-item divided command="clipboardAsset" :icon="IconCopy" :disabled="!copyAssetToClipboard || !clipboardAsset || copyingToClipboard">
            复制素材到剪贴板
          </el-dropdown-item>
          <el-dropdown-item command="clipboard" :icon="IconCopy" :disabled="!copyNodeToClipboard || copyingToClipboard">
            复制节点到剪贴板
          </el-dropdown-item>
          <component v-if="nodeMenuExtension && menuVisible" :is="nodeMenuExtension" :nodeId="nodeId" />
        </el-dropdown-menu>
      </template>
    </el-dropdown>
    <div
      v-if="interactive && (documentTarget || (topVisible && slotsVisible))"
      class="floatingSlot topSlot nodrag nopan nowheel"
      :style="slotStyle(true, topWidth)"
      @pointerdown.stop
      @mousedown.stop
      @dblclick.stop
      @keydown.stop
      @contextmenu.stop>
      <slot name="top">
        <el-card class="mediaToolbar" shadow="never" :bodyStyle="{ padding: '6px' }">
          <el-button
            :icon="IconLibraryPlus"
            :disabled="!assetOutputs.length || !saveNodeToAssets"
            text
            title="添加到素材库"
            aria-label="添加到素材库"
            @click.stop="handleCommand('saveAsset')">添加到素材库</el-button>
          <nodeSlotButtons><slot name="topActions" /></nodeSlotButtons>
          <el-divider direction="vertical" />
          <slot name="topRightActions" />
          <el-button
            :tag="downloadUrl ? 'a' : 'button'"
            :href="downloadUrl || undefined"
            :download="downloadFileName"
            :icon="IconDownload"
            :disabled="!downloadUrl"
            :loading="downloading"
            :aria-busy="downloading"
            text
            :title="downloading ? '正在保存…' : '下载'"
            aria-label="下载"
            @downloadstate="downloading = $event.detail"
            @click.stop />
          <el-button
            v-if="fullscreenVisible"
            :icon="IconMaximize"
            :disabled="!downloadUrl"
            text
            title="全屏"
            aria-label="全屏"
            @click.stop="emit('fullscreen')" />
        </el-card>
      </slot>
    </div>
    <div
      v-if="interactive && (($slots.bottom && showPanel) || showBottomButtons)"
      class="floatingSlot bottomSlot nodrag nopan nowheel"
      :style="slotStyle(false, $slots.bottom && showPanel ? bottomWidth : 'max-content')"
      @pointerdown.stop
      @mousedown.stop
      @dblclick.stop
      @keydown.stop
      @contextmenu.stop>
      <slot v-if="showPanel" name="bottom" />
      <el-card v-if="showBottomButtons" class="mediaToolbar" shadow="never" :bodyStyle="{ padding: '6px' }">
        <nodeSlotButtons position="bottom" />
      </el-card>
    </div>
    <div v-show="!documentTarget" class="titleBar" :class="{ touchDetail: interactive && (titleDetail || updateLabel) && !node.selected }">
      <component :is="icon ?? IconBox" class="titleIcon" :size="16" aria-hidden="true" />
      <input
        v-if="editingLabel && interactive"
        ref="labelInput"
        v-model="labelDraft"
        class="labelInput nodrag nopan"
        aria-label="节点名称"
        @pointerdown.stop
        @mousedown.stop
        @dblclick.stop
        @keydown.stop
        @keydown.enter="confirmLabel"
        @keydown.esc.prevent="editingLabel = false"
        @blur="saveLabel" />
      <span
        v-else
        class="labelText"
        :tabindex="interactive ? 0 : undefined"
        :title="interactive ? `${label}（双击编辑名称）` : label"
        @dblclick="interactive && ($event.stopPropagation(), editLabel())"
        @keydown.enter.stop.prevent="editLabel">
        {{ label }}
      </span>
      <span v-if="(titleDetail || updateLabel) && !processingTask?.cancel" class="titleDetail" dir="ltr">
        <span class="detailValue">{{ titleDetail }}</span>
        <span v-if="updateLabel" class="updateDot" role="img" :aria-label="updateLabel" />
      </span>
      <div v-if="processingTask?.cancel" class="nodeActions processingActions nodrag nopan" @pointerdown.stop @mousedown.stop @dblclick.stop>
        <el-button text :icon="IconPlayerStopFilled" :loading="processingTask.cancelling" :disabled="processingTask.cancelling"
          :title="processingTask.cancelling ? '正在取消…' : '取消处理'" :aria-label="processingTask.cancelling ? '正在取消…' : '取消处理'" @click.stop="processingTask.cancel()" />
      </div>
      <div v-else-if="interactive && engaged" class="nodeActions nodrag nopan" @pointerdown.stop @mousedown.stop @dblclick.stop>
        <el-button
          :icon="IconRefresh"
          :loading="loading || reloading"
          :disabled="loading || !reloadRemoteNode"
          text
          title="刷新节点"
          aria-label="刷新节点"
          @click.stop="reloadNode" />
        <slot name="titleActions" />
        <el-button :icon="IconTrash" text title="移除节点" aria-label="移除节点" @click.stop="deleteNode" :loading="deleting" />
        <el-button class="moreAction" :icon="IconDots" text title="更多操作" aria-label="更多操作" aria-haspopup="menu" @click.stop="openMenu" />
      </div>
    </div>
    <div
      class="cardContainer"
      :class="{ targetZones: !readOnly && !loading && !documentTarget && !localStartHandle }"
      :style="mediaWidth ? { flex: 'none', height: `${(mediaWidth - 18) / mediaAspect! + 18}px` } : undefined">
      <span v-if="documentTarget && (titleDetail || updateLabel)" class="documentDetail" dir="ltr">
        <span class="detailValue">{{ titleDetail }}</span>
        <span v-if="updateLabel" class="updateDot" role="img" :aria-label="updateLabel" />
      </span>
      <!-- ACT: 卡片直接写成与 el-card 相同的结构和类名，不为每个节点多建一个组件实例；样式仍来自 Element Plus。 -->
      <div
        v-loading="processingText && $slots.processingMask ? false : loadingOptions"
        class="el-card is-never-shadow contentCard"
        :class="{ selected: node.selected || connectionTarget, processingCard: !!processingTask }"
        :aria-busy="processing ? true : undefined"
        :aria-label="processingText"
        :style="{ minHeight: `${cardHeight}px` }">
        <div class="el-card__body" :style="{ padding: '8px' }">
          <div v-if="loading" class="loadingContent" role="status" aria-label="节点加载中">
            <icon-loader2 class="loadingIcon" :size="24" aria-hidden="true" />
            <span>加载中...</span>
          </div>
          <template v-else-if="previewReady || documentTarget">
            <div v-if="processingTask" class="processingContent" inert><slot /></div>
            <slot v-else />
          </template>
        </div>
        <transition v-if="$slots.processingMask || $slots.statusMask" appear v-bind="maskTransition">
          <slot v-if="processingText" name="processingMask" :text="processingText" />
          <slot v-else-if="!processing && !loading && (previewReady || documentTarget)" name="statusMask" />
        </transition>
      </div>
      <div
        v-for="group in handleGroups"
        :key="group.type"
        class="handleLayer"
        :class="{ [group.position]: group.items.length && interactive && !loading && !documentTarget && !connectionStartHandle }">
        <handle
          v-for="(item, index) in group.items"
          :id="item.id"
          :key="item.id"
          v-show="!documentTarget"
          class="nodeHandle"
          :class="{
            connected: isHandleConnected(item),
            connectedNodeActive: isHandleNodeActive(item),
            linking: localStartHandle?.id === item.id && localStartHandle.type === group.type,
          }"
          :type="group.type"
          :connectable="interactive && !loading"
          :position="group.position"
          :isValidConnection="validateConnection"
          :data-connection-status="getHandleStatus(item)"
          :style="getHandleStyle(index, group.items.length)"
          :title="`${item.label ?? item.id} · ${Array.isArray(item.dataType) ? item.dataType.join(' / ') : item.dataType}`"
          :aria-label="`${item.label ?? item.id} · ${Array.isArray(item.dataType) ? item.dataType.join(' / ') : item.dataType}`"
          @pointermove="moveHandle"
          @pointerleave="resetHandle"
          @pointercancel="resetHandle">
          <component :is="isHandleConnected(item) ? IconCircleDot : IconCircleDashed" v-if="engaged || selectionLinkVisible || isHandleConnected(item) || getHandleStatus(item)" class="handleIcon" :size="18" aria-hidden="true" />
        </handle>
      </div>
      <button
        v-if="interactive && !loading && !documentTarget"
        class="resizeCorner nodrag nopan"
        type="button"
        aria-label="调整节点大小（方向键微调）"
        @pointerdown.stop.prevent="startResize"
        @pointermove.stop="moveResize"
        @pointerup.stop="finishResize"
        @pointercancel="finishResize"
        @lostpointercapture="finishResize"
        @keydown.stop="resizeWithKeyboard"
        @mousedown.stop
        @click.stop
        @dblclick.stop>
        <span class="gripMark" aria-hidden="true" />
      </button>
    </div>
  </div>
  </teleport>
</template>

<script setup lang="ts">
import { computed, inject, nextTick, onScopeDispose, provide, ref, shallowRef, useSlots, watch, watchEffect, type Component, type ShallowRef } from "vue";
import { Handle, Position, getTransformForBounds, pointToRendererPoint, useNode, useVueFlow, wheelDelta } from "@vue-flow/core";
import {
  IconRefresh,
  IconTrash,
  IconCopy,
  IconCopyPlus,
  IconLibraryPlus,
  IconDownload,
  IconMaximize,
  IconBox,
  IconCircleDashed,
  IconCircleDot,
  IconLoader2,
  IconPlayerStopFilled,
  IconDots,
  IconPencil,
} from "@tabler/icons-vue";
import { ElCard, ElButton, ElDivider, ElDropdown, ElDropdownMenu, ElDropdownItem, ElLoading, ElMessage } from "element-plus";
import type { DropdownInstance } from "element-plus";
import { getAssetOutputs, validateConnection } from "./connection";
import { moveResizeGrip, resetResizeGrip } from "./resizeGrip";
import { useNodeEvent } from "./nodeEvent";
import { useOffscreen } from "./useOffscreen";
import { useMaskTransition } from "./maskTransition";
import { useNodeSlots } from "./nodeSlots";
import nodeSlotButtons from "./nodeSlotButtons";
import type { NodeConnectionFeedback, NodeData, NodeHandle } from "./connection";
import type { NodeOutput } from "./values";
import type { NodeDocumentContext } from "./nodeDocument";

defineOptions({ inheritAttrs: false });

const topVisible = defineModel<boolean>("topVisible", { default: false });
const bottomVisible = defineModel<boolean>("bottomVisible", { default: false });
const emit = defineEmits<{ fullscreen: []; slotBusyChange: [busy: boolean] }>();
const vLoading = ElLoading.directive;
const downloading = ref(false);
const props = withDefaults(
  defineProps<
    NodeData & {
      icon?: Component;
      titleDetail?: string;
      updateLabel?: string;
      loading?: boolean;
      /** true 只显示加载遮罩；文字在遮罩上显示进度，节点仍可操作；对象会锁住节点，取消按钮移到标题栏。 */
      processing?: boolean | string | { text: string; cancelling?: boolean; cancel?: () => void };
      readOnly?: boolean;
      previewReady?: boolean;
      topWidth?: string | number;
      bottomWidth?: string | number;
      slotDisabled?: boolean;
      slotHidden?: boolean;
      downloadUrl?: string;
      downloadName?: string;
      fullscreenVisible?: boolean;
      mediaAspect?: number;
    }
  >(),
  {
    label: "未命名节点",
    handles: () => [],
    outputs: () => ({}),
    processing: false,
    previewReady: true,
    readOnly: false,
    fullscreenVisible: true,
    topWidth: "20vw",
    bottomWidth: "20vw",
  }
);
const downloadFileName = computed(() => {
  const extension = props.downloadName?.match(/\.[a-zA-Z0-9]{1,10}$/)?.[0] ?? "";
  let name = props.label.trim().replace(/[<>:"/\\|?*\u0000-\u001f\u007f-\u009f]/g, "_").replace(/[. ]+$/, "");
  if (extension && name.toLowerCase().endsWith(extension.toLowerCase())) name = name.slice(0, -extension.length);
  if (/^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i.test(name)) name = `_${name}`;
  // 桌面保存接口限 240 个字符，按 UTF-8 字节截取以兼顾文件系统限制，并为扩展名留出空间。
  const { read } = new TextEncoder().encodeInto(name, new Uint8Array(240 - extension.length));
  return (name.slice(0, read).replace(/[. ]+$/, "") || "未命名节点") + extension;
});
const processingTask = computed(() => typeof props.processing === "object" ? props.processing : undefined);
const interactive = computed(() => !props.readOnly && !processingTask.value);
const processingText = computed(() => processingTask.value?.text ?? (typeof props.processing === "string" ? props.processing : undefined));
const loadingOptions = computed(() => processingText.value ? { text: processingText.value } : !!props.processing);
const handleGroups = computed(() => [
  { type: "target" as const, position: Position.Left, items: props.handles.filter((item) => item.type === "target") },
  { type: "source" as const, position: Position.Right, items: props.handles.filter((item) => item.type === "source") },
]);
const cardHeight = computed(() => Math.max(100, ...handleGroups.value.map((group) => (group.items.length + 1) * 44)));
const { id: nodeId, node } = useNode();
const documentContext = inject<NodeDocumentContext | undefined>("nodeDocument", undefined);
const documentTarget = computed(() => interactive.value ? documentContext?.targets.get(nodeId) : undefined);
const skeletonElement = ref<HTMLElement>();
const canvasSize = shallowRef<{ width: string; height: string }>();
let documentLease: symbol | undefined;
function mountDocument(target: HTMLElement) {
  if (!interactive.value) throw new Error("只读节点不能挂载到工作区文档");
  const element = skeletonElement.value;
  if (!documentContext || !element || !target.isConnected) throw new Error("节点视图尚未就绪");
  if (!documentTarget.value) canvasSize.value = {
    width: `${element.offsetWidth || node.dimensions.width || 220}px`,
    height: `${element.offsetHeight || node.dimensions.height || 128}px`,
  };
  const lease = Symbol();
  documentLease = lease;
  // ACT: 只移动原节点的界面，保留画布中的运行实例和尺寸；同一节点仅允许一个文档显示位置。
  documentContext.targets.set(nodeId, target);
  return () => {
    if (documentLease !== lease) return;
    documentLease = undefined;
    documentContext.targets.delete(nodeId);
    void nextTick(() => {
      if (!documentTarget.value) updateNodeInternals([nodeId]);
    });
  };
}
watch(() => interactive.value && !props.loading, available => {
  if (!available) {
    if (documentContext?.mounts.get(nodeId) === mountDocument) documentContext.mounts.delete(nodeId);
  } else documentContext?.mounts.set(nodeId, mountDocument);
}, { immediate: true });
onScopeDispose(() => {
  documentLease = undefined;
  if (documentContext?.mounts.get(nodeId) !== mountDocument) return;
  documentContext.mounts.delete(nodeId);
  documentContext.targets.delete(nodeId);
});
const selectionConnection = inject<ShallowRef<NodeConnectionFeedback | undefined> | undefined>("selectionConnection", undefined);
const selectionLinkVisible = inject<ShallowRef<boolean> | undefined>("selectionLinkVisible", undefined);
// 悬停才出现的标题栏按钮和端口图标，到指针第一次移到节点上、键盘焦点进入或在纯触屏设备上才创建：
// 几百个节点同屏时，这些平时看不见的按钮和图标占了近一半的页面元素。已连接、正在连线和选区连线时的端口图标照常显示。
const engaged = ref(globalThis.matchMedia?.("(any-pointer: coarse) and (hover: none)").matches ?? false);
const nodeEvent = useNodeEvent();
if (!props.readOnly) node.isValidTargetPos = (...args) => interactive.value && nodeEvent.emit("canConnect", ...args);
const {
  d3Zoom,
  d3Selection,
  zoomActivationKeyCode,
  zoomOnPinch,
  setViewport,
  minZoom,
  maxZoom,
  viewport,
  dimensions,
  vueFlowRef,
  addNodes,
  addEdges,
  toObject,
  getNodes,
  getSelectedNodes,
  findNode,
  addSelectedNodes,
  removeSelectedElements,
  removeNodes,
  removeEdges,
  updateNodeInternals,
  screenToFlowCoordinate,
  connectionLookup,
  connectionStartHandle,
  connectionEndHandle,
  connectionStatus,
  onPaneClick,
  onPaneContextMenu,
  onSelectionContextMenu,
  onConnectStart,
  onMoveStart,
  onNodeContextMenu,
  onNodeDragStart,
  onNodeClick,
  onSelectionStart,
} = useVueFlow();
const batchHistory = inject<((action: () => Promise<void>) => Promise<void>) | undefined>("batchCanvasHistory", undefined);
// 卡片边框 2px 与内边距 16px 之外的内容区按媒体比例铺满；拖动卡片高度不能低于端口所需高度。
const mediaMinWidth = computed(() => Math.max(160, (cardHeight.value - 18) * (props.mediaAspect || 0) + 18));
// 媒体节点只取保存的宽度，高度由比例计算，未缩放时内容高 240。
// 高度写在 cardContainer：el-card 自带全属性过渡，直接改卡片高度会让缩放滞后。
const mediaWidth = computed(() => {
  const aspect = props.mediaAspect;
  if (!aspect || !Number.isFinite(aspect) || documentTarget.value) return;
  const style = typeof node.style === "function" ? node.style(node) : node.style;
  const width = props.readOnly ? NaN : Number.parseFloat(String(style?.width));
  return Math.max(mediaMinWidth.value, Number.isFinite(width) ? width : 240 * aspect + 18);
});
const resizedStyle = computed(() => {
  if (mediaWidth.value) return { width: `${mediaWidth.value}px` };
  const style = typeof node.style === "function" ? node.style(node) : node.style;
  return props.readOnly || documentTarget.value ? {} : {
    ...(style?.width ? { width: style.width } : {}),
    ...(style?.height ? { height: style.height } : {}),
  };
});
const resize = shallowRef<{
  element: HTMLElement;
  pointerId: number;
  point: { x: number; y: number };
  width: number;
  height: number;
  resolve: () => void;
}>();

function startResize(event: PointerEvent) {
  if (!interactive.value || props.loading || documentTarget.value || event.button !== 0 || resize.value) return;
  const element = event.currentTarget as HTMLElement;
  const skeleton = skeletonElement.value;
  if (!skeleton) return;
  resetResizeGrip(element);
  const action = () => new Promise<void>(resolve => {
    resize.value = {
      element, pointerId: event.pointerId,
      point: screenToFlowCoordinate({ x: event.clientX, y: event.clientY }),
      width: skeleton.offsetWidth, height: skeleton.offsetHeight, resolve,
    };
    node.resizing = true;
    element.setPointerCapture(event.pointerId);
  });
  void (batchHistory ? batchHistory(action) : action()).catch(error => {
    finishResize();
    ElMessage.error(error instanceof Error ? error.message : "节点缩放失败");
  });
}

function setNodeSize(base: { width: number; height: number }, dx: number, dy: number) {
  const titleHeight = skeletonElement.value?.querySelector<HTMLElement>(".titleBar")?.offsetHeight ?? 32;
  const style = typeof node.style === "function" ? node.style(node) : node.style;
  const aspect = mediaWidth.value && props.mediaAspect;
  if (!aspect) {
    const width = Math.max(160, base.width + dx);
    const height = Math.max(cardHeight.value + titleHeight, base.height + dy);
    node.style = { ...style, width: `${width}px`, height: `${height}px` };
    return { x: base.width + dx - width, y: base.height + dy - height };
  }
  // 媒体节点锁定比例：按位移更大的方向换算宽度；保存高度供媒体清空后保持外框。
  const requested = base.width + (Math.abs(dx) >= Math.abs(dy * aspect) ? dx : dy * aspect);
  const width = Math.max(mediaMinWidth.value, requested);
  node.style = { ...style, width: `${width}px`, height: `${(width - 18) / aspect + 18 + titleHeight}px` };
  return { x: requested - width, y: (requested - width) / aspect };
}

function moveResize(event: PointerEvent) {
  const state = resize.value;
  if (!state || event.pointerId !== state.pointerId) return;
  if (!interactive.value || props.loading || documentTarget.value || findNode(nodeId) !== node) return finishResize();
  const point = screenToFlowCoordinate({ x: event.clientX, y: event.clientY });
  const excess = setNodeSize(state, point.x - state.point.x, point.y - state.point.y);
  moveResizeGrip(state.element, excess.x, excess.y, viewport.value.zoom);
}

function finishResize(event?: PointerEvent) {
  const state = resize.value;
  if (!state || (event && event.pointerId !== state.pointerId)) return;
  resize.value = undefined;
  node.resizing = false;
  resetResizeGrip(state.element, event?.type === "pointerup");
  if (state.element.hasPointerCapture(state.pointerId)) state.element.releasePointerCapture(state.pointerId);
  state.resolve();
}

function resizeWithKeyboard(event: KeyboardEvent) {
  if (!interactive.value || props.loading || documentTarget.value || resize.value) return;
  const skeleton = skeletonElement.value;
  if (!skeleton || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
  event.preventDefault();
  resetResizeGrip(event.currentTarget as HTMLElement);
  const dx = event.key === "ArrowLeft" ? -10 : event.key === "ArrowRight" ? 10 : 0;
  const dy = event.key === "ArrowUp" ? -10 : event.key === "ArrowDown" ? 10 : 0;
  setNodeSize({ width: skeleton.offsetWidth, height: skeleton.offsetHeight }, dx, dy);
}

onScopeDispose(() => finishResize());
watch(() => [interactive.value, props.loading, documentTarget.value], () => finishResize());
const localStartHandle = computed(() => (connectionStartHandle.value?.nodeId === nodeId ? connectionStartHandle.value : undefined));
// 输入命中区按卡片高度均分，起点相对 18px 端口的左上角计算。
function getHandleStyle(index: number, count: number) {
  const position = (index + 1) / (count + 1);
  return {
    top: `${position * 100}%`,
    "--zoneTop": `calc(9px + ${(index / count - position) * 100}cqh)`,
    "--zoneHeight": `${100 / count}cqh`,
  };
}
const localEndHandle = computed(() => (connectionEndHandle.value?.nodeId === nodeId ? connectionEndHandle.value : undefined));
const localSelectionConnection = computed(() => (selectionConnection?.value?.nodeId === nodeId ? selectionConnection.value : undefined));
// 预连接（松手即可连上）时，卡片边框按选中样式高亮。
const connectionTarget = computed(() => (!!localEndHandle.value && connectionStatus.value === "valid") || localSelectionConnection.value?.status === "valid");
// 结果没变就沿用原来的集合：Vue Flow 点选节点时会整张重建连线查找表，渲染里直接查表的话，画布上所有节点都会跟着重新渲染。
function keepSet(previous: Set<string> | undefined, next: Set<string>) {
  return previous?.size === next.size && [...next].every((key) => previous.has(key)) ? previous : next;
}
const connectedHandles = computed<Set<string>>((previous) => keepSet(previous, new Set(
  props.handles.filter((item) => connectionLookup.value.get(`${nodeId}-${item.type}-${item.id}`)?.size).map((item) => `${item.type}-${item.id}`)
)));
// 自己或连线另一端的节点被选中、拖动时，这一端的端口高亮。
const activeHandles = computed<Set<string>>((previous) => keepSet(previous, new Set(props.handles.filter((item) => {
  const connections = connectionLookup.value.get(`${nodeId}-${item.type}-${item.id}`);
  if (!connections?.size) return false;
  if (node.selected || node.dragging) return true;
  return [...connections.values()].some((connection) => {
    const otherNode = findNode(item.type === "source" ? connection.target : connection.source);
    return otherNode?.selected || otherNode?.dragging;
  });
}).map((item) => `${item.type}-${item.id}`))));

const rememberCanvasView = inject<(() => void) | undefined>("rememberCanvasView", undefined);
const fitCanvasView = inject<ReturnType<typeof useVueFlow>["fitView"]>("fitCanvasView");
async function focusNode(event: MouseEvent) {
  if (documentTarget.value || processingTask.value) return;
  const element = event.currentTarget as HTMLElement;
  await nextTick();
  const flowElement = vueFlowRef.value;
  if (!flowElement || !element.isConnected) return;
  if (fitCanvasView) {
    rememberCanvasView?.();
    await fitCanvasView({ nodes: [node.id], padding: 0.2, duration: 300 });
    return;
  }
  const flowRect = flowElement.getBoundingClientRect();
  if (flowRect.width <= 0 || flowRect.height <= 0) return;
  const rects = [element, ...element.querySelectorAll<HTMLElement>(":scope > .floatingSlot")]
    .filter((item) => item.getClientRects().length)
    .map((item) => item.getBoundingClientRect());
  const left = Math.min(...rects.map((rect) => rect.left));
  const top = Math.min(...rects.map((rect) => rect.top));
  const origin = pointToRendererPoint({ x: left - flowRect.left, y: top - flowRect.top }, viewport.value);
  const targetViewport = getTransformForBounds(
    {
      ...origin,
      width: (Math.max(...rects.map((rect) => rect.right)) - left) / viewport.value.zoom,
      height: (Math.max(...rects.map((rect) => rect.bottom)) - top) / viewport.value.zoom,
    },
    flowRect.width, flowRect.height, minZoom.value, maxZoom.value, 0.2
  );
  rememberCanvasView?.();
  await setViewport(targetViewport, { duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 300 });
}

function zoomCanvas(event: WheelEvent) {
  if (documentTarget.value) return;
  if (document.fullscreenElement) return;
  if (!(zoomActivationKeyCode.value === true || (event.ctrlKey && zoomOnPinch.value)) || !d3Zoom.value || !d3Selection.value) return;
  const bounds = d3Selection.value.node()?.getBoundingClientRect();
  if (!bounds) return;
  event.preventDefault();
  event.stopPropagation();
  d3Zoom.value.scaleBy(d3Selection.value, 2 ** wheelDelta(event), [event.clientX - bounds.left, event.clientY - bounds.top]);
}

// 选中、拖动、打开浮层或挂到文档中的节点始终绘制。
// 节点内容通过 nodeVisible 得知自己是否在视口附近，视口外的节点不换缩略图档位，也不为放大读取原文件。
// nodeInViewport 只看节点有没有露在视口里：选中的节点移出视口后同样为 false，全选时画面外的节点据此不为选中读取原文件。
const offscreen = useOffscreen(node, skeletonElement, () => !!(node.selected || node.dragging || topVisible.value || bottomVisible.value || documentTarget.value));
provide("nodeVisible", offscreen.visible);
provide("nodeInViewport", offscreen.inView);
const canvasActive = inject<ShallowRef<boolean> | undefined>("canvasActive", undefined);
const maskTransition = useMaskTransition(() => !!documentTarget.value || (canvasActive?.value !== false && offscreen.inView.value));
const slotsHiddenByInteraction = ref(false);
// ACT: 多选只操作节点；未选中的节点仍可通过 v-model 主动打开槽位。
const slotsVisible = computed(() => !slotsHiddenByInteraction.value && (!node.selected || getSelectedNodes.value.length <= 1));
const slotControls = useNodeSlots(node, props, interactive, busy => emit("slotBusyChange", busy));
const showPanel = computed(() => !!documentTarget.value || (bottomVisible.value && slotsVisible.value));
const showBottomButtons = computed(() =>
  (documentTarget.value || (node.selected && slotsVisible.value)) && slotControls.bottom.value.length > 0);
const slots = useSlots();
const slotArea = inject<ShallowRef<Pick<DOMRect, "left" | "top" | "right" | "bottom"> | undefined> | undefined>("canvasSlotArea", undefined);
// 保留节点内的键盘和拖动边界。只抵消 Vue Flow 缩放，按工具栏以外的屏幕像素定位。
function slotStyle(above: boolean, size: string | number) {
  if (documentTarget.value) return;
  const { x, y, zoom } = viewport.value;
  const { left, right, top, bottom } = slotArea?.value ?? {
    left: 16, right: dimensions.value.width - 16, top: 16, bottom: dimensions.value.height - 16,
  };
  const width = Math.max(1, right - left);
  const height = Math.max(1, bottom - top);
  const center = x + (node.computedPosition.x + node.dimensions.width / 2) * zoom;
  const origin = y + node.computedPosition.y * zoom;
  const end = origin + node.dimensions.height * zoom;
  // 小窗为单行提示词、模型和生成操作保留空间。极矮时仍允许在卡片内滚动。
  const maxHeight = above ? Math.floor(height * 0.26) : Math.max(Math.floor(height * 0.56), Math.min(114, height - 50), 76);
  // 一行按钮 32px，内边距与边框共 14px。空间有限时优先保留整行，剩下的内容在工具条内滚动。
  const toolbarHeight = 14 + Math.max(1, Math.floor((maxHeight - 14) / 32)) * 32;
  const dx = `clamp(${left - center}px, -50%, calc(${right - center}px - 100%))`;
  // 只左右避让，垂直空间不足时让槽位随节点移出视口，避免遮挡节点。
  const dy = above ? "calc(-100% - 12px)" : "12px";
  // 节点平移出视口后允许浮层一起移走，不把屏幕外的编辑器留在其他节点上方。
  const outside = end < 0 || origin > dimensions.value.height || center < -node.dimensions.width * zoom / 2 ||
    center > dimensions.value.width + node.dimensions.width * zoom / 2;
  return {
    width: typeof size === "number" ? `${size}px` : size,
    maxWidth: `${width}px`,
    maxHeight: `${above && !slots.top ? toolbarHeight : Math.max(46, maxHeight)}px`,
    "--nodePanelHeight": `${maxHeight}px`,
    top: above ? "0" : "100%",
    bottom: "auto",
    transformOrigin: "0 0",
    transform: `scale(${1 / zoom}) translate(${outside ? "-50%" : dx}, ${dy})`,
    overflow: "auto",
  };
}
onSelectionStart(() => {
  slotsHiddenByInteraction.value = true;
});
onNodeDragStart(({ nodes }) => {
  if (nodes.some((item) => item.id === nodeId)) slotsHiddenByInteraction.value = true;
});
onNodeClick(({ node: clickedNode }) => {
  if (clickedNode.id === nodeId) slotsHiddenByInteraction.value = false;
});
const editingLabel = ref(false);
const labelDraft = ref("");
const labelInput = ref<HTMLInputElement>();

const reloadRemoteNode = inject<((type: string) => Promise<void>) | undefined>("reloadRemoteNode", undefined);
const nodeMenuExtension = inject<Component | undefined>("nodeMenuExtension", undefined);
const menuVisible = ref(false);
const reloading = ref(false);
const deleting = ref(false);
const menu = ref<DropdownInstance>();
const menuAnchor = shallowRef<{ getBoundingClientRect: () => DOMRect }>();
onPaneClick(() => menu.value?.handleClose());
onPaneContextMenu(() => menu.value?.handleClose());
onSelectionContextMenu(() => menu.value?.handleClose());
onConnectStart(() => menu.value?.handleClose());
onMoveStart(() => menu.value?.handleClose());
onNodeContextMenu(({ event, node }) => {
  if (node.id === nodeId) void openMenu(event);
  else menu.value?.handleClose();
});

async function reloadNode() {
  if (!interactive.value || !reloadRemoteNode || reloading.value) return;
  reloading.value = true;
  try {
    await reloadRemoteNode(node.type);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "节点刷新失败");
  } finally {
    reloading.value = false;
  }
}

async function openMenu(event: MouseEvent | TouchEvent) {
  if (!interactive.value) return;
  event.preventDefault();
  if (documentTarget.value) event.stopPropagation();
  menu.value?.handleClose();
  const point = "changedTouches" in event ? event.changedTouches[0] : event;
  if (!point) return;
  menuAnchor.value = { getBoundingClientRect: () => new DOMRect(point.clientX, point.clientY, 0, 0) };
  await nextTick();
  menu.value?.handleOpen();
}

async function deleteNode() {
  if (!interactive.value || deleting.value) return;
  deleting.value = true;
  try {
    await nodeEvent.emit("delete");
    removeNodes(nodeId);
  } catch (error) {
    const message = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
    ElMessage.error(message || (error instanceof Error ? error.message : "节点删除失败"));
  } finally {
    deleting.value = false;
  }
}

const copyNodeToClipboard = inject<((node: { type?: string; data: NodeData }) => Promise<void>) | undefined>("copyNodeToClipboard", undefined);
// 哪些素材能放进剪贴板由宿主决定：浏览器只放得下文字和图片，桌面端还能复制视频、音频等文件。
const canCopyAssetToClipboard = inject<((output: NodeOutput) => boolean) | undefined>("canCopyAssetToClipboard", undefined);
const copyAssetToClipboard = inject<((output: NodeOutput) => Promise<void>) | undefined>("copyAssetToClipboard", undefined);
const copyingToClipboard = ref(false);
const saveNodeToAssets = inject<((label: string, outputs: { label: string; output: NodeOutput }[]) => void) | undefined>(
  "saveNodeToAssets",
  undefined
);
const assetOutputs = computed(() => getAssetOutputs(props));
const clipboardAsset = computed(() => assetOutputs.value.find(({ output }) => canCopyAssetToClipboard?.(output))?.output);

async function handleCommand(command: string) {
  if (!interactive.value) return;
  if (command === "saveAsset") saveNodeToAssets?.(props.label, assetOutputs.value);
  if (command === "rename") void editLabel();
  if (command === "clipboardAsset" && copyAssetToClipboard && clipboardAsset.value && !copyingToClipboard.value) {
    copyingToClipboard.value = true;
    try {
      await copyAssetToClipboard(clipboardAsset.value);
      ElMessage.success("已复制到剪贴板");
    } catch (error) {
      ElMessage.error(error instanceof Error ? error.message : "素材复制失败");
    } finally {
      copyingToClipboard.value = false;
    }
  }
  if (command === "clipboard" && copyNodeToClipboard && !copyingToClipboard.value) {
    copyingToClipboard.value = true;
    try {
      const patch = await nodeEvent.emit("copy");
      const data = { ...node.data, ...patch };
      await copyNodeToClipboard({ type: node.type, data });
      ElMessage.success("已复制到剪贴板");
    } catch (error) {
      ElMessage.error(error instanceof Error ? error.message : "节点复制失败");
    } finally {
      copyingToClipboard.value = false;
    }
  }
  if (command === "delete") void deleteNode();
  if (command === "copy" || command === "duplicate") {
    let data: NodeData;
    try {
      const patch = await nodeEvent.emit("copy");
      data = JSON.parse(JSON.stringify({ ...node.data, ...patch }));
    } catch (error) {
      ElMessage.error(error instanceof Error ? error.message : "节点复制失败");
      return;
    }
    if (findNode(nodeId) !== node) return;
    const id = crypto.randomUUID();
    const incomingEdges = command === "duplicate" ? toObject().edges.filter((edge) => edge.target === nodeId) : [];
    const copyPosition = { x: node.position.x, y: node.position.y + node.dimensions.height + 32 };
    const nearbyNodes = getNodes.value
      .filter(
        (item) =>
          item.parentNode === node.parentNode &&
          item.position.x < copyPosition.x + node.dimensions.width &&
          item.position.x + item.dimensions.width > copyPosition.x
      )
      .sort((a, b) => a.position.y - b.position.y);
    for (const item of nearbyNodes) {
      if (copyPosition.y < item.position.y + item.dimensions.height + 32 && copyPosition.y + node.dimensions.height + 32 > item.position.y)
        copyPosition.y = item.position.y + item.dimensions.height + 32;
    }
    removeSelectedElements();
    addNodes({
      id,
      zIndex: node.zIndex,
      type: node.type,
      position: copyPosition,
      data: { ...data, label: `${props.label} - 副本` },
      parentNode: node.parentNode,
    });
    await nextTick();
    addSelectedNodes([findNode(id)!]);
    addEdges(incomingEdges.map((edge) => ({ ...JSON.parse(JSON.stringify(edge)), id: crypto.randomUUID(), target: id, selected: false })));
  }
}

async function editLabel() {
  if (!interactive.value) return;
  labelDraft.value = props.label;
  editingLabel.value = true;
  await nextTick();
  labelInput.value?.select();
}

function saveLabel() {
  if (!interactive.value || !editingLabel.value) return;
  const label = labelDraft.value.trim();
  if (label) node.data.label = label;
  editingLabel.value = false;
}

function confirmLabel(event: KeyboardEvent) {
  if (!interactive.value || event.isComposing) return;
  event.preventDefault();
  saveLabel();
}

function moveHandle(event: PointerEvent) {
  if (event.pointerType === "touch" || connectionStartHandle.value) return;
  const element = event.currentTarget as HTMLElement;
  const rect = element.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  // 以 Handle 中心为原点，按画布缩放还原距离，限制总偏移半径为 6px。
  const x = ((event.clientX - rect.left - rect.width / 2) / rect.width) * 18;
  const y = ((event.clientY - rect.top - rect.height / 2) / rect.height) * 18;
  const strength = Math.min(0.3, 6 / (Math.hypot(x, y) || 1));
  element.style.setProperty("--handleX", `${x * strength}px`);
  element.style.setProperty("--handleY", `${y * strength}px`);
}

function resetHandle(event: PointerEvent) {
  const element = event.currentTarget as HTMLElement;
  element.style.removeProperty("--handleX");
  element.style.removeProperty("--handleY");
}

function isHandleConnected(item: NodeHandle) {
  return connectedHandles.value.has(`${item.type}-${item.id}`);
}

function isHandleNodeActive(item: NodeHandle) {
  return activeHandles.value.has(`${item.type}-${item.id}`);
}

function getHandleStatus(item: NodeHandle) {
  const selection = localSelectionConnection.value;
  if (selection?.handles.some((handle) => handle.id === item.id && handle.type === item.type)) return selection.status;
  const target = localEndHandle.value;
  return target?.id === item.id && target.type === item.type ? connectionStatus.value : null;
}

watchEffect(() => {
  if (props.readOnly || props.loading) return;
  // 仅同步端口快照供跨节点校验；端口状态由具体 node 维护。
  if (JSON.stringify(node.data.handles) !== JSON.stringify(props.handles)) node.data.handles = props.handles.map((item) => ({ ...item }));
});
watchEffect(() => {
  if (props.readOnly || props.loading) return;
  // 输出由 node 持有，画布仅共享当前值；不使用 JSON 比较或触发端口重测。
  node.data.outputs = props.outputs;
});
// 比较内容，避免内联数组的新引用触发渲染循环。
watch(
  () => JSON.stringify([props.label, props.handles, props.readOnly]),
  () => {
    if (props.readOnly || props.loading) return;
    removeEdges((edges) =>
      edges.filter(
        (edge) =>
          (edge.source === nodeId && !props.handles.some((item) => item.type === "source" && item.id === edge.sourceHandle)) ||
          (edge.target === nodeId && !props.handles.some((item) => item.type === "target" && item.id === edge.targetHandle))
      )
    );
    if (!documentTarget.value) updateNodeInternals([nodeId]);
  },
  { flush: "post" }
);
</script>

<style scoped>
/* ACT: VueFlow 会把保存的 style 宽高写到外层；媒体节点的尺寸由比例决定，外层随内容自适应，避免为旧尺寸改写画布和撤销历史。 */
:global(.vue-flow__node:has(> .nodeSkeleton.mediaSized)) {
  width: auto !important;
  height: auto !important;
}

.nodeSkeleton {
  position: relative;
  width: 220px;
  /* 视口外跳过渲染时沿用最后一次的尺寸，节点外框和连线端点不变。 */
  contain-intrinsic-size: auto none;
  color: var(--el-text-color-primary);
  text-align: left;

  .nodeContextMenu { position: absolute; }

  &.resized {
    display: flex;
    flex-direction: column;

    .titleBar { flex-shrink: 0; }
    .cardContainer {
      flex: 1;
      min-height: 0;

      .contentCard {
        height: 100%;
        box-sizing: border-box;

        :deep(.el-card__body) {
          height: 100%;
          box-sizing: border-box;
          overflow: auto;
        }
      }
    }
  }

  &.documentNode {
    display: flex;
    flex-direction: column;
    gap: 16px;
    width: 100% !important;
    min-width: 0;

    .floatingSlot {
      position: static;
      width: 100% !important;
      transform: none;

      &.topSlot { order: 0; }
      &.bottomSlot { order: 2; }
    }

    .cardContainer {
      order: 1;
      min-width: 0;
    }
  }

  &:hover .cardContainer .nodeHandle .handleIcon {
    opacity: 1;
  }

  /* 连接点中心离卡片 12px，半径 9px。斜向接近时让这段空隙也保持悬停。 */
  &:hover .cardContainer .handleLayer:is(.left, .right)::before {
    content: "";
    position: absolute;
    inset-block: 0;
    width: 21px;
    pointer-events: auto;
  }

  /* 键盘焦点只用主语位置的 :has 和兄弟选择器判断。写成 .titleBar:has(:focus-visible) .nodeActions 这种祖先位置时，
     Chromium 匹配会沿祖先链逐级求值，此后画布里任一元素插入、移除都让全部节点重算样式，拖动吸附时每帧多出数毫秒。 */
  &:hover .titleBar .nodeActions,
  .titleBar :focus-visible ~ .nodeActions,
  .titleBar .nodeActions:has(:focus-visible) { visibility: visible; }

  &:hover .titleBar .titleDetail:has(+ .nodeActions),
  .titleBar :focus-visible ~ .titleDetail:has(+ .nodeActions),
  .titleBar .titleDetail:has(+ .nodeActions :focus-visible) { visibility: hidden; }

  &:hover,
  &.resizing {
    .cardContainer .resizeCorner .gripMark { opacity: 0.55; }
  }

  .floatingSlot {
    position: absolute;
    left: 50%;
    z-index: 2;
    transform: translateX(-50%);

    &.topSlot {
      bottom: calc(100% + 12px);
    }
    &.bottomSlot {
      top: calc(100% + 12px);

      .mediaToolbar {
        width: max-content;
        max-width: min(100%, calc(100vw - 32px));
        margin-inline: auto;
        &:not(:first-child) { margin-top: 8px; }
      }
    }

    .mediaToolbar {
      max-width: 100%;
      &:deep(> .el-card__body) {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
      }
      &:deep(.el-button) {
        width: auto;
        min-width: 32px;
        height: 32px;
        margin: 0;
        padding: 0 8px;
        text-decoration: none;
      }
    }
  }

  .titleBar {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    /* 预留操作按钮的高度，避免首次悬停或聚焦时把卡片往下挤。 */
    grid-template-rows: minmax(24px, auto);
    align-items: center;
    gap: 6px;
    padding: 0 4px 8px;
    font-size: 14px;
    line-height: 20px;

    .labelText {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      cursor: grab;
      user-select: none;

      &:active {
        cursor: grabbing;
      }
    }

    .labelInput {
      box-sizing: border-box;
      min-width: 0;
      width: 100%;
      padding: 0 4px;
      border: 1px solid var(--el-color-primary);
      border-radius: var(--el-border-radius-small);
      outline: none;
      background: var(--el-bg-color);
      color: inherit;
      font: inherit;
      line-height: inherit;
    }

    .titleDetail,
    .nodeActions {
      grid-area: 1 / 3;
      justify-self: end;
    }

    .nodeActions {
      visibility: hidden;
      display: flex;
      gap: 2px;

      &.processingActions { visibility: visible; }

      /* 节点从 titleActions 插槽放进来的按钮与刷新、删除同样大小。 */
      &:deep(.el-button) {
        width: 24px;
        height: 24px;
        margin: 0;
        padding: 0;
        transition-property: color, background-color, border-color;
      }

      .moreAction { display: none; }
    }
  }

  .cardContainer {
    position: relative;

    .handleLayer {
      position: absolute;
      inset: 0;
      container-type: size;
      pointer-events: none;

      &.left::before { right: 100%; }
      &.right::before { left: 100%; }
    }

    .resizeCorner {
      position: absolute;
      /* 拖柄内侧角轻贴圆角边框，主体留在边框外。 */
      right: calc(var(--ui-radius-large, var(--el-border-radius-base)) * 0.293 - 2px);
      bottom: calc(var(--ui-radius-large, var(--el-border-radius-base)) * 0.293 - 2px);
      transform: translate(50%, 50%);
      box-sizing: border-box;
      width: 4px;
      height: 4px;
      padding: 0;
      border: 1px solid transparent;
      border-radius: 1px;
      background: transparent;
      cursor: nwse-resize;
      touch-action: none;

      .gripMark {
        position: absolute;
        inset: -1px;
        border: 1px solid var(--el-border-color);
        border-radius: inherit;
        background: var(--el-bg-color);
        pointer-events: none;
        opacity: 0;
      }

      &::before {
        content: "";
        position: absolute;
        inset: -4px;
      }

      &:focus-visible .gripMark { opacity: 1; }
    }

    /* 加载遮罩按卡片定位才会被圆角裁剪；v-loading 加的定位类在卡片 class 重新渲染（如取消选中）时会丢。 */
    .contentCard { position: relative; }

    .contentCard.selected {
      border-color: color-mix(in srgb, var(--el-color-primary) 50%, var(--el-border-color-light));
    }

    .contentCard > :deep(.el-loading-mask) {
      pointer-events: none;
    }

    .processingCard {
      .processingContent { display: contents; }
      :deep(.el-loading-spinner) { margin-top: 0; transform: translateY(-50%); }
      :deep(.el-loading-text) { margin: 4px 8px 0; overflow-wrap: anywhere; }
    }

    .contentCard .loadingContent {
      display: flex;
      min-height: 84px;
      align-items: center;
      justify-content: center;
      gap: 8px;
      color: var(--el-text-color-secondary);
      font-size: 12px;

      .loadingIcon {
        color: var(--el-color-primary);
        animation: nodeLoading 1s linear infinite;
        @media (prefers-reduced-motion: reduce) {
          animation: none;
        }
      }
    }

    .nodeHandle {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 18px;
      height: 18px;
      border: 0;
      background: transparent;
      color: var(--el-text-color-secondary);

      &.vue-flow__handle-left {
        left: -12px;
      }

      &.vue-flow__handle-right {
        right: -12px;
      }

      &::before {
        content: "";
        position: absolute;
        inset: -13px;
        border-radius: 50%;
      }

      .handleIcon {
        pointer-events: none;
        opacity: 0;
        transform: translate(var(--handleX, 0px), var(--handleY, 0px));
        transition: transform 120ms ease-out, opacity 120ms ease-out;
      }

      &.connected .handleIcon,
      &.linking .handleIcon,
      &.connecting .handleIcon,
      &[data-connection-status] .handleIcon {
        opacity: 1;
      }

      &:hover,
      &.linking,
      &.connecting,
      &[data-connection-status="valid"] {
        color: var(--el-color-primary);
      }

      &[data-connection-status="invalid"] {
        color: var(--el-color-danger);
        cursor: not-allowed;
      }

      @media (prefers-reduced-motion: no-preference) {
        &[data-connection-status="valid"] .handleIcon {
          animation: handleSnap 180ms ease-out;
        }
      }

      @media (prefers-reduced-motion: reduce) {
        .handleIcon {
          transform: none;
          transition: none;
        }
      }
    }

    .connectingFromSource &.targetZones {
      .handleLayer { z-index: 10; }

      .nodeHandle.target {
        &::before {
          inset: auto;
          top: var(--zoneTop);
          left: 0;
          width: calc(100cqw + 21px);
          height: var(--zoneHeight);
          border-radius: 0;
        }
      }

      /* 严格模式下输出端不能作为输出连线的终点，避免右缘命中区盖住输入区。 */
      .nodeHandle.source {
        pointer-events: none;
      }
    }
  }

  .titleDetail,
  .documentDetail {
    /* 保留红点这一列，已读后分辨率仍与其他节点对齐。 */
    display: grid;
    grid-template-columns: auto 8px;
    justify-content: end;
    align-items: center;
    column-gap: 6px;
    min-height: 14px;
    color: var(--el-text-color-secondary);
    font-size: 10px;
    line-height: 14px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    pointer-events: none;

    .detailValue {
      text-box: trim-both cap alphabetic;
    }

    .updateDot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--el-color-danger);
      box-shadow: 0 0 0 1px #fff, 0 0 3px 1px #0004;
    }
  }

  /* 纯触屏用点选节点切换尺寸和操作按钮。 */
  @media (any-pointer: coarse) and (hover: none) {
    .cardContainer .nodeHandle .handleIcon { opacity: 1; }

    .cardContainer .resizeCorner {
      width: 10px;
      height: 10px;
      .gripMark { opacity: 0.55; }

      &::before { inset: -15px; }
    }

    .titleBar {
      .nodeActions {
        visibility: visible;

        .el-button { width: 32px; height: 32px; }
        .moreAction { display: inline-flex; }
      }

      .titleDetail:has(+ .nodeActions) { visibility: hidden; }
      /* 标题栏内没有键盘焦点时；同上，不在祖先位置使用 :has。 */
      &.touchDetail {
        .titleDetail:not(:focus-visible ~ *, :has(+ .nodeActions :focus-visible)) { visibility: visible; }
        .nodeActions:not(:focus-visible ~ *, :has(:focus-visible)) { visibility: hidden; }
      }
    }
  }
}
/* 缩放和跟随指针的 translate 分开，命中区不动。 */
@keyframes handleSnap {
  0%, 100% { scale: 1; }
  44% { scale: 1.12; }
}
@keyframes nodeLoading {
  to {
    transform: rotate(360deg);
  }
}
</style>
