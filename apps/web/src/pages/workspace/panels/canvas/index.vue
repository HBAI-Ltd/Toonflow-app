<template>
  <div
    ref="canvasElement"
    class="canvas"
    data-theme-part="canvas"
    :class="{
      canvasUnselected: !canvasId, edgesHidden: !showEdges, handMode, selectionLinkVisible,
      multiSelectionMode, compositingEnabled: generalSettings.canvasCompositingEnabled,
      highlightConnectedNodes: generalSettings.canvasConnectedNodeHighlightEnabled,
    }"
    :style="{
      '--canvasEdgeColor': generalSettings.canvasEdgeColorMode === 'custom' ? generalSettings.canvasEdgeColor : 'var(--el-color-primary)',
      '--canvasEdgeGlowColor': generalSettings.canvasEdgeGlowColor,
      '--canvasEdgeGlowSize': generalSettings.canvasEdgeGlowSize + 'px',
      '--canvasDimUnrelatedOpacity': generalSettings.canvasDimUnrelatedOpacity / 100,
      '--selectionWidth': selectionWidth,
      '--selectionPadding': selectionPadding + 'px',
      '--selectionTopPadding': selectionTopPadding + 'px',
    }"
    @dblclick="openNodeMenu"
    @mousedown.capture="trackClick"
    @pointermove.capture="trackClick"
    @dblclick.capture="clickDragged && $event.stopPropagation()"
    @wheel.capture="zoomCanvas"
    @wheel="canvasWheel.pan"
    @gesturestart.capture="zoomCanvas"
    @gesturechange.capture="zoomCanvas"
    @gestureend.capture="zoomCanvas"
    @pointerover.capture="touchInput = isMobile || $event.pointerType === 'touch'"
    @touchstart.capture.passive="allowEdgeTouchPan"
    @pointerdown.capture="startCanvasSelection"
    @click.capture="handleCanvasClick"
    @auxclick.capture="preventMiddleClick"
    @pointermove="movePointer"
    @pointerleave="pointerPosition = undefined; collabCursor = null"
    @dragover="dragFilesOver"
    @drop="dropFiles">
    <!-- selectionKeyCode 不跟着 active 变：Vue Flow 按它给包着全部节点的 .vue-flow__pane 加减 selection 类，切一次项目整个画布都要重算样式；后台画布本来就收不到鼠标事件。 -->
    <vue-flow
      :id="runtimeKey"
      :class="{ connectingFromSource: flow.connectionStartHandle.value?.type === 'source' }"
      :only-render-visible-elements="false"
      :applyDefault="false"
      :nodes-draggable="true"
      :nodeDragThreshold="dragThreshold"
      :nodeTypes="flowNodeTypes"
      :edgeTypes="flowEdgeTypes"
      :snap-to-grid="snapEnabled"
      :snap-grid="[16, 16]"
      :minZoom="0.1"
      :max-zoom="8"
      :nodes-connectable="true"
      :connection-mode="ConnectionMode.Strict"
      :nodes-focusable="false"
      :edges-focusable="false"
      :edges-updatable="false"
      :elevate-nodes-on-select="true"
      :elevate-edges-on-select="false"
      :disable-keyboard-a11y="true"
      :selectNodesOnDrag="false"
      :zoom-on-double-click="false"
      :zoomOnScroll="false"
      :zoomOnPinch="active && !settingsVisible"
      :panOnScroll="false"
      :panOnDrag="panOnDrag"
      :delete-key-code="null"
      :selectionKeyCode="!settingsVisible && !handMode && (selectMode || !touchInput && selectionKeyPressed)"
      :selectionMode="SelectionMode.Partial"
      :multi-selection-key-code="null"
      :zoomActivationKeyCode="zoomKeyPressed ? true : null"
      :pan-activation-key-code="null"
      @connect="connectPorts"
      @edgeClick="showEdgeDisconnect"
      @paneClick="edgeDisconnect = undefined"
      @moveStart="edgeDisconnect = undefined"
      :default-edge-options="defaultEdgeOptions">
      <template v-for="type in missingNodeTypes" :key="type" #[`node-${type}`]>
        <component :is="remoteWrapper(type)" />
      </template>
      <canvasBackground v-if="canvasId" />
      <canvas v-if="showWebgl" ref="webglCanvas" class="vue-flow__container webglCanvas" role="group" aria-label="画布连线">
        <webglEdgeLabels />
      </canvas>
      <alignmentGuides :lines="nodeAlignment.lines" />
      <div v-if="!canvasId" class="canvasOverlay" role="status" @contextmenu.prevent @dragover.prevent @drop.prevent>
        {{ canvasMenuRef?.loadError || "从左上角打开一个画布，就可以开始创作啦" }}
      </div>
      <canvasEmpty
        v-if="active && !settingsVisible && project?.directory && canvasReady && !flow.getNodes.value.length"
        :availableNodes="availableNodes"
        @create="createEmptyNode" />
      <canvasViewportHint v-if="active && !settingsVisible && project?.directory && canvasReady" :key="canvasId" :allOutside="allNodesOutside" />
      <canvasMenu ref="canvasMenuRef" v-model:canvasId="canvasId" :directory="project?.directory" :initialCanvasId="initialCanvasId" :preferredCanvasId="preferredCanvasId" :activateCanvas="activateCanvas" :flushSave="flushCanvases ?? flushCanvasSave" :beforeApply="() => firstTypesSettled" :setRevision="setDiskRevision" :getDraft="getCanvasDraft">
        <assetLibrary ref="assetLibraryRef" v-model="assetsVisible" :directory="project?.directory" :active="active" />
        <!-- 保存失败后常驻在画布菜单下方，保存成功才消失；悬停显示原因。 -->
        <el-tag v-if="canvasId && saveFailed" type="danger" role="status" :title="canvasSaveError">未保存</el-tag>
      </canvasMenu>
      <canvasControls
        v-if="canvasId"
        ref="canvasControlsRef"
        v-model:assetsVisible="assetsVisible"
        v-model:selectedTool="selectedTool"
        v-model:snapEnabled="snapEnabled"
        v-model:showEdges="showEdges"
        :active="active"
        :ready="canvasReady && !settingsVisible && active"
        :updatedResults="updatedResults"
        :canvasId="canvasId"
        :directory="project?.directory"
        :batchHistory="canvasHistory.batch"
        @search="nodeSearchRef?.open()"
        @update:showEdges="edgeDisconnect = undefined" />
      <nodeMenu
        :key="JSON.stringify(['nodeMenu', project?.directory, canvasId])"
        ref="nodeMenuRef"
        :target="menuTarget"
        :getSignal="() => canvasController.signal"
        :remoteNodes="availableNodes"
        :disabled="!active || settingsVisible || !project?.directory || !canvasReady"
        :pasteNode="pasteClipboardNode"
        :uploadFiles="canvasId && project?.directory ? selectFiles : undefined"
        :saveSelection="saveSelectionToAssets"
        :canUndo="canUndo"
        :canRedo="canRedo"
        :selectionBusy="selectionToolbarRef?.busy"
        :canCopyAssets="canCopyAssets"
        :batchHistory="canvasHistory.batch"
        @manualCreate="newNodes.set($event, 'menu')"
        @duplicateSelection="selectionToolbarRef?.operate('duplicate')"
        @copySelectionAssets="copySelectedNodes('assets')"
        @copySelection="copySelectedNodes('nodes')"
        @history="canvasHistory.commit"
        @undo="changeHistory('undo')"
        @redo="changeHistory('redo')" />
      <selectionToolbar
        :key="JSON.stringify(['selectionToolbar', project?.directory, canvasId])"
        ref="selectionToolbarRef"
        :titleSpace="selectionTitleSpace"
        :batchHistory="canvasHistory.batch"
        :getSignal="() => canvasController.signal"
        :canDelete="canDeleteSelection"
        :disabled="!active || settingsVisible || !canvasReady || !canvasId || !project?.directory || nodeMenuRef?.deleting"
        @deleteSelection="deleteSelectedNodes" />
      <nodeSearch ref="nodeSearchRef" :nodeOptions="nodeOptions" :disabled="!active || settingsVisible || !canvasId || !project?.directory" @beforeFocus="canvasControlsRef?.rememberView()" />
      <collabOverlay v-if="collab.room && canvasId" :canvasId="canvasId" :clients="collab.room.clients" />
    </vue-flow>
    <el-dialog :modelValue="!!(assetSelection || assetPick)" class="referenceAssetDialog" :title="publicWeb ? '素材库' : '全局素材库'" width="min(1200px, 88%)" alignCenter appendToBody destroyOnClose @update:modelValue="finishAssetSelection(); finishAssetPick()">
      <assetLibrary :modelValue="!!(assetSelection || assetPick)" expanded :canSelect="canSelectAsset" :selecting="assetSelecting"
        :accept="assetPick?.accept" :selectionOrder="selectionOrder" @select="selectAsset" @scopeChange="finishAssetSelection(); finishAssetPick()" />
      <template v-if="assetPick?.multiple" #footer>
        <div v-if="pickedVisible" class="pickedStrip" role="group" aria-label="已选素材">
          <button v-for="(entry, index) in pickedEntries" :key="entry.path" type="button" :disabled="assetSelecting"
            :title="entry.name" :aria-label="t`取消选择 ${entry.name}`" @click="selectAsset(entry)">
            <mentionThumbnail class="pickedThumbnail" :thumbnail="pickedThumbnail(entry)" globalAsset>{{ entry.name }}</mentionThumbnail>
            <span class="pickedOrder">{{ index + 1 }}</span>
            <icon-x :size="16" aria-hidden="true" />
          </button>
        </div>
        <div class="assetPickFooter">
          <button type="button" class="pickedToggle" :disabled="!pickedEntries.length" :aria-expanded="pickedVisible" @click="pickedVisible = !pickedVisible">
            <span aria-live="polite">{{ t`已选 ${pickedEntries.length} 项` }}</span>
            <icon-chevron-up v-if="pickedEntries.length" :size="16" aria-hidden="true" />
          </button>
          <el-button @click="finishAssetPick()">取消</el-button>
          <el-button type="primary" :loading="assetSelecting" :disabled="!pickedEntries.length" @click="readPickedAssets(assetPick, pickedEntries)">确定</el-button>
        </div>
      </template>
    </el-dialog>
    <teleport to="body">
      <transition
        leaveActiveClass="edgeDisconnectLeaving"
        leaveToClass="edgeDisconnectHidden"
        @beforeLeave="element => element.setAttribute('inert', '')">
        <el-button
          v-if="edgeDisconnect"
          class="edgeDisconnect"
          size="small"
          circle
          aria-label="断开连接"
          title="断开连接"
          :style="{ left: `${edgeDisconnect.x}px`, top: `${edgeDisconnect.y}px` }"
          @click.stop="
            removeEdges(edgeDisconnect.id);
            edgeDisconnect = undefined;
          "
          @mouseleave="edgeDisconnect = undefined">
          <icon-unlink :size="14" aria-hidden="true" />
        </el-button>
      </transition>
    </teleport>
  </div>
</template>

<script setup lang="ts">
import { notifyPluginChange } from "@/lib/pluginChanges";
import { t, translate } from "@toonflow/i18n/vue";
import { computed, defineComponent, getCurrentScope, h, inject, markRaw, nextTick, onBeforeUnmount, onMounted, onScopeDispose, provide, ref, shallowReactive, shallowRef, watch, watchEffect, type Component, type Ref } from "vue";
import axios from "axios";
import { debounce } from "lodash-es";
import { ElDropdownItem, ElInput, ElMessage, ElMessageBox } from "element-plus";
import { actualPlatform, isMac, isMobile, isWindows } from "@/lib/platform";
import { IconChevronUp, IconFolderSearch, IconUnlink, IconX } from "@tabler/icons-vue";
import "element-plus/dist/index.css";
import {
  VueFlow,
  SimpleBezierEdge,
  getSimpleBezierPath,
  ConnectionMode,
  SelectionMode,
  useVueFlow,
  useNodeId,
  connectionExists,
  isNode,
  type Connection,
  type Node,
  type Edge,
  type EdgeProps,
  type GraphEdge,
  type GraphNode,
  type ElementChange,
  type EdgeMouseEvent,
  type NodeTypesObject,
  type XYPosition,
} from "@vue-flow/core";
import canvasBackground from "@/components/canvasBackground.vue";
import { useCanvasTools } from "./useCanvasTools";
import { useNodeAlignment } from "./nodeAlignment";
import type { CanvasContext } from "@toonflow/tool-canvas/runtime";
import { loadNodeComponent, unloadNodeComponent } from "./loadNodeComponent";
import { bindSlotActions, collectSlotButtons, type LoadedNodePlugin } from "./nodeSlots";
import { createPluginDB } from "@/lib/pluginDB";
import { unavailablePluginDB } from "@toonflow/plugin-server/pluginDB";
import { nodeSlotMetadataSchema, type NodeSlotMetadata } from "@toonflow/plugin-server/nodeSlots";
import type { NodeSlotRegistry } from "@toonflow/nodes-scaffold/runtime";
import { useCanvasHistory } from "./useCanvasHistory";
import { useCanvasVisibility } from "./useCanvasVisibility";
import { useCanvasWheel } from "./useCanvasWheel";
import { isPlainEdge, plainEdgeElement, useWebglEdges } from "./useWebglEdges";
import glowEdge from "./components/glowEdge.vue";
import { useCanvasCollab } from "./useCanvasCollab";
import { useCanvasRoom } from "./useCanvasRoom";
import { commitNodeData, type RoomDraft } from "@/lib/canvasDelta";
import { canConnectNode, copyNodeData, isNodeReady, mountRemoteNode, nodeMounts, useDeferredNodes } from "./useDeferredNodes";
import { useMediaToolResults } from "./useMediaToolResults";
import { edgeNonStructuralFields, nodeNonStructuralFields } from "./canvasFields";
import { copyNodeToClipboard, copyNodesToClipboard, nodeClipboardCommand, readClipboardNodes, usePastePlacement } from "./nodeClipboard";
import { assetFilePath, remapNodeReferences } from "./canvasFiles";
import { clipboardFilesSupported, readClipboardFiles, readClipboardText, writeClipboardFiles, writeClipboardImage, writeClipboardText } from "@/lib/clipboard";
import nodeMenu from "./components/nodeMenu.vue";
import extensionMenu from "@/pages/workspace/components/extensionMenu.vue";
import { nodeTarget, workspaceTarget } from "@/pages/workspace/tenantTarget";
import remoteNode from "./components/remoteNode.vue";
import canvasMenu from "./components/canvasMenu.vue";
import canvasControls from "./components/canvasControls.vue";
import canvasEmpty from "./components/canvasEmpty.vue";
import { useCanvasView } from "./useCanvasView";
import canvasViewportHint from "./components/canvasViewportHint.vue";
import assetLibrary from "./components/assetLibrary.vue";
import mentionThumbnail from "@/components/agent/mentionThumbnail.vue";
import groupNode from "./components/groupNode.vue";
import selectionToolbar from "./components/selectionToolbar.vue";
import nodeSearch from "./components/nodeSearch.vue";
import collabOverlay from "./components/collabOverlay.vue";
import alignmentGuides from "./components/alignmentGuides.vue";
import { useSelectionPreview } from "./useSelectionPreview";
import { finishGroupDrag, fitGroupBounds, getDeletableSelection, getNodeAncestors, getSelectableTree, getSelectionTree, pruneIncompleteGroups, selectableMembers, groupTitleScale, selectionGroupOffset, selectionInProgress, selectionPadding } from "./selectionNodes";
import { freeColumnPosition, imageNodeSize } from "./imageMerge";
import { savedMediaSize } from "@toonflow/node-shared/mediaThumbnail";
import type { NodeOutput } from "@toonflow/nodes-scaffold/values";
import { getAssetOutputs, validateConnection, type NodeConnectionFeedback, type NodeHandle } from "@toonflow/nodes-scaffold/connection";
import { acceptsMediaFile, getMediaMimeType } from "@toonflow/node-shared/mediaTypes";
import type { PickNodeAssets } from "@toonflow/nodes-scaffold/runtime";
import { useNodeEvent } from "@toonflow/nodes-scaffold/nodeEvent";
import type { NodeDocumentContext, NodeDocumentState } from "@toonflow/nodes-scaffold/nodeDocument";
import { useNodeToolsContext } from "@toonflow/nodes-scaffold/nodeTools";
import { useWorkspaceProject } from "@/stores/workspace";
import { cloudStorage, publicWeb } from "@/stores/multiTenant";
import { generalSettings, settingsStorage } from "@/stores/settings";
import { getShortcutBindings, shortcutLabel, shortcutMatches, shortcutPressed } from "@/lib/canvasShortcuts";
import { assetUrl } from "@/lib/assetUrl";
import useWorkspaceFiles, { canRevealWorkspaceFiles, type TextSnapshot } from "@/lib/workspaceFiles";
import anonymousData from "@/lib/anonymousData";
import { createClipboardMediaFile, dropCanvasFiles, getCanvasFileType, getClipboardMediaFiles, importCanvasFiles, isCanvasFileDrag } from "./canvasDrop";
import "@vue-flow/core/dist/style.css";
import "@vue-flow/core/dist/theme-default.css";
import "@vue-flow/minimap/dist/style.css";

const props = withDefaults(defineProps<{
  active?: boolean;
  settingsVisible?: boolean;
  runtimeKey?: string;
  initialCanvasId?: string;
  preferredCanvasId?: string;
  activateCanvas?: (canvasId: string, signal?: AbortSignal) => Promise<void>;
  resolveCanvasContext?: (canvasId: string, signal?: AbortSignal) => Promise<CanvasContext | undefined>;
  flushCanvases?: (action?: () => Promise<void>) => Promise<void>;
}>(), { active: true, settingsVisible: false });
const project = useWorkspaceProject();

const canvasElement = ref<HTMLElement>();
const canvasId = ref("");
const nodeMenuRef = ref<InstanceType<typeof nodeMenu>>();
const canvasMenuRef = ref<InstanceType<typeof canvasMenu>>();
const canvasControlsRef = ref<InstanceType<typeof canvasControls>>();
provide("rememberCanvasView", () => canvasControlsRef.value?.rememberView());
// 红点只属于当前画布实例。旧节点卸载时不能清掉同 ID 新实例的提醒。
const updatedResults = shallowReactive(new Map<string, () => void>());
provide("registerUpdatedResult", (id: string, read: () => void) => {
  updatedResults.set(id, read);
  return () => { if (updatedResults.get(id) === read) updatedResults.delete(id); };
});
watch([canvasId, () => project.value?.directory], () => updatedResults.clear(), { flush: "sync" });
const selectionToolbarRef = ref<InstanceType<typeof selectionToolbar>>();
const nodeSearchRef = ref<InstanceType<typeof nodeSearch>>();
const nodePlugins = shallowRef<Record<string, LoadedNodePlugin>>({});
const nodeTypes = computed(() => {
  const types: NodeTypesObject = { canvasGroup: markRaw(groupNode) };
  for (const [type, plugin] of Object.entries(nodePlugins.value)) {
    if (!plugin.slotOnly) types[type] = plugin.component;
  }
  return types;
});
const nodeConfigs = shallowRef<Record<string, Record<string, unknown>>>({});
const nodeOptions = ref<{ type: string; label: string }[]>([]);
const nodeLoads = shallowReactive(new Map<string, Promise<void>>());
const nodeReloads = new Set<string>();
const nodeRevisions = new Map<string, string>();
let creationEnabled = true;
const handledPluginEvents = new WeakSet<Event>();
const nodeErrors = ref<Record<string, string>>({});
const enabledPlugins = computed(() => new Map(nodeOptions.value
  .filter(({ type }) => nodePlugins.value[type] && !nodeErrors.value[type])
  .map(({ type }) => [type, nodePlugins.value[type]!])));
const availableNodes = computed(() => nodeOptions.value.filter(({ type }) => enabledPlugins.value.has(type) && nodeTypes.value[type]));
const slotButtons = computed(() => collectSlotButtons(enabledPlugins.value));
const nodeListLoading = ref(true);
// 插件通过类型表判断能否创建其他节点。缺失的类型只用插槽展示原节点的加载和错误状态。
const missingNodeTypes = computed(() => [
  ...new Set(flow.nodes.value.map(node => node.type).filter(type => type.startsWith("remote-") && !flowNodeTypes.value[type])),
]);
// 可用的远程节点用固定的包装组件交给 Vue Flow，动态插槽在画布每次重新渲染时都换成新函数，
// 而 Vue Flow 在节点增删、撤销时都会重算节点类型表，各节点取到新函数就要全部重新渲染，几千个节点时一次撤销要卡一秒多。
// 包装组件不往下传 Vue Flow 给的节点属性：远程节点通过 useNode 读取节点。视口外的节点先显示加载占位，见 useDeferredNodes。
const remoteWrappers = new Map<string, Component>();
function remoteWrapper(type: string) {
  let wrapper = remoteWrappers.get(type);
  if (!wrapper) {
    wrapper = markRaw(defineComponent(() => {
      const deferred = deferredNodes.defer(flow.findNode(useNodeId()));
      const scope = getCurrentScope()!;
      provide("nodePluginDB", computed(() => {
        const plugin = enabledPlugins.value.get(type);
        return plugin ? createPluginDB("node", plugin.name, () => scope.active && enabledPlugins.value.get(type) === plugin) : unavailablePluginDB;
      }));
      return () => h(remoteNode, {
        component: nodeTypes.value[type],
        error: nodeErrors.value[type],
        loading: deferred.value || nodeLoads.has(type) || (nodeListLoading.value && !nodeTypes.value[type] && !nodeErrors.value[type]),
      });
    }, { inheritAttrs: false }));
    // 连线菜单从 Vue Flow 的类型表读取插件声明，复用包装组件时也要读到当前版本。
    for (const key of ["handles", "icon"]) {
      Object.defineProperty(wrapper, key, { get: () => (nodeTypes.value[type] as Record<string, unknown> | undefined)?.[key] });
    }
    remoteWrappers.set(type, wrapper);
  }
  return wrapper;
}
const flowNodeTypes = computed<NodeTypesObject>(() => {
  // 停用插件要先保存编辑内容。retireMissingNodes 保存成功并卸载后再移除包装，避免提前重挂丢失编辑。
  const types: NodeTypesObject = { canvasGroup: nodeTypes.value.canvasGroup! };
  for (const type of Object.keys(nodeTypes.value)) {
    if (type.startsWith("remote-") && !nodeErrors.value[type]) types[type] = remoteWrapper(type);
  }
  return types;
});
let loadRequest = 0;
const snapEnabled = ref(false);
const zoomKeyPressed = ref(false);
const panKeyPressed = ref(false);
const selectionKeyPressed = ref(false);
const defaultWheelZoom = computed(() => getShortcutBindings(generalSettings.value.canvasShortcuts.zoom).includes("None"));
const wheelZoomShortcut = computed(() => getShortcutBindings(generalSettings.value.canvasShortcuts.zoom).filter(binding => binding !== "None").join(" / "));
const defaultDragPan = computed(() => getShortcutBindings(generalSettings.value.canvasShortcuts.pan).includes("None"));
const defaultDragSelection = computed(() => getShortcutBindings(generalSettings.value.canvasShortcuts.selection).includes("None"));
const selectedTool = defineModel<"move" | "hand" | "select">("selectedTool", { default: "move" });
const handMode = computed(() => props.active && !props.settingsVisible && (selectedTool.value === "hand" || panKeyPressed.value));
const selectMode = computed(() => selectedTool.value === "select");
// ACT: pointerover 先于 pointerdown 单独派发，Vue Flow 在按下前已拿到新的拖动配置；触屏单指默认平移画布。
const touchInput = ref(isMobile);
// ACT: 框选工具下单指用于框选，Vue Flow 会拒绝触摸平移和双指缩放；需要缩放时切回移动工具。
const panOnDrag = computed(() => handMode.value || (touchInput.value && !selectMode.value) ? true : !selectMode.value && defaultDragPan.value ? [0, 1] : [1]);
let pointerPosition: XYPosition | undefined;
const pressedCodes = new Set<string>();
let controlPressed = false;
let gestureScale: number | undefined;
let copyingNodes = false;
const showEdges = ref(true);
const assetsVisible = ref(false);
const assetLibraryRef = ref<InstanceType<typeof assetLibrary>>();
const edgeDisconnect = ref<{ id: string; x: number; y: number }>();
const flow = useVueFlow(props.runtimeKey);
useSelectionPreview(flow, mergeBoxSelection);
const canvasWheel = useCanvasWheel(flow, () => props.active && !props.settingsVisible ? canvasId.value : "", () => defaultWheelZoom.value);
// 打开画布和历史回放用 setNodes，不标记。媒体工具的占位节点在提交结果后才会进入持久节点列表。
const newNodes = new WeakMap<GraphNode, "menu" | "automatic">();

async function animateNewNode(node: GraphNode, origin: "menu" | "automatic") {
  if (!props.active || props.settingsVisible || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  await nextTick();
  const mount = nodeMounts.get(node);
  if (!mount) return;
  if (mount.pending) {
    // 等待按需加载的插件替换占位，加载失败由 remoteNode 显示。
    try { await mount.pending; } catch { return; }
    await nextTick();
  }
  if (!props.active || props.settingsVisible || !mount.ready || nodeMounts.get(node) !== mount) return;
  const card = mount.element?.querySelector(".cardContainer > .contentCard");
  if (origin === "menu") {
    card?.animate?.([
      { transform: "scale(0.95)", opacity: 0.5, easing: "cubic-bezier(0.25, 0.8, 0.38, 1)" },
      { transform: "scale(1.018)", opacity: 1, offset: 0.6, easing: "ease-in-out" },
      { transform: "scale(1)", opacity: 1 },
    ], 220);
  } else if (!node.selected && !node.dragging) {
    // Agent 和工具新增的节点只短暂描边，不抢走当前选区或视口。
    const highlight = { outline: "3px solid var(--el-color-primary)", outlineOffset: "3px" };
    card?.animate?.([highlight, { ...highlight, offset: 0.5 }, { ...highlight, outline: "3px solid transparent" }], 1500);
  }
}

// Vue Flow 逐条查找并 splice，批量移除时改为一次过滤，保留其余节点和连线的引用。
function batchRemovalIds(changes: ElementChange[]) {
  if (changes.length > 1 && changes.every(change => change.type === "remove")) {
    return new Set(changes.map(change => change.id));
  }
}

// 框选已写入节点状态，点击追加等操作则只发出变更。按 ID 补齐差异，避免逐个遍历整个画布或重建连线索引。
function applySelectionChanges(changes: ElementChange[], find: (id: string) => GraphNode | GraphEdge | undefined) {
  if (!changes.length || !changes.every(change => change.type === "select")) return false;
  for (const { id, selected } of changes) {
    const element = find(id);
    if (element && element.selected !== selected) element.selected = selected;
  }
  return true;
}

// 画布自己应用节点和连线的变化（applyDefault 为 false）：Vue Flow 默认把每条变化拿到整个节点数组里逐个找，
// 几千个节点一起量完尺寸时是平方级，打开这类画布要多卡几百毫秒。尺寸 Vue Flow 量完已经直接写进节点，
// 只有缩放手柄（NodeResizer）和 expandParent 还要它另行处理，画布都没用到，其余变化照常交给它。
flow.onNodesChange(changes => {
  if (applySelectionChanges(changes, flow.findNode)) return;
  const removed = batchRemovalIds(changes);
  if (removed) {
    flow.nodes.value = flow.nodes.value.filter(node => !removed.has(node.id));
    return;
  }
  const rest = changes.filter(change => change.type !== "dimensions" || change.updateStyle || change.resizing !== undefined || flow.findNode(change.id)?.expandParent);
  if (rest.length) flow.applyNodeChanges(rest);
  for (const change of rest) {
    if (change.type !== "add") continue;
    const added = flow.findNode(change.item.id);
    if (added) newNodes.set(added, "automatic");
  }
});
flow.onEdgesChange(changes => {
  if (applySelectionChanges(changes, flow.findEdge)) return;
  const removed = batchRemovalIds(changes);
  if (!removed) return flow.applyEdgeChanges(changes);
  flow.edges.value = flow.edges.value.filter(edge => !removed.has(edge.id));
  // Vue Flow 1.48 的 applyEdgeChanges 还负责按当前连线重建端口连接索引。
  flow.applyEdgeChanges([]);
});
const deferredNodes = useDeferredNodes(flow);
const mediaResults = useMediaToolResults(flow);
const persistentNodes = computed<GraphNode[]>((previous) => {
  const nodes = flow.nodes.value.filter(mediaResults.isPersistent);
  return previous?.length === nodes.length && nodes.every((node, index) => node === previous[index]) ? previous : nodes;
});
const findPersistentNode = (id: string) => mediaResults.pending.has(id) ? undefined : flow.findNode(id);
const nodeDocument: NodeDocumentContext = { targets: shallowReactive(new Map()), mounts: new Map(), states: shallowReactive(new Map()) };
const canvasDirty = ref(false);
const canvasSaveError = ref("");
// 用计算属性：平时每次编辑、保存都会改 canvasDirty，结果不变时不重渲画布菜单。
const saveFailed = computed(() => canvasDirty.value && !!canvasSaveError.value);
const documentObservers = new Set<() => void>();
onScopeDispose(() => { for (const release of documentObservers) release(); });
provide("nodeDocument", nodeDocument);
provide("canvasActive", computed(() => props.active));
onScopeDispose(anonymousData.observeCanvas(() => props.active && canvasId.value
  ? { nodes: flow.nodes.value, edgeCount: flow.edges.value.length }
  : undefined));
let dragCopy: ReturnType<InstanceType<typeof selectionToolbar>["startDragCopy"]>;
const nodeAlignment = useNodeAlignment(flow);
flow.onNodeDragStart(({ event, nodes }) => {
  if (nodePress) nodePress.dragged = true;
  clearPendingNodeClick();
  if (!flow.getSelectedNodes.value.length) flow.nodesSelectionActive.value = false;
  dragCopy = undefined;
  nodeAlignment.start(nodes);
  if (!props.active || props.settingsVisible) return;
  const shortcuts = generalSettings.value.canvasShortcuts;
  const withEdges = shortcutPressed(event, shortcuts.duplicateOnDrag, pressedCodes);
  if (withEdges || shortcutPressed(event, shortcuts.copyOnDrag, pressedCodes)) {
    dragCopy = selectionToolbarRef.value?.startDragCopy(nodes.filter(mediaResults.isPersistent), withEdges);
  }
});
// 先吸附再交给拖动复制，副本跟随吸附后的位置。
flow.onNodeDrag(({ nodes }) => {
  nodeAlignment.snap(nodes, !!dragCopy);
  dragCopy?.update();
});
flow.onNodeDragStop(({ nodes }) => {
  nodeAlignment.stop();
  const copy = dragCopy;
  dragCopy = undefined;
  if (copy) copy.finish();
  else finishGroupDrag(flow.getNodes.value, nodes.filter(mediaResults.isPersistent));
});
const canvasHistory = useCanvasHistory(flow, mediaResults.isPersistent, () =>
  project.value?.directory && canvasId.value ? JSON.stringify([project.value.directory, canvasId.value]) : ""
);
const { canUndo, canRedo } = canvasHistory;
provide("batchCanvasHistory", canvasHistory.batch);
// 协同连接意外中断时由宿主暂停全部画布的保存，避免覆盖对方在断线期间的修改。
const collabPaused = inject<Ref<boolean>>("collabPaused", ref(false));
// 工作区浮在画布上的面板，按“+”加节点时避开，见 visibleArea。
const canvasOverlays = inject<() => Iterable<Element | undefined>>("canvasOverlays", () => []);
function overlays() {
  // 观察常驻容器。素材库关闭时内容被卸载，观察子元素无法收到收起后的尺寸。
  return [...canvasOverlays(), ...canvasElement.value?.querySelectorAll(".vue-flow__panel, .menuExtension") ?? []];
}
const { placePastedNodes, pastedNodes } = usePastePlacement(flow);
const fitView = useCanvasView(flow, canvasElement, () => props.active, overlays, visibleArea, assetsVisible, pastedNodes);
const collabCursor = shallowRef<XYPosition | null>(null);
const selectedNodeIds = computed(() => flow.getSelectedNodes.value.filter(mediaResults.isPersistent).map(node => node.id));
// 拖拽连线时把起点句柄发给协作者，对方从该句柄画线到本人光标。
const collabConnecting = computed(() => {
  const handle = flow.connectionStartHandle.value;
  return handle ? { node: handle.nodeId, handle: handle.id ?? "", type: handle.type } : null;
});
const getNodeTools = useNodeToolsContext();
const { addNodes, addEdges, removeEdges, findEdge, findNode, toObject, viewport, screenToFlowCoordinate } = flow;
const groupOffset = computed(() => selectionGroupOffset(flow.getSelectedNodes.value));
// 标题高 22px，距组框 8px。工具栏和选区边框共用超出选区顶部的高度。
const selectionTitleSpace = computed(() => groupOffset.value === Infinity ? 0 : Math.max(0, 8 + 22 * groupTitleScale(viewport.value.zoom) - groupOffset.value));
const selectionTopPadding = computed(() => selectionPadding + (flow.nodesSelectionActive.value ? selectionTitleSpace.value : 0));
// 每 0.25px 更新一次，常用缩放下保持约 1.5 屏幕像素，极小比例下限制外扩。
const selectionWidth = computed<string>(previous => {
  if (!flow.userSelectionActive.value && !flow.getSelectedNodes.value.length) return previous ?? "1.5px";
  const width = 1.5 / viewport.value.zoom;
  return Math.min(7, Math.max(0.25, Math.round(width * 4) / 4)) + "px";
});

function connectPorts(connection: Connection) {
  if (connectionExists(connection, flow.edges.value)) {
    ElMessage.info("这两个端口已连接");
    return;
  }
  addEdges(connection);
}
provide("copyNodeToClipboard", async (node: Parameters<typeof copyNodeToClipboard>[0]) => {
  const directory = project.value?.directory;
  if (!directory) throw new Error("请先选择工作目录");
  await copyNodeToClipboard(node, directory);
});
provide("canCopyAssetToClipboard", (output: NodeOutput) => !!clipboardContent([output]));
provide("copyAssetToClipboard", async (output: NodeOutput) => {
  const directory = project.value?.directory;
  if (!directory) throw new Error("请先选择工作目录");
  if (!await copyAssets(directory, [output])) throw new Error("该素材不能复制到剪贴板");
});
provide("retainNodeFiles", true);
provide("selectionConnection", shallowRef<NodeConnectionFeedback>());
const selectionLinkVisible = shallowRef(false);
provide("selectionLinkVisible", selectionLinkVisible);
// 素材菜单的「插入到画布」：代替触屏上不可用的原生拖放，放到当前视口中心。
provide("insertCanvasAsset", async (path: string) => {
  const directory = project.value?.directory;
  const rect = canvasElement.value?.getBoundingClientRect();
  if (!props.active || props.settingsVisible || !canvasId.value || !directory || !rect) return;
  const position = screenToFlowCoordinate({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  const context = { directory, availableNodes: availableNodes.value, signal: canvasController.signal, flow };
  await canvasHistory.batch(async () => { await importCanvasFiles([path], position, context); });
});
provide("saveNodeToAssets", (label: string, outputs: { label: string; output: NodeOutput }[]) => assetLibraryRef.value?.openSave([{ label, outputs }]));
function saveSelectionToAssets(selection: GraphNode[]) {
  const nodes = getSelectionTree(selection, flow.getNodes.value).flatMap(node => {
    const outputs = getAssetOutputs(node.data ?? {});
    return outputs.length ? [{ label: String(node.data?.label || "未命名节点"), outputs }] : [];
  });
  if (nodes.length) void assetLibraryRef.value?.openSave(nodes);
}
let canvasController = new AbortController();
let workspaceController = new AbortController();
type AssetReference = { source: string; sourceHandle: string };
type AssetSelection = { target: GraphNode; targetHandleId: string; directory: string; sourceId: string; controller: AbortController; signal: AbortSignal; resolve: (reference?: AssetReference) => void };
const assetSelection = shallowRef<AssetSelection>();
const assetSelecting = ref(false);
provide("selectNodeAsset", (targetId: string, targetHandleId: string) => {
  finishAssetSelection();
  finishAssetPick();
  const target = findNode(targetId);
  const directory = project.value?.directory;
  if (!target || !directory || !props.active || !canvasId.value) return Promise.resolve(undefined);
  return new Promise<AssetReference | undefined>(resolve => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, canvasController.signal, workspaceController.signal]);
    assetSelection.value = { target, targetHandleId, directory, sourceId: crypto.randomUUID(), controller, signal, resolve };
    signal.addEventListener("abort", () => {
      if (assetSelection.value?.signal === signal) finishAssetSelection();
    }, { once: true });
  });
});
function finishAssetSelection(reference?: AssetReference) {
  const selection = assetSelection.value;
  assetSelection.value = undefined;
  assetSelecting.value = false;
  selection?.controller.abort();
  selection?.resolve(reference);
}
watch(() => assetSelection.value && (!props.active || props.settingsVisible || assetSelection.value.directory !== project.value?.directory
  || findNode(assetSelection.value.target.id) !== assetSelection.value.target), invalid => {
  if (invalid) finishAssetSelection();
});
onScopeDispose(() => finishAssetSelection());

type PickedEntry = { name: string; path: string; type: string };
type AssetPick = { target: GraphNode; accept: string; multiple: boolean; controller: AbortController; signal: AbortSignal; resolve: (files: File[]) => void };
const assetPick = shallowRef<AssetPick>();
const pickedEntries = shallowRef<PickedEntry[]>([]);
const pickedVisible = ref(false);
function pickedThumbnail(entry: PickedEntry) {
  const mimeType = getMediaMimeType({ name: entry.name, type: "" });
  if (mimeType.startsWith("image/") || mimeType.startsWith("video/")) return { url: entry.path, mimeType };
}
const selectionOrder = computed(() => assetPick.value?.multiple ? new Map(pickedEntries.value.map((entry, index) => [entry.path, index + 1])) : undefined);
const pickNodeAssets: PickNodeAssets = (targetId, accept, multiple = false, callerSignal) => {
  const target = findNode(targetId);
  if (!target || !props.active || !canvasId.value || callerSignal?.aborted) return Promise.resolve([]);
  finishAssetSelection();
  finishAssetPick();
  return new Promise<File[]>(resolve => {
    const controller = new AbortController();
    const signals = [controller.signal, canvasController.signal, workspaceController.signal];
    if (callerSignal) signals.push(callerSignal);
    const signal = AbortSignal.any(signals);
    if (signal.aborted) { resolve([]); return; }
    assetPick.value = { target, accept, multiple, controller, signal, resolve };
    signal.addEventListener("abort", () => {
      if (assetPick.value?.signal === signal) finishAssetPick();
    }, { once: true });
  });
};
provide("pickNodeAssets", pickNodeAssets);
provide("pickNodeAsset", async (id: string, kind: "image" | "video" | "audio") => (await pickNodeAssets(id, `${kind}/*`))[0]);
function finishAssetPick(files: File[] = []) {
  const pick = assetPick.value;
  assetPick.value = undefined;
  pickedEntries.value = [];
  pickedVisible.value = false;
  assetSelecting.value = false;
  pick?.controller.abort();
  pick?.resolve(files);
}
watch(() => assetPick.value && (!props.active || props.settingsVisible || findNode(assetPick.value.target.id) !== assetPick.value.target), invalid => {
  if (invalid) finishAssetPick();
});
onScopeDispose(() => finishAssetPick());

async function readPickedAssets(pick: AssetPick, entries: PickedEntry[]) {
  if (pick !== assetPick.value || assetSelecting.value || !entries.length || !entries.every(canSelectAsset)) return;
  assetSelecting.value = true;
  try {
    const files: File[] = [];
    for (const entry of entries) {
      const { data, headers } = await axios.get<ArrayBuffer>(assetUrl("/api/assets/read", entry.path), { responseType: "arraybuffer", signal: pick.signal });
      pick.signal.throwIfAborted();
      files.push(new File([data], entry.name, { type: getMediaMimeType({ name: entry.name, type: String(headers["content-type"] || "") }) }));
    }
    if (assetPick.value === pick) finishAssetPick(files);
  } catch (error) {
    if (!pick.signal.aborted) ElMessage.error(axios.isAxiosError<{ message: string }>(error) ? error.response?.data.message || error.message : (error as Error).message);
  } finally {
    if (assetPick.value === pick) assetSelecting.value = false;
  }
}

function assetConnection(type: string, selection: AssetSelection, source?: GraphNode) {
  const target = selection.target;
  if (selection.signal.aborted || findNode(target.id) !== target || !flow.nodesConnectable.value || !canConnectNode(target)) return;
  if (source && (findNode(source.id) !== source || !canConnectNode(source))) return;
  const sourceNode = source ?? { ...target, id: selection.sourceId, type, data: { handles: (nodeTypes.value[type] as { handles?: NodeHandle[] })?.handles }, connectable: true };
  const nodes = source ? flow.getNodes.value : [...flow.getNodes.value, sourceNode];
  return (sourceNode.data.handles as NodeHandle[] | undefined)?.filter(handle => handle.type === "source")
    .map(handle => ({ source: sourceNode.id, sourceHandle: handle.id, target: target.id, targetHandle: selection.targetHandleId }))
    .find(connection => validateConnection(connection, { sourceNode, targetNode: target, nodes, edges: flow.getEdges.value }));
}

function canSelectAsset(entry: { name: string; type: string }) {
  const pick = assetPick.value;
  if (pick) return entry.type === "file" && acceptsMediaFile(pick.accept, { name: entry.name, type: "" });
  const selection = assetSelection.value;
  const { type } = getCanvasFileType({ name: entry.name, type: "" });
  return !!selection && entry.type === "file" && !!type && availableNodes.value.some(node => node.type === type) && !!assetConnection(type, selection);
}

async function selectAsset(entry: PickedEntry) {
  if (assetPick.value) {
    if (assetSelecting.value || !canSelectAsset(entry)) return;
    if (!assetPick.value.multiple) return readPickedAssets(assetPick.value, [entry]);
    pickedEntries.value = selectionOrder.value?.has(entry.path) ? pickedEntries.value.filter(item => item.path !== entry.path) : [...pickedEntries.value, entry];
    if (!pickedEntries.value.length) pickedVisible.value = false;
    return;
  }
  const selection = assetSelection.value;
  if (!selection || assetSelecting.value || !canSelectAsset(entry)) return;
  assetSelecting.value = true;
  try {
    const { data, headers } = await axios.get<ArrayBuffer>(assetUrl("/api/assets/read", entry.path), { responseType: "arraybuffer", signal: selection.signal });
    selection.signal.throwIfAborted();
    await canvasHistory.batch(async () => {
      let importedId: string | undefined;
      let created: GraphNode | undefined;
      let connected = false;
      const target = selection.target;
      const position = { x: target.computedPosition.x - 440, y: target.computedPosition.y };
      try {
        [importedId] = await importCanvasFiles([new File([data], entry.name, { type: String(headers["content-type"] || "") })], position, {
          directory: selection.directory, availableNodes: availableNodes.value, signal: selection.signal, flow, readImageSize: true,
        });
        if (!importedId) return;
        created = findNode(importedId);
        created = await mountRemoteNode(flow, created);
        selection.signal.throwIfAborted();
        await useNodeEvent(importedId, flow).emit("save");
        selection.signal.throwIfAborted();
        const connection = assetConnection(created.type ?? "", selection, created);
        if (!connection) throw new Error("当前节点无法引用该素材");
        const size = savedMediaSize(created.data, created.data.outputs?.image?.value?.url);
        const bounds = size ? imageNodeSize(size) : { width: created.dimensions.width || 360, height: created.dimensions.height || 300 };
        const origin = { x: target.computedPosition.x - bounds.width - 80, y: target.computedPosition.y };
        created.position = freeColumnPosition(origin, bounds, flow.getNodes.value, created.id);
        addEdges(connection);
        connected = true;
        finishAssetSelection({ source: importedId, sourceHandle: connection.sourceHandle });
      } finally {
        if (importedId && !connected) {
          if (created && findNode(importedId) === created) flow.removeNodes(importedId, true);
          await useWorkspaceFiles(selection.directory).remove(`assets/${importedId}`, true).catch(cleanupError => {
            if (cleanupError?.response?.data?.data?.code !== "ENOENT") ElMessage.error(cleanupError?.response?.data?.message || cleanupError.message);
          });
        }
      }
    });
  } catch (error) {
    if (!selection.signal.aborted) ElMessage.error(axios.isAxiosError<{ message: string }>(error) ? error.response?.data.message || error.message : (error as Error).message);
  } finally {
    if (assetSelection.value === selection) assetSelecting.value = false;
  }
}
const { createCanvasContext, getNodeRevision } = useCanvasTools({
  fitView,
  availableNodes,
  nodes: persistentNodes,
  findNode: findPersistentNode,
  flushSave: flushCanvasSave,
  async reloadPlugin(type, name) {
    // 当前画布等待目标节点加载，其他画布仍通过安装事件刷新。
    notifyPluginChange(type, name, "updated", undefined, handledPluginEvents);
    if (type === "node") await loadRemoteNodes(name, true);
  },
  menu() {
    if (!canvasMenuRef.value) throw new Error("画布菜单尚未就绪");
    return canvasMenuRef.value;
  },
  getCanvasBinding: () => ({ id: canvasId.value, signal: canvasController.signal }),
  resolveCanvasContext: async (id, signal) => props.resolveCanvasContext?.(id, signal),
});
function getCanvasContext() {
  return canvasId.value || canvasMenuRef.value?.initialized ? createCanvasContext(canvasId.value, canvasController.signal, workspaceController.signal) : undefined;
}
const canvasReady = computed(() => !!canvasId.value && !nodeListLoading.value && nodeLoads.size === 0);
// 流星亮头宽 3.2 px，缩至不足一个 CSS 像素时合并尾迹。
const compactGlow = computed(() => generalSettings.value.canvasEdgeAnimationEnabled && viewport.value.zoom <= 0.3);
const { allNodesOutside, visibleGlowEdges, dim } = useCanvasVisibility(flow, () => props.active && !!project.value?.directory && canvasReady.value, showEdges);
const menuTarget = computed(() => props.active && !props.settingsVisible && canvasReady.value
  ? workspaceTarget(project.value?.directory, canvasId.value) : undefined);
// 单节点菜单属于脚手架，只有菜单打开时才为目标节点创建扩展项。
if (publicWeb.value) provide("nodeMenuExtension", defineComponent((input: { nodeId: string }) => {
  const node = flow.findNode(input.nodeId);
  const target = () => node && flow.findNode(input.nodeId) === node && mediaResults.isPersistent(node)
    ? nodeTarget(menuTarget.value, [node]) : undefined;
  return () => h(extensionMenu, { point: "node.context", target });
}, { props: ["nodeId"] }));
else if (canRevealWorkspaceFiles.value) provide("nodeMenuExtension", defineComponent((input: { nodeId: string }) => {
  const node = findPersistentNode(input.nodeId);
  const directory = project.value?.directory;
  const path = computed(() => {
    if (!node || !directory || project.value?.directory !== directory || findPersistentNode(input.nodeId) !== node) return;
    // 文本正文单独落盘，其他节点按输出端口顺序定位第一个工作区文件。
    return node.type === "remote-textNode" ? assetFilePath(node.data?.textPath) : assetFilePaths(nodeAssets(node))[0];
  });
  async function reveal() {
    if (!path.value || !directory) return;
    try {
      await useWorkspaceFiles(directory).reveal(path.value);
    } catch (error) {
      ElMessage.error(error instanceof Error ? error.message : "无法定位素材文件");
    }
  }
  const label = () => isMac ? translate("在访达中显示") : isWindows ? translate("在资源管理器中显示") : translate("在文件管理器中显示");
  return () => path.value ? h(ElDropdownItem, { divided: true, icon: IconFolderSearch, onClick: reveal }, label) : null;
}, { props: ["nodeId"] }));
// 独立正文和被拒绝的操作只能供本人复制，不能套用当前修订号重新提交。
const pendingCopies = new Set<RoomDraft["copies"][number]>();
function showCopy(title: string, message: string, copy: RoomDraft["copies"][number]) {
  pendingCopies.add(copy);
  void ElMessageBox.alert(h("div", [
    h("p", message),
    h(ElInput, { modelValue: copy.text, type: "textarea", rows: 8, readonly: true, "aria-label": copy.label }),
  ]), title, {
    confirmButtonText: "已处理，关闭", autofocus: false, showClose: false, closeOnPressEscape: false, closeOnClickModal: false,
  }).finally(() => pendingCopies.delete(copy));
}

function nodeDraft(id: string) {
  const state = nodeDocument.states.get(id);
  if (state?.dirty && state.getDraft) return { label: String(flow.findNode(id)?.data?.label || "文本"), text: state.getDraft() };
}

function preserveNodeDraft(id: string) {
  const copy = nodeDraft(id);
  if (copy) showCopy("节点已移除", `“${copy.label}”已在其他页面移除。请在关闭前复制需要保留的正文。`, copy);
}
const collab = useCanvasCollab({
  flow, canvasId: () => canvasId.value, ready: () => canvasReady.value, isPersistent: mediaResults.isPersistent,
  beforeRemove: preserveNodeDraft,
  rebase: (...change) => { savedText = undefined; savedTextVersion++; canvasHistory.rebase(...change); },
  save: scheduleCanvasSave, reconnect: reconnectCanvas, receive: event => canvasRoom?.receive(event),
});
const canvasRoom = publicWeb.value ? useCanvasRoom({
  room: collab.room, serialize: mediaResults.serialize, apply: collab.apply, schedule: scheduleCanvasSave,
  dirty: () => canvasDirty.value, active: () => props.active && !!canvasId.value,
  conflict: draft => {
    // 本批已拒绝且权威画布已恢复。保留显式保存的失败结果，但不要再阻塞后续广播。
    canvasDirty.value = false;
    collab.saved();
    showCopy("画布修改冲突", "同一内容已被其他成员修改，本次提交未写入。已同步最新画布，请复制需要保留的修改。",
      { label: "未提交的修改", text: draft });
  },
}) : undefined;
const canDeleteSelection = computed(() => props.active && !props.settingsVisible && canvasReady.value
  && getDeletableSelection(flow, flow.getSelectedNodes.value).length > 0);
provide("canvas", getCanvasContext);
provide("mountRemoteNode", (node: GraphNode) => mountRemoteNode(flow, node));
// VueFlow 会保留没能保存的旧节点，并在更新时复用包装组件。新建和连线只能使用当前可用的原始组件。
provide("activeNodeComponent", (type: string) =>
  enabledPlugins.value.has(type) && !nodeLoads.has(type) ? nodeTypes.value[type] : undefined);
provide<NodeSlotRegistry>("nodeSlotRegistry", {
  buttons: (type, slot) => slotButtons.value.get(type)?.[slot] ?? [],
  signal: () => canvasController.signal,
});
provide("nodePersistence", () => {
  const directory = project.value?.directory;
  const canvasPath = canvasId.value;
  if (!directory || !canvasPath) return;
  return {
    directory,
    canvasPath,
    async save(signal?: AbortSignal) {
      signal?.throwIfAborted();
      if (project.value?.directory !== directory || canvasId.value !== canvasPath) throw new Error("画布已切换，无法保存节点任务");
      let abort = () => {};
      try {
        const saving = flushCanvasSave();
        await (signal ? Promise.race([saving, new Promise<never>((_resolve, reject) => {
          abort = () => reject(signal.reason);
          signal.addEventListener("abort", abort, { once: true });
        })]) : saving);
      } finally { signal?.removeEventListener("abort", abort); }
      signal?.throwIfAborted();
      if (project.value?.directory !== directory || canvasId.value !== canvasPath) throw new Error("画布已切换，无法确认节点任务保存结果");
    },
  };
});
defineExpose({ canvasId, canvasReady, assetsVisible, collabCursor, collabConnecting, restoring: collab.restoring, selectedNodeIds, getCanvasContext, addNodeAtPointer, readDocumentNode, saveDocumentNode, mountDocumentNode, observeDocumentNode, prepareCanvasDelete, flushSave: flushCanvasSave, cancelSave: cancelCanvasSave,
  openNodeSearch: () => nodeSearchRef.value?.open(),
  getCanvases: (signal?: AbortSignal) => {
    if (!canvasMenuRef.value) throw new Error("画布菜单尚未就绪");
    return canvasMenuRef.value.getCanvases(signal);
  },
  syncCanvasPath: (previous: string, target: string) => canvasMenuRef.value?.syncCanvasPath(previous, target),
  getMentionNodes: () => persistentNodes.value, findMentionNode: findPersistentNode,
  getMentionRevision: () => `${props.runtimeKey}:${getNodeRevision()}`,
  getRetainedNodes: canvasHistory.getRetainedNodes,
  get canvasListReady() { return canvasMenuRef.value?.initialized ?? false; },
  get saveBusy() { return savePaused; }, get loadError() { return canvasMenuRef.value?.loadError ?? ""; },
});

async function prepareCanvasDelete() {
  const directory = project.value?.directory;
  const fileName = canvasId.value;
  const nodes = [...persistentNodes.value];
  const signal = AbortSignal.any([workspaceController.signal, canvasController.signal]);
  function checkCanvas() {
    signal.throwIfAborted();
    if (!directory || directory !== project.value?.directory || !fileName || fileName !== canvasId.value) {
      throw new Error("工作区或画布已切换，请重新删除");
    }
  }
  checkCanvas();
  await nextTick();
  checkCanvas();
  // 宿主已暂停画布保存；这里只执行节点生命周期，文件删除成功后由宿主取消保存并卸载。
  for (const node of nodes) {
    if (flow.findNode(node.id) !== node) throw new Error("画布节点已变化，请重新删除");
    await useNodeEvent(node.id, flow).emit("delete");
    checkCanvas();
    if (flow.findNode(node.id) !== node) throw new Error("画布节点已变化，请重新删除");
  }
  if (persistentNodes.value.length !== nodes.length || nodes.some(node => flow.findNode(node.id) !== node)) {
    throw new Error("画布节点已变化，请重新删除");
  }
}

type DocumentNodeData = { label?: string; handles?: NodeHandle[]; outputs?: Record<string, NodeOutput | undefined>; textPath?: string };

function checkDocumentDirectory(directory: string) {
  if (!directory || directory !== project.value?.directory) throw new Error("工作目录已切换，请重新打开节点");
}

function observeDocumentNode(directory: string, canvasPath: string, nodeId: string, onState: (state: NodeDocumentState) => void) {
  checkDocumentDirectory(directory);
  if (canvasId.value !== canvasPath || !findNode(nodeId)) throw new Error("节点不存在，请刷新文件树");
  const stop = watch((): NodeDocumentState => {
    const node = findNode(nodeId);
    const state = nodeDocument.states.get(nodeId);
    return { dirty: !!node && (canvasDirty.value || !!state?.dirty),
      error: state?.error || canvasSaveError.value || (node && nodeErrors.value[node.type]) || "", deleted: !node };
  }, onState, { immediate: true, flush: "sync" });
  const release = () => { stop(); documentObservers.delete(dispose); };
  const dispose = () => { onState({ dirty: false, error: "", deleted: true }); release(); };
  documentObservers.add(dispose);
  return {
    release,
    async flushSave() {
      checkDocumentDirectory(directory);
      if (!findNode(nodeId)) throw new Error("节点已删除，请刷新文件树");
      await flushCanvasSave();
    },
  };
}

async function mountDocumentNode(directory: string, canvasPath: string, nodeId: string, target: HTMLElement) {
  checkDocumentDirectory(directory);
  if (canvasId.value !== canvasPath) throw new Error("画布已切换，请重新打开节点");
  await deferredNodes.mount([nodeId]);
  await nextTick();
  checkDocumentDirectory(directory);
  const node = findNode(nodeId);
  if (!node) throw new Error("节点已删除，请刷新文件树");
  if (nodeErrors.value[node.type]) throw new Error(nodeErrors.value[node.type]);
  const mount = nodeDocument.mounts.get(nodeId);
  if (!mount) throw new Error("当前节点未提供文档视图，请确认节点正常加载并更新节点插件");
  const release = mount(target);
  try {
    await nextTick();
    checkDocumentDirectory(directory);
    if (!target.isConnected || !target.querySelector(".documentNode")) throw new Error("节点文档视图加载失败，请重新打开节点");
    return release;
  } catch (error) {
    release();
    throw error;
  }
}

function documentHandles(node: Node<DocumentNodeData>) {
  const handles = node.data?.handles;
  if (Array.isArray(handles) && handles.length) {
    return handles.filter(
      (handle) =>
        handle &&
        typeof handle.id === "string" &&
        handle.type === "source" &&
        (Array.isArray(handle.dataType) ? handle.dataType.includes("STRING") : handle.dataType === "STRING")
    );
  }
  return Object.entries(node.data?.outputs ?? {}).flatMap(([id, output]) => (output?.dataType === "STRING" ? [{ id, label: id }] : []));
}

async function readDocumentCanvas(directory: string, canvasPath: string, nodeId: string) {
  checkDocumentDirectory(directory);
  const files = useWorkspaceFiles(directory);
  const snapshot = await files.readTextSnapshot(canvasPath);
  const canvas = JSON.parse(snapshot.text) as { toonflowCanvas?: boolean; nodes?: Node<DocumentNodeData>[] };
  checkDocumentDirectory(directory);
  if (canvas?.toonflowCanvas !== true || !Array.isArray(canvas.nodes)) throw new Error("文件不是有效画布");
  const node = canvas.nodes.find((item) => item && item.id === nodeId);
  if (!node) throw new Error("节点已删除，请刷新文件树");
  if (node.data !== undefined && (!node.data || typeof node.data !== "object" || Array.isArray(node.data))) throw new Error("节点数据无效");
  const liveNode = canvasId.value === canvasPath ? findNode(nodeId) : undefined;
  if (canvasId.value === canvasPath && !liveNode) throw new Error("节点已删除，请刷新文件树");
  const textPath = node.data?.textPath;
  if (
    textPath !== undefined &&
    (typeof textPath !== "string" ||
      !textPath.trim() ||
      /^(?:[a-z][a-z\d+.-]*:|[\\/])/i.test(textPath) ||
      textPath.includes("\0") ||
      textPath.split(/[\\/]/).includes(".."))
  )
    throw new Error("文本文件路径必须位于工作区内");
  return { files, canvas, node, liveNode, textPath, snapshot };
}

async function readDocumentNode(directory: string, canvasPath: string, nodeId: string) {
  checkDocumentDirectory(directory);
  await flushCanvasSave();
  const { files, node, liveNode, textPath } = await readDocumentCanvas(directory, canvasPath, nodeId);
  const source = liveNode ?? node;
  const handles = documentHandles(source);
  const storedText = textPath === undefined ? undefined : await files.readText(textPath);
  checkDocumentDirectory(directory);
  return {
    label: typeof source.data?.label === "string" ? source.data.label : nodeId,
    outputs: handles.map((handle) => {
      const output = source.data?.outputs?.[handle.id];
      return {
        id: handle.id,
        label: handle.label || handle.id,
        text: output?.dataType === "STRING" && typeof output.value === "string" ? output.value : storedText ?? "",
      };
    }),
  };
}

async function saveDocumentNode(directory: string, canvasPath: string, nodeId: string, handleId: string, text: string, expectedText?: string) {
  checkDocumentDirectory(directory);
  await flushCanvasSave(async () => {
    const { files, canvas, node, liveNode, textPath, snapshot: canvasSnapshot } = await readDocumentCanvas(directory, canvasPath, nodeId);
    if (!documentHandles(liveNode ?? node).some((handle) => handle.id === handleId)) throw new Error("文本输出已删除，请重新打开节点");
    if (liveNode?.type === "remote-textNode") {
      // 工具可能等待节点挂载，须在实际修改正文时核对读取值。
      await getNodeTools().call({ nodeId, name: "node:setText", args: { text, expectedText } }, canvasController.signal);
      checkDocumentDirectory(directory);
      return;
    }
    const snapshot = textPath === undefined ? undefined : await files.readTextSnapshot(textPath);
    checkDocumentDirectory(directory);
    const output = (liveNode ?? node).data?.outputs?.[handleId];
    const current = output?.dataType === "STRING" ? output.value : "";
    if (expectedText !== undefined && (snapshot?.text ?? current) !== expectedText) throw new Error("文档内容已变化，请重新读取后编辑");
    if (snapshot && textPath) {
      await files.writeTextSnapshot(textPath, text, snapshot);
    } else if (liveNode) {
      if (output?.dataType === "STRING") output.value = text;
      else (liveNode.data.outputs ??= {})[handleId] = { dataType: "STRING", value: text };
    } else {
      const data = node.data ?? {};
      const outputs = { ...data.outputs, [handleId]: { dataType: "STRING" as const, value: text } };
      if (publicWeb.value) await commitNodeData(directory, canvasPath, collab.room, canvasSnapshot.identity, nodeId, data, { ...data, outputs });
      else {
        node.data = { ...data, outputs };
        await files.writeTextSnapshot(canvasPath, JSON.stringify(canvas, null, 2) + "\n", canvasSnapshot);
      }
    }
    checkDocumentDirectory(directory);
  });
}

function showEdgeDisconnect({ event, edge }: EdgeMouseEvent) {
  if (!(event instanceof MouseEvent)) return;
  event.stopPropagation();
  if (clickDragged && isPlainEdge(edge, defaultEdgeOptions.class)) return;
  edgeDisconnect.value = { id: edge.id, x: event.clientX, y: event.clientY };
}

function allowEdgeTouchPan(event: TouchEvent) {
  if (selectMode.value || handMode.value || props.settingsVisible || flow.connectionStartHandle.value) return;
  const element = plainEdgeElement(flow, event.target);
  const noPan = flow.noPanClassName.value;
  if (!element?.classList.contains(noPan)) return;
  // Vue Flow 只在 touchstart 冒泡时按 nopan 过滤手势。保留 SVG 命中区，轻触仍能断开连线。
  element.classList.remove(noPan);
  requestAnimationFrame(() => element.classList.add(noPan));
}

// 按 ID 订阅，避免按钮开关时重绘所有连线。只标记两端的卡片，不改变选区或高亮其他分支。
const previewEdgeIds = shallowReactive(new Set<string>());
watchEffect(cleanup => {
  if (!edgeDisconnect.value) return;
  const edge = findEdge(edgeDisconnect.value.id);
  if (!edge) {
    edgeDisconnect.value = undefined;
    return;
  }
  const endpoints = [edge.source, edge.target].map(id => {
    const node = findNode(id);
    return node && nodeMounts.get(node)?.element;
  });
  previewEdgeIds.add(edge.id);
  for (const element of endpoints) element?.setAttribute("data-edge-preview", "");
  cleanup(() => {
    previewEdgeIds.delete(edge.id);
    for (const element of endpoints) element?.removeAttribute("data-edge-preview");
  });
});

// 提示词所在节点通常已经选中，单独强调这一条引用，避免覆盖断线预览和选区高亮。
const referenceEdgeIds = shallowReactive(new Set<string>());
provide("highlightReferenceEdge", (id: string) => {
  const edge = findEdge(id);
  if (!props.active || props.settingsVisible || !edge) return;
  const element = nodeMounts.get(edge.sourceNode)?.element;
  element?.setAttribute("data-reference-source", "");
  referenceEdgeIds.add(id);
  return () => {
    referenceEdgeIds.delete(id);
    element?.removeAttribute("data-reference-source");
  };
});

function dragFilesOver(event: DragEvent) {
  if (!props.active || props.settingsVisible || !canvasId.value || !project.value?.directory || !isCanvasFileDrag(event)) return;
  if (!(event.target instanceof Element) || !event.target.closest(".vue-flow__pane")) return;
  event.preventDefault();
  event.dataTransfer!.dropEffect = "copy";
  return true;
}

async function dropFiles(event: DragEvent) {
  const directory = project.value?.directory;
  if (!directory || !dragFilesOver(event)) return;
  try {
    await canvasHistory.batch(() => dropCanvasFiles(event, { directory, availableNodes: availableNodes.value, signal: canvasController.signal, flow }));
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "文件导入失败");
  }
}

function selectFiles(position: { x: number; y: number }) {
  const directory = project.value?.directory;
  if (!props.active || props.settingsVisible || !canvasId.value || !directory) return;
  const context = { directory, availableNodes: availableNodes.value, signal: canvasController.signal, flow };
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.onchange = async () => {
    const files = Array.from(input.files ?? []);
    if (!files.length || context.signal.aborted) return;
    try {
      await canvasHistory.batch(async () => { await importCanvasFiles(files, position, context); });
    } catch (error) {
      ElMessage.error(error instanceof Error ? error.message : "文件导入失败");
    }
  };
  input.click();
}

function movePointer(event: PointerEvent) {
  pointerPosition = { x: event.clientX, y: event.clientY };
  if (!event.buttons) updateCanvasSelection(event);
  if (collab.room) collabCursor.value = screenToFlowCoordinate(pointerPosition);
}

const dragThreshold = 5;
// 拖完松手立即原地再按，系统按双击计次，再次松手会派发 dblclick，误触发节点聚焦、改名输入框和空白处节点菜单，
// 后续按下落进输入框变成拖选文字。本轮连击中任一次按下后移动超过拖动阈值即视为拖动，在根节点捕获阶段拦下这次 dblclick。
// 连击序号只在 mousedown 上；移动用 pointermove，d3 拖动期间会在 window 捕获阶段截停 mousemove。
let clickOrigin: XYPosition | undefined;
let clickDragged = false;
function trackClick(event: MouseEvent) {
  if (event.type === "mousedown") {
    if (event.detail <= 1) clickDragged = false;
    clickOrigin = { x: event.clientX, y: event.clientY };
  } else if (event.buttons && clickOrigin && Math.hypot(event.clientX - clickOrigin.x, event.clientY - clickOrigin.y) > dragThreshold) clickDragged = true;
}

function openNodeMenu(event: MouseEvent) {
  if (event.target instanceof Element && event.target.classList.contains("vue-flow__pane")) nodeMenuRef.value?.openMenu(event, true);
}

// 和底部“+”一样按扣掉悬浮面板后的可见区放置，节点和选中后的工具条、卡片不落到对话面板下面。
async function createEmptyNode(type: string) {
  if (!props.active || props.settingsVisible || !project.value?.directory || !canvasReady.value || flow.getNodes.value.length) return;
  const rect = canvasElement.value?.getBoundingClientRect();
  if (!rect) return;
  const position = screenToFlowCoordinate(await freeScreenPoint(rect));
  if (!props.active || props.settingsVisible || !canvasReady.value || flow.getNodes.value.length) return;
  void nodeMenuRef.value?.addNode(type, position);
}

async function addNodeAtPointer() {
  if (!props.active || props.settingsVisible || !project.value?.directory || !canvasReady.value) return;
  const rect = canvasElement.value?.getBoundingClientRect();
  if (!rect) return;
  const position = pointerPosition ?? await freeScreenPoint(rect);
  // 找位置时可能平移了视口，期间切走了就不再打开。
  if (!props.active || props.settingsVisible || !canvasReady.value) return;
  void nodeMenuRef.value?.openMenu(new MouseEvent("contextmenu", { clientX: position.x, clientY: position.y }), true);
}

// 画布扣掉压在上面的面板后剩下的矩形，四周再留 16px，矮窗缩短上下留白。面板由工作区提供（对话面板、右上角搜索、底部工具条），
// 加上画布自己的 Vue Flow panel（画布菜单、余额、控制条）和菜单下方的素材库。对话面板关闭或停靠在侧边时不压在画布上，量出的矩形不相交，自然不扣。
// ACT: 每个面板只从画布的一边切掉，取切完剩下面积最大的那边，可见区始终是矩形；面板浮在中间时会连同它旁边的一条一起切掉。
function visibleArea(rect: DOMRect) {
  let area = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
  const size = (box: typeof area) => Math.max(0, box.right - box.left) * Math.max(0, box.bottom - box.top);
  for (const element of overlays()) {
    const box = element?.getBoundingClientRect();
    if (!box?.width || !box.height || box.right <= area.left || box.left >= area.right || box.bottom <= area.top || box.top >= area.bottom) continue;
    area = [{ ...area, left: box.right }, { ...area, right: box.left }, { ...area, top: box.bottom }, { ...area, bottom: box.top }]
      .reduce((best, next) => size(next) > size(best) ? next : best);
  }
  const verticalGap = area.bottom - area.top < 240 ? 4 : 16;
  return { left: area.left + 16, top: area.top + verticalGap, right: area.right - 16, bottom: area.bottom - verticalGap };
}

// 鼠标不在画布上（如点底部“+”）时没有落点，替新节点找位置：节点、选中后上方的工具条和下方的提示词卡片都完整露在可见区里，
// 节点不压住已有节点，有多个时取离可见区中心最近的。可见区里没有这样的位置时，在画布上从视口中心向外逐圈找空位，
// 平移视口（不改缩放）把它连同上下浮层居中到可见区，返回平移后的屏幕位置。
// ACT: 选定类型前按 360×240 画布单位估算节点，上方工具和下方卡片按屏幕像素预留。
// 卡片横向由节点骨架限制在可见区内。挂载后按实际尺寸校正视口。
async function freeScreenPoint(rect: DOMRect): Promise<XYPosition> {
  const nodeWidth = 360;
  const nodeHeight = 240;
  const { x: viewX, y: viewY, zoom } = viewport.value;
  const area = visibleArea(rect);
  const height = area.bottom - area.top;
  const toolbarHeight = Math.min(90, height * 0.26);
  const groupHeight = toolbarHeight + nodeHeight * zoom + Math.min(200, height * 0.56);
  const fitsHeight = height >= groupHeight;
  const origin = {
    x: (area.left + area.right - nodeWidth * zoom) / 2,
    y: area.top + toolbarHeight + Math.max(0, (height - groupHeight) / 2),
  };
  const boxes = flow.getNodes.value.filter(node => !node.hidden)
    .map(({ computedPosition: { x, y }, dimensions: { width, height } }) => ({ left: x, top: y, right: x + width, bottom: y + height }));
  const free = ({ x, y }: XYPosition, list = boxes) => !list.some(box => x < box.right && x + nodeWidth > box.left && y < box.bottom && y + nodeHeight > box.top);
  // 可见区里每 16px 一个候选，离中心近的先试。
  const points: { point: XYPosition; distance: number }[] = [];
  for (let column = Math.ceil((area.left - origin.x) / 16); origin.x + column * 16 + nodeWidth * zoom <= area.right; column++) {
    for (let row = Math.ceil((area.top + toolbarHeight - origin.y) / 16); origin.y + row * 16 + nodeHeight * zoom <= area.bottom; row++) {
      const point = { x: origin.x + column * 16, y: origin.y + row * 16 };
      if (!fitsHeight || point.y - toolbarHeight + groupHeight <= area.bottom) points.push({ point, distance: fitsHeight ? Math.hypot(column, row) : row * 1e6 + Math.abs(column) });
    }
  }
  // 多人同时按“+”时，相同视口会选中完全相同的空位。按房间内的连接编号错开自动落点，
  // 不改变手动指定的位置。不同视口和刚加入、还未收到光标的成员仍可能重叠。
  const room = collab.room;
  let ahead = publicWeb.value && room ? [...room.clients].filter(([id, member]) =>
    id < room.client.value && member.presence.canvas === canvasId.value).length : 0;
  const reserve = ({ x, y }: XYPosition) => {
    if (!ahead) return false;
    ahead--;
    boxes.push({ left: x, top: y, right: x + nodeWidth, bottom: y + nodeHeight });
    return true;
  };
  for (const { point } of points.sort((a, b) => a.distance - b.distance)) {
    const position = screenToFlowCoordinate(point);
    if (free(position) && !reserve(position)) return point;
  }
  // 可见区里没有空位：在画布上按格（横向 400、纵向 272，比估算的节点各宽出 40、32）从视口中心向外逐圈找，越过全部节点的范围后必有空位。
  // 格距取吸附网格 16 的倍数：center 开了吸附时是 16 的倍数，平移后节点菜单按同一个屏幕点再吸附一次，落点仍是找到的这一格。
  const columnStep = 400;
  const rowStep = 272;
  const center = screenToFlowCoordinate(origin);
  for (let ring = 0; ; ring++) {
    const near = boxes.filter(box => box.right > center.x - ring * columnStep && box.left < center.x + ring * columnStep + nodeWidth
      && box.bottom > center.y - ring * rowStep && box.top < center.y + ring * rowStep + nodeHeight);
    const cells: XYPosition[] = [];
    // 只取这一圈：两端的列取整列，中间的列只取上下两格。
    for (let column = -ring; column <= ring; column++) {
      for (let row = -ring; row <= ring; row += Math.abs(column) === ring ? 1 : ring * 2) cells.push({ x: center.x + column * columnStep, y: center.y + row * rowStep });
    }
    const cell = cells.sort((a, b) => Math.hypot(a.x - center.x, a.y - center.y) - Math.hypot(b.x - center.x, b.y - center.y)).find(point => free(point, near) && !reserve(point));
    if (!cell) continue;
    // 不用过渡动画：Vue Flow 只在过渡正常结束时 resolve，中途被按下鼠标、滚轮打断就一直不返回，节点菜单也不会打开。
    await flow.setViewport({ x: viewX + (center.x - cell.x) * zoom, y: viewY + (center.y - cell.y) * zoom, zoom });
    return origin;
  }
}

async function changeHistory(direction: "undo" | "redo") {
  try {
    await canvasHistory[direction]();
    edgeDisconnect.value = undefined;
  } catch (error) {
    ElMessage.error(
      axios.isAxiosError<{ message?: string }>(error)
        ? error.response?.data.message || error.message
        : error instanceof Error
        ? error.message
        : "恢复画布失败"
    );
  }
}

let saving = Promise.resolve();
let flushing = Promise.resolve();
let saveError: unknown;
let savePaused = false;
let saveCancelled = false;
let changedWhilePaused = false;
let saveRevision = 0;
// 当前画布最近一次读到或写入的文本。打开画布后节点会把同样的取值重新赋一遍（如模型列表到达后重算模型参数），
// 内容没变：序列化结果和它相同就不写，也不算未保存。收到别人的修改后磁盘由对方保存，这里清空，下次照常写入。
let savedText: string | undefined;
// 装载画布、收到别人的修改时加一：写入途中发生过这两件事，写完不再把这次写入的文本记成 savedText，以免盖掉装载或清空的结果。
let savedTextVersion = 0;
// 磁盘上画布的版本（内容摘要）和与它对应的画布文本。版本在打开画布时由画布菜单给出，文本取装载后的序列化结果，之后随每次写入更新；
// 同一服务的其他窗口、局域网浏览器、手机端保存过这个画布时版本对不上，以这份文本为基准合并双方的修改，见 writeCanvas。
let diskRevision: string | undefined;
let diskIdentity = "";
let diskText: string | undefined;
let writingText: string | undefined;

function setDiskRevision(snapshot: TextSnapshot, restored: boolean, draft?: RoomDraft) {
  diskRevision = snapshot.revision;
  diskIdentity = snapshot.identity;
  if (canvasRoom && project.value?.directory) {
    canvasRoom.open(project.value.directory, canvasId.value, snapshot, draft?.operations);
    for (const copy of draft?.copies ?? []) {
      showCopy("刷新前的修改", `“${copy.label}”有未确认保存的内容，请核对并复制需要保留的部分。`, copy);
    }
    return;
  }
  const restoredFrom = restored ? snapshot.text : undefined;
  if (restoredFrom === undefined) return;
  // 装载时的监听把当前内容标成已保存。恢复的修改仍须以实际读到的文件为基准保存。
  if (savedText && collab.room) collab.restoreChanges(JSON.parse(restoredFrom), JSON.parse(savedText));
  diskText = savedText = restoredFrom;
  scheduleCanvasSave();
}

function getCanvasDraft() {
  if (saveCancelled || !diskRevision) return;
  if (canvasRoom) {
    const operations = canvasDirty.value ? canvasRoom.draft() ?? [] : [];
    const copies = [...pendingCopies];
    for (const id of nodeDocument.states.keys()) {
      const copy = nodeDraft(id);
      if (copy) copies.push(copy);
    }
    if (operations.length || copies.length) return { operations, copies };
    return;
  }
  if (!canvasDirty.value) return;
  const text = mediaResults.serialize();
  return { revision: diskRevision, identity: diskIdentity, text, writingText: writingText === text ? undefined : writingText };
}

function beforeUnload(event: BeforeUnloadEvent) {
  if (saveCancelled || !canvasId.value) return;
  if (!pendingCopies.size && !canvasDirty.value && ![...nodeDocument.states.values()].some(state => state.dirty)) return;
  saveCanvas.flush();
  event.preventDefault();
  event.returnValue = "";
}

function mergeSnapshot(snapshot: TextSnapshot, reconnecting = false) {
  if (diskRevision && snapshot.identity !== diskIdentity) throw new Error("原画布已移动或被替换，未合并当前修改，请重新打开画布");
  diskIdentity = snapshot.identity;
  const remote = JSON.parse(snapshot.text) as { toonflowCanvas?: boolean; nodes?: Node[]; edges?: Edge[] } | null;
  if (remote?.toonflowCanvas !== true || !Array.isArray(remote.nodes) || !Array.isArray(remote.edges)) throw new Error("磁盘上的画布文件格式无效，未覆盖");
  const base = diskText ? JSON.parse(diskText) : { nodes: [], edges: [] };
  const conflicts = collab.merge(base, JSON.parse(mediaResults.serialize()), { nodes: remote.nodes, edges: remote.edges }, reconnecting);
  if (conflicts) ElMessage.warning({ message: `${conflicts} 个节点或连线同时在其他窗口或设备上修改过，已保留当前窗口的版本`, grouping: true });
  diskRevision = snapshot.revision;
  diskText = snapshot.text;
}

// 写入当前画布时带上磁盘版本，对不上时服务端返回 409：读出磁盘上的画布合并后带新版本再写；不知道版本时先读再写。
// ACT: 对方一直在保存时最多合并 5 次，之后按保存失败提示，修改留在本页等下次保存。
async function writeCanvas(directory: string, fileName: string, text: string) {
  const files = useWorkspaceFiles(directory);
  const isCurrent = () => directory === project.value?.directory && fileName === canvasId.value;
  for (let attempt = 0; attempt < 5; attempt++) {
    if (diskRevision) {
      try {
        writingText = text;
        const revision = await files.writeTextSnapshot(fileName, text, { revision: diskRevision, identity: diskIdentity, encoding: "utf-8" });
        if (isCurrent()) [diskRevision, diskText] = [revision, text];
        return text;
      } catch (error) {
        if (!axios.isAxiosError<{ data?: { code?: string } }>(error) || error.response?.status !== 409 || error.response.data.data?.code !== "ESTALE") throw error;
      } finally {
        writingText = undefined;
      }
    }
    const snapshot = await files.readTextSnapshot(fileName).catch((error: unknown) => {
      if (!axios.isAxiosError(error) || error.response?.status !== 404) throw error;
    });
    if (!isCurrent()) throw new Error("画布已切换，未合并其他窗口的修改");
    // 画布文件已在别处删除或移动：按本页内容只新建不覆盖，修改不丢；不知道新文件的版本，下次保存先读再写。
    if (!snapshot) {
      await files.write(fileName, text, true);
      if (isCurrent()) [diskRevision, diskText] = [undefined, text];
      ElMessage.warning({ message: "画布文件已在其他窗口或设备上删除或移动，已按当前窗口的内容重新创建", grouping: true });
      return text;
    }
    mergeSnapshot(snapshot);
    text = mediaResults.serialize();
  }
  throw new Error("画布正被其他窗口频繁保存，这次没有写入，修改仍在当前窗口");
}

// 等待期间其他成员也可能刚刚添加节点，按当前画布上的附件状态决定何时可写。
const initializingFiles = computed(() => publicWeb.value && [...nodeDocument.states.values()].some(state => state.initializing));
function waitForInitialFiles() {
  return new Promise<void>(resolve => {
    // ACT: 最多等 5 秒，附件仍未就绪时把原文随画布保存，不能无限拖延其他修改。
    const timeout = setTimeout(finish, 5000);
    const stop = watch(initializingFiles, pending => { if (!pending) finish(); }, { flush: "post" });
    function finish() {
      stop();
      clearTimeout(timeout);
      resolve();
    }
  });
}

const saveCanvas = debounce((directory: string, fileName: string) => {
  if (collabPaused.value) {
    changedWhilePaused = true;
    return;
  }
  const queuedText = canvasRoom ? "" : mediaResults.serialize();
  const queuedVersion = savedTextVersion;
  const queuedDiskRevision = diskRevision;
  const queuedIdentity = diskIdentity;
  const revision = saveRevision;
  const isCurrent = () => directory === project.value?.directory && fileName === canvasId.value;
  // ACT: 同页保存按顺序完成，防止慢请求覆盖后续修改；多个页面的并发编辑由 writeCanvas 按磁盘版本合并。
  // 排在前面的写入完成后才比较，前一次写入还没落盘时撤销回原样，仍会写回。
  saving = saving.then(async () => {
    try {
      const initializing = isCurrent() && initializingFiles.value;
      if (initializing) {
        await waitForInitialFiles();
        if (saveCancelled) return;
      }
      if (canvasRoom) {
        await canvasRoom.save(directory, fileName);
      } else if (!isCurrent()) {
        if (!queuedDiskRevision) throw new Error("画布已切换，无法确认文件版本，未覆盖画布");
        await useWorkspaceFiles(directory).writeTextSnapshot(fileName, queuedText, { revision: queuedDiskRevision, identity: queuedIdentity, encoding: "utf-8" });
      } else {
        // 前一笔写入可能刚合并了别处的修改，不能拿合并前的排队内容配合并后的磁盘版本。
        const textVersion = savedTextVersion;
        const text = !initializing && queuedVersion === textVersion && revision === saveRevision ? queuedText : mediaResults.serialize();
        if (text !== savedText) {
          const written = await writeCanvas(directory, fileName, text);
          if (isCurrent() && textVersion === savedTextVersion) savedText = written;
        }
      }
      saveError = undefined;
      canvasSaveError.value = "";
      if (revision === saveRevision) {
        canvasDirty.value = false;
        collab.saved();
        canvasRoom?.drain();
      }
    } catch (err) {
      saveError = err;
      if (canvasRoom && !canvasDirty.value) return;
      // 没收到响应（断网、超时）时不知道服务端写没写进去，之后不再按上次的内容跳过。
      if (!axios.isAxiosError(err) || !err.response) savedText = undefined;
      const message = axios.isAxiosError<{ message?: string }>(err) ? err.response?.data.message || err.message : err instanceof Error ? err.message : "画布保存失败";
      // 同一原因只提示一次，保存成功或原因变化后才再提示；没保存上的状态由画布顶部的“未保存”标记常驻显示。
      // 提示和“未保存”标记、离开弹窗用同一个原因：没有响应时 http.ts 已把 axios 的原文换成当前界面语言的说明。
      if (message !== canvasSaveError.value) ElMessage.error({ message, grouping: true });
      canvasSaveError.value = message;
    }
  });
}, canvasRoom ? 100 : 500, canvasRoom ? { maxWait: 750 } : {});

function scheduleCanvasSave() {
  if (saveCancelled) return;
  canvasDirty.value = true;
  saveRevision++;
  if (savePaused || collabPaused.value) {
    changedWhilePaused = true;
    return;
  }
  const directory = project.value?.directory;
  if (directory && canvasId.value) saveCanvas(directory, canvasId.value);
}

watch(collabPaused, paused => {
  if (paused || savePaused || !changedWhilePaused) return;
  changedWhilePaused = false;
  const directory = project.value?.directory;
  if (directory && canvasId.value) saveCanvas(directory, canvasId.value);
});

// 先补读断线期间已落盘的修改，再补存自己的修改。没有同伴在线时也要恢复保存。
async function reconnectCanvas(signal: AbortSignal) {
  const directory = project.value?.directory;
  const fileName = canvasId.value;
  if (!directory || !fileName || saveCancelled) return;
  const current = () => !signal.aborted && !saveCancelled && directory === project.value?.directory && fileName === canvasId.value;
  await saving;
  if (!current()) return;
  if (canvasRoom) {
    if (canvasDirty.value) {
      saveCanvas(directory, fileName);
      saveCanvas.flush();
      await saving;
    }
    if (current()) await canvasRoom.refresh(signal);
    return;
  }
  const version = savedTextVersion;
  const revision = saveRevision;
  const pendingSave = saving;
  try {
    const snapshot = await useWorkspaceFiles(directory).readTextSnapshot(fileName, { signal });
    // GET 途中防抖队列可能已提交更新，不能把晚到的旧快照套到新基线上。
    if (current() && !savePaused && pendingSave === saving && version === savedTextVersion && revision === saveRevision && snapshot.revision !== diskRevision) mergeSnapshot(snapshot, true);
  } catch (error) {
    if (signal.aborted) return;
    ElMessage.error(error instanceof Error ? error.message : "画布同步失败");
  }
  if (current() && canvasDirty.value) scheduleCanvasSave();
}

function scheduleCanvasChange() {
  scheduleCanvasSave();
  canvasHistory.record();
}

const elementSaveWatchers = new Map<Node | Edge, () => void>();
// ACT: 仅增删、替换元素时扫描列表；位移与 data 各自监听，单个节点变化不遍历其余节点。
watch(
  () => [...persistentNodes.value, ...flow.edges.value.filter(mediaResults.isPersistent)],
  (elements, previous) => {
    if (previous?.length === elements.length && elements.every((item, index) => item === previous[index])) return;
    const current = new Set<Node | Edge>(elements);
    // 撤销或重做时 Vue Flow 会重建整份边列表，引用变了但内容相同的边只换监听器。
    const unchanged = new Set<Edge>();
    // 仅由他人增删引起的列表变化不保存、不记入撤销；单纯调整顺序仍按本地修改处理。
    let changes = 0;
    let local = false;
    for (const [element, stop] of elementSaveWatchers) {
      if (!current.has(element)) {
        stop();
        elementSaveWatchers.delete(element);
        const replacement = !isNode(element) && flow.findEdge(element.id);
        if (replacement && current.has(replacement) && collab.sameEdge(element, replacement)) {
          unchanged.add(replacement);
          continue;
        }
        changes++;
        local = collab.removed(element) || local;
      }
    }
    for (const element of elements) {
      if (elementSaveWatchers.has(element)) continue;
      if (isNode(element) || !unchanged.has(element)) {
        changes++;
        const addedHere = collab.changed(element);
        local ||= addedHere;
        if (isNode(element)) {
          const origin = newNodes.get(element);
          if (origin && addedHere) void animateNewNode(element, origin);
          if (origin) newNodes.delete(element);
        }
      }
      // 与 toObject 排除的运行态字段保持一致，其他自定义持久字段仍参与自动保存。
      const runtimeFields = isNode(element) ? nodeNonStructuralFields : edgeNonStructuralFields;
      // 延后挂载的节点在挂载时写入自己的数据不算修改，和打开画布时一起挂载的节点一样。
      const changed = () => !deferredNodes.mounting.has(element.id) && collab.changed(element);
      const stopFields = watch(
        () => {
          // 插件从加载骨架切换到实际节点时会重新注册端口回调，函数和未定义值不属于画布文件。
          const fields: Record<string, unknown> = {};
          for (const key of Object.keys(element)) if (!runtimeFields.has(key)) fields[key] = Reflect.get(element, key);
          return JSON.stringify(fields);
        },
        () => { if (changed()) scheduleCanvasChange(); },
        { flush: "post" }
      );
      // 独立正文的加载和同步不改变画布 JSON，不能把包含旧标题的整节点当成本地修改回发。
      const stopData = watch(
        () => JSON.stringify(isNode(element) ? { ...element.data, label: undefined } : element.data),
        () => { if (changed()) scheduleCanvasSave(); },
        { flush: "post" },
      );
      const stopName = isNode(element)
        ? watch(
            () => element.data?.label,
            () => { if (changed()) scheduleCanvasChange(); },
            { flush: "post" }
          )
        : () => {};
      let stopDimensions = () => {};
      if (isNode(element)) {
        const parents = computed(() => element.parentNode ? getNodeAncestors(element, flow.nodeLookup.value) : []);
        let dimensionsChanged = false;
        stopDimensions = watch(
          [
            () => element.parentNode ? element.dimensions.width : undefined,
            () => element.parentNode ? element.dimensions.height : undefined,
            () => !!element.parentNode && [element, ...parents.value].some(node => node.dragging || node.resizing),
          ],
          ([width, height, interacting], [previousWidth, previousHeight]) => {
            dimensionsChanged ||= width !== previousWidth || height !== previousHeight;
            if (!dimensionsChanged || interacting) return;
            dimensionsChanged = false;
            if (!collab.canFitParent(element.id)) return;
            // ACT: 尺寸变化延后到拖动、缩放结束贴合，只调整祖先分组，不改变节点归属。
            const groups = new Set(parents.value.filter(node => node.type === "canvasGroup"));
            if (groups.size) fitGroupBounds(flow.getNodes.value, groups, true);
          },
          { flush: "post" },
        );
      }
      elementSaveWatchers.set(element, () => {
        stopFields();
        stopData();
        stopName();
        stopDimensions();
      });
    }
    if (local || (!canvasRoom && !changes && elements.some((element, index) => element.id !== previous?.[index]?.id))) scheduleCanvasChange();
  },
  { immediate: true, flush: "post" }
);
onScopeDispose(() => elementSaveWatchers.forEach((stop) => stop()));
// 多选平移或缩放时，线条跟随视口绘制，暂停额外的流光动画帧。
const movingSelection = shallowRef(false);
const endSelectionMove = debounce(() => {
  movingSelection.value = false;
  canvasElement.value?.removeAttribute("data-moving-selection");
}, 150);
watch(() => [viewport.value.x, viewport.value.y, viewport.value.zoom], () => {
  // 多租户窗口各自记住视口，平移、缩放不修改共享画布。
  if (!publicWeb.value && !saveError) scheduleCanvasSave();
  // ACT: 视口平移缩放只改 transform，传送到 body 的节点弹层（popper）收不到滚动事件而停在原地。
  // .vue-flow 是 overflow:hidden 的滚动父级，popper 只在弹层可见时监听它的 scroll，这里补发一次让所有已打开的弹层跟随锚点。
  flow.vueFlowRef.value?.dispatchEvent(new Event("scroll"));
  if (flow.getSelectedNodes.value.length > 1) {
    if (!movingSelection.value) {
      movingSelection.value = true;
      canvasElement.value?.toggleAttribute("data-moving-selection", true);
    }
    endSelectionMove();
  }
}, { flush: "post" });
onScopeDispose(endSelectionMove.cancel);

watch(
  [() => project.value?.directory, canvasId],
  ([directory, fileName], [previousDirectory, previousFileName]) => {
    if (directory !== previousDirectory) {
      workspaceController.abort(new Error("工作区已切换，本轮画布操作已停止"));
      workspaceController = new AbortController();
    }
    edgeDisconnect.value = undefined;
    dragCopy = undefined;
    pointerPosition = undefined;
    resetCanvasKeys();
    // 同一实例只在重新装载画布时失效；重命名仅更新保存路径。
    if (directory !== previousDirectory || !fileName || !previousFileName) {
      canvasRoom?.close();
      mediaResults.cancelAll();
      canvasController.abort(new Error("画布已重新加载，本次画布调用已停止"));
      canvasController = new AbortController();
      // 画布内容已放入、节点已挂载：此刻的内容就是磁盘上的内容，装载过程中的改动标记作废。
      // ACT: 每次打开画布多序列化一次，几千个节点时约多 26ms。
      savedTextVersion++;
      savedText = !canvasRoom && directory && fileName ? mediaResults.serialize() : undefined;
      diskText = savedText;
      canvasDirty.value = false;
    } else if (directory) {
      // 本窗口已完成改名，后续提交要绑定新路径。远端刷新不会走这里，不能借刷新改绑旧稿。
      saving = saving.then(async () => {
        if (directory !== project.value?.directory || canvasId.value !== fileName) return;
        const snapshot = await useWorkspaceFiles(directory).readTextSnapshot(fileName);
        if (directory !== project.value?.directory || canvasId.value !== fileName) return;
        diskIdentity = snapshot.identity;
        canvasRoom?.rename(fileName, diskIdentity);
      }).catch(error => { ElMessage.error(error instanceof Error ? error.message : "无法确认改名后的画布"); });
    }
    if (!savePaused) saveCanvas.flush();
  },
  { flush: "sync" }
);

// ACT: 切换显示面板不会卸载画布；仅清理交互，不中断本轮工具调用。
watch(() => props.active, (active) => {
  if (!active) assetsVisible.value = false;
  edgeDisconnect.value = undefined;
  dragCopy = undefined;
  pointerPosition = undefined;
  resetCanvasKeys();
}, { flush: "sync" });

function flushCanvasSave(action?: () => Promise<void>): Promise<void> {
  // ACT: 完整保存及其文件操作串行执行，重命名暂停期间的显式保存也必须等待。
  const next = flushing.then(() => saveCanvasState(action)).then(() => { canvasSaveError.value = ""; }, error => {
    canvasSaveError.value = axios.isAxiosError<{ message?: string }>(error) ? error.response?.data.message || error.message : error instanceof Error ? error.message : "画布保存失败";
    throw error;
  });
  flushing = next.catch(() => {});
  return next;
}

async function saveCanvasState(action?: () => Promise<void>) {
  if (saveCancelled) throw new Error("画布保存已取消");
  if (collabPaused.value) throw new Error("协同连接已中断，画布已暂停保存");
  await Promise.all(persistentNodes.value.map((node) => useNodeEvent(node.id, flow).emit("save")));
  await nextTick();
  if (saveCancelled) throw new Error("画布保存已取消");
  if (saveError && project.value?.directory && canvasId.value) saveCanvas(project.value.directory, canvasId.value);
  if (action) savePaused = true;
  try {
    let changed: boolean;
    do {
      if (saveCancelled) throw new Error("画布保存已取消");
      const revision = saveRevision;
      if (changedWhilePaused && project.value?.directory && canvasId.value) {
        saveCanvas(project.value.directory, canvasId.value);
        changedWhilePaused = false;
      }
      saveCanvas.flush();
      await saving;
      if (saveError) throw saveError;
      await nextTick();
      // ACT: 只有写入期间的变化才再保存一轮；保存事件自身写回节点数据的改动（如运行中的时钟）不计入，
      // 否则每次保存都改数据的节点会让循环永不结束。最后一次保存事件带来的改动交给自动保存落盘。
      changed = revision !== saveRevision;
      // 画布写入期间节点可能完成生成，等新增落盘后重新保存变化。
      await Promise.all(persistentNodes.value.map((node) => useNodeEvent(node.id, flow).emit("save")));
      await nextTick();
    } while (changed);
    if (saveCancelled) throw new Error("画布保存已取消");
    await action?.();
  } finally {
    if (action && !saveCancelled) {
      savePaused = false;
      if (changedWhilePaused && project.value?.directory && canvasId.value) saveCanvas(project.value.directory, canvasId.value);
      changedWhilePaused = false;
    }
  }
}

function cancelCanvasSave() {
  saveCancelled = true;
  savePaused = true;
  changedWhilePaused = false;
  saveCanvas.cancel();
}
function canUseCanvasClipboard(event: Event) {
  const target = event.target;
  return props.active && !event.defaultPrevented && !props.settingsVisible && !!canvasId.value && !!project.value?.directory
    && target instanceof Element
    && !target.closest("input, textarea, select, button, [contenteditable]:not([contenteditable='false']), [role='textbox'], [role='slider'], [role='dialog'], #agentPanel")
    && (target === document.body || target === document.documentElement || canvasElement.value?.contains(target));
}

function beforeClipboard(event: Event) {
  if (!canUseCanvasClipboard(event)) return;
  if (event.type === "beforecopy" && (!flow.getSelectedNodes.value.length || window.getSelection()?.toString())) return;
  // ACT: WKWebView 通过 beforecopy/beforepaste 判定非输入区能否使用原生编辑菜单。
  event.preventDefault();
}

function copyNode(event: ClipboardEvent) {
  if (!canUseCanvasClipboard(event) || !flow.getSelectedNodes.value.length || window.getSelection()?.toString()) return;
  event.preventDefault();
  void copySelectedNodes();
}

function assetFilePaths(outputs: NodeOutput[]) {
  return outputs.flatMap(({ value }) => typeof value === "object" ? assetFilePath(value.url) ?? [] : []);
}

// 这些素材放进系统剪贴板的方式，当前环境放不进去时返回 undefined；能不能复制和实际怎么写都以它为准。
// 全是文字时拼在一起；只有一张图片时按位图写，能直接贴进聊天窗口和修图软件；其余情况把其中的文件一起按“复制文件”放进去。
function clipboardContent(outputs: NodeOutput[]) {
  const texts = outputs.flatMap(output => output.dataType === "STRING" ? [output.value] : []);
  if (texts.length && texts.length === outputs.length) return { count: texts.length, text: texts.join("\n\n") };
  const [single] = outputs;
  if (outputs.length === 1 && single?.dataType === "IMAGE") return { count: 1, image: single.value };
  if (!clipboardFilesSupported || cloudStorage.value) return;
  const paths = [...new Set(assetFilePaths(outputs))];
  if (paths.length) return { count: paths.length, paths };
}

// 把素材写进剪贴板，返回写进去的个数，0 表示这些素材在当前环境放不进剪贴板。
async function copyAssets(directory: string, outputs: NodeOutput[]) {
  const content = clipboardContent(outputs);
  if (!content) return 0;
  if (content.text !== undefined) await writeClipboardText(content.text);
  else if (content.image) {
    const data = await useWorkspaceFiles(directory).read(content.image.url);
    await writeClipboardImage(new Blob([data], { type: content.image.mimeType || "image/png" }));
  } else await writeClipboardFiles(directory, content.paths);
  return content.count;
}

const nodeAssets = (node: GraphNode) => getAssetOutputs(node.data ?? {}).map(item => item.output);
const needsText = (node: GraphNode) => node.type === "remote-textNode" && (node.data?.textPath || node.data?.textSnapshot !== undefined)
  && !node.data.outputs?.text?.value;
// 多选菜单的“复制素材到剪贴板”是否可用：选中的节点（连同分组里的节点）里有能放进剪贴板的素材。
// 由菜单打开时调用，不随框选逐帧计算。
function canCopyAssets(selection: GraphNode[]) {
  const nodes = getSelectionTree(selection, flow.getNodes.value);
  return !!clipboardContent(nodes.flatMap(nodeAssets)) || nodes.some(node => needsText(node) && !node.data.outputs?.text);
}

// 复制选中的节点。快捷键默认复制素材，选中的节点没有素材或当前环境放不进剪贴板时才复制节点；多选菜单的两项分别只复制素材、只复制节点。
async function copySelectedNodes(only?: "assets" | "nodes") {
  if (copyingNodes || selectionInProgress(flow) || !project.value?.directory) return;
  const nodes = getSelectableTree(flow, flow.getSelectedNodes.value);
  if (!nodes.length) return;
  const directory = project.value.directory;
  const signal = canvasController.signal;
  copyingNodes = true;
  try {
    // 落盘的正文不在画布快照里。等选中的文本节点读完正文，再判断能复制哪些素材。
    const texts = nodes.filter(needsText);
    const textCopies = new Map<GraphNode, Record<string, unknown>>();
    if (texts.length) {
      await Promise.all(texts.map(async node => {
        textCopies.set(node, await copyNodeData(flow, node));
      }));
      signal.throwIfAborted();
      if (nodes.some(node => findNode(node.id) !== node)) throw new Error("节点已变化，请重新复制");
    }
    const copied = only === "nodes" ? 0 : await copyAssets(directory, nodes.flatMap(nodeAssets));
    if (copied) {
      if (!signal.aborted) ElMessage.success(copied > 1 ? t`已复制 ${copied} 个素材` : "已复制素材");
      return;
    }
    if (only === "assets") throw new Error("选中的节点没有能复制到剪贴板的素材");
    const ids = new Set(nodes.map(node => node.id));
    const snapshot = toObject();
    const savedNodes = new Map(snapshot.nodes.map(node => [node.id, node]));
    const copies = await Promise.all(nodes.map(async node => {
      const patch = textCopies.get(node) ?? await copyNodeData(flow, node);
      const saved = savedNodes.get(node.id)!;
      const parentNode = ids.has(saved.parentNode ?? "") ? saved.parentNode : undefined;
      return { ...saved, data: { ...saved.data, ...patch }, parentNode,
        ...(saved.parentNode && !parentNode ? { extent: undefined, expandParent: false } : {}),
        position: parentNode ? { ...saved.position } : { x: node.computedPosition.x, y: node.computedPosition.y } };
    }));
    signal.throwIfAborted();
    if (nodes.some(node => findNode(node.id) !== node || !isNodeReady(node))) throw new Error("节点已变化，请重新复制");
    const edges = snapshot.edges.filter(edge => ids.has(edge.source) && ids.has(edge.target));
    await copyNodesToClipboard(copies, edges, directory);
    if (!signal.aborted) ElMessage.success("已复制节点");
  } catch (error) {
    if (!signal.aborted) ElMessage.error(error instanceof Error ? error.message : "节点复制失败");
  } finally {
    copyingNodes = false;
  }
}

async function pasteNode(event: ClipboardEvent) {
  if (!canUseCanvasClipboard(event)) return;
  if (selectionInProgress(flow)) { event.preventDefault(); return; }
  const text = event.clipboardData?.getData("text/plain") ?? "";
  if (nodeClipboardCommand.test(text)) {
    event.preventDefault();
    await pasteNodeAtCenter(text);
    return;
  }
  const canvasSignal = canvasController.signal;
  let files = getClipboardMediaFiles(event);
  if (files.length || text.trim()) event.preventDefault();
  // ACT: 部分 WebView 不向 paste 事件暴露剪贴板文件，桌面端回退到原生剪贴板读取。
  if (!files.length && actualPlatform.isDesktop) files = await readClipboardFiles().catch(() => []);
  if (canvasSignal.aborted) return;
  if (!files.length && text.trim()) files = [new File([text], "粘贴文本.txt", { type: "text/plain" })];
  if (!files.length) return;
  event.preventDefault();
  const position = pastePosition();
  if (position) await importCanvasContent(files, position);
}

function pastePosition() {
  const rect = canvasElement.value?.getBoundingClientRect();
  if (!rect) return;
  const point = pointerPosition && pointerPosition.x >= rect.left && pointerPosition.x <= rect.right && pointerPosition.y >= rect.top && pointerPosition.y <= rect.bottom
    ? pointerPosition
    : { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  return screenToFlowCoordinate(point);
}

async function pasteNodeAtCenter(command?: string) {
  const position = pastePosition();
  if (position) await pasteClipboardNode(position, command);
}

async function importCanvasContent(files: File[], position: { x: number; y: number }) {
  const directory = project.value?.directory;
  if (!directory) return false;
  const canvasSignal = canvasController.signal;
  try {
    await canvasHistory.batch(async () => {
      const ids = await importCanvasFiles(files, position, { directory, availableNodes: availableNodes.value, signal: canvasSignal, flow });
      placePastedNodes(position, ids, canvasSignal);
    });
    return true;
  } catch (error) {
    if (!canvasSignal.aborted) ElMessage.error(error instanceof Error ? error.message : "剪贴板内容导入失败");
    return false;
  }
}

async function pasteClipboardNode(position: { x: number; y: number }, command?: string) {
  if (!props.active || !canvasId.value || !project.value?.directory) return false;
  const canvasSignal = canvasController.signal;
  try {
    const directory = project.value.directory;
    const text = command ?? (await readClipboardText());
    const snapshot = await readClipboardNodes(text, directory);
    if (canvasSignal.aborted) return false;
    if (snapshot) {
      if (snapshot.nodes.some(node => node.type !== "canvasGroup" && !availableNodes.value.some(item => item.type === node.type))) {
        throw new Error("请先安装并启用对应的节点插件");
      }
      const ids = new Map(snapshot.nodes.map(node => [node.id, crypto.randomUUID()]));
      for (const node of snapshot.nodes) remapNodeReferences(node, ids);
      const roots = snapshot.nodes.filter(node => !node.parentNode);
      const left = Math.min(...roots.map(node => node.position.x));
      const top = Math.min(...roots.map(node => node.position.y));
      await canvasHistory.batch(async () => {
        flow.removeSelectedElements();
        addNodes(snapshot.nodes.map(node => ({ ...node, id: ids.get(node.id)!, parentNode: ids.get(node.parentNode ?? ""), selected: true,
          position: node.parentNode ? node.position : { x: position.x + node.position.x - left, y: position.y + node.position.y - top } })));
        placePastedNodes(position, [...ids.values()], canvasSignal);
        await nextTick();
        if (canvasSignal.aborted) return;
        addEdges(snapshot.edges.map(edge => ({ ...edge, id: crypto.randomUUID(), source: ids.get(edge.source)!, target: ids.get(edge.target)! })));
      });
      return true;
    }
    const files = await readClipboardFiles().catch((error): File[] => {
      if (text.trim()) return [];
      throw error;
    });
    if (canvasSignal.aborted) return false;
    if (!files.length && text.trim()) files.push(new File([text], "粘贴文本.txt", { type: "text/plain" }));
    if (!files.length) throw new Error("剪贴板中没有可粘贴的节点、文本、图片、视频或音频");
    return await importCanvasContent(files, position);
  } catch (error) {
    const pasteShortcut = generalSettings.value.canvasShortcuts.paste;
    const clipboardMessage = getShortcutBindings(pasteShortcut).some(binding => /^(Ctrl|Meta)\+KeyV$/.test(binding))
      ? t`无法读取剪贴板，请在画布上按 ${shortcutLabel(pasteShortcut)} 粘贴`
      : translate("无法读取剪贴板，请允许浏览器访问剪贴板");
    if (!canvasSignal.aborted)
      ElMessage.error(
        error instanceof DOMException && error.name === "NotAllowedError" ? clipboardMessage : error instanceof Error ? error.message : "剪贴板内容粘贴失败"
      );
    return false;
  }
}
function zoomCanvas(event: WheelEvent | (Event & { scale: number })) {
  if (event.type === "gestureend") gestureScale = undefined;
  if (!props.active || props.settingsVisible || document.fullscreenElement || flow.userSelectionActive.value) return;
  if (!(event.target instanceof Element) || !event.target.closest(".vue-flow__pane, .vue-flow__node, .vue-flow__edge, .vue-flow__nodesselection")) return;
  let factor: number;
  let point = pointerPosition;
  if ("scale" in event) {
    if (!Number.isFinite(event.scale) || event.scale <= 0) return;
    factor = event.type === "gesturechange" && gestureScale !== undefined ? event.scale / gestureScale : 1;
    gestureScale = event.type === "gestureend" ? undefined : event.scale;
  } else {
    // ACT: 切回窗口或画布时可能漏掉 Ctrl 按下。仅将细小的纵向像素滚动视为模拟捏合，
    // 12px 按捏合系数换算相当于普通滚轮的 120px。WebKit 原生手势优先。
    const pinching = event.ctrlKey && (gestureScale !== undefined
      || !controlPressed && document.hasFocus() && event.deltaMode === WheelEvent.DOM_DELTA_PIXEL
        && event.deltaX === 0 && Math.abs(event.deltaY) <= 12);
    const explicitZoom = shortcutPressed(event, wheelZoomShortcut.value, pressedCodes);
    // 默认滚轮缩放时保留控件自己的滚动，Ctrl+滚轮由画布统一处理，避免节点再次放大步长。
    if (defaultWheelZoom.value && !event.ctrlKey && !explicitZoom
      && event.target.closest(".nowheel, input, textarea, select, [contenteditable]:not([contenteditable='false']), [role='slider']")) return;
    if (!pinching && !defaultWheelZoom.value && !explicitZoom) {
      if (!event.ctrlKey) return;
      // 实体 Ctrl 未绑定缩放时，阻止 Vue Flow 和节点骨架将它误判为捏合。
      factor = 1;
    } else if (pinching && gestureScale !== undefined) {
      factor = 1;
    } else if (pinching) {
      factor = 2 ** (-event.deltaY * 0.02);
    } else {
      // ACT: 捏合已单独处理；实体滚轮只按 deltaMode 换算，避免 Vue Flow 基于 UA 的额外倍率。
      const delta = -event.deltaY * (event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.002);
      factor = 2 ** delta;
    }
    point = { x: event.clientX, y: event.clientY };
  }
  const zoom = flow.d3Zoom.value;
  const selection = flow.d3Selection.value;
  if (!zoom || !selection) return;
  event.preventDefault();
  event.stopPropagation();
  if (factor === 1) return;
  if (!("scale" in event)) return canvasWheel.zoom(event, factor);
  canvasWheel.finish();
  const bounds = selection.node()?.getBoundingClientRect();
  if (!bounds) return;
  point ??= { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
  selection.call<[number, [number, number], Event]>(zoom.scaleBy, factor, [point.x - bounds.left, point.y - bounds.top], event);
}

function preventMiddleClick(event: MouseEvent) {
  if (event.button === 1) event.preventDefault();
}

const editingSelector = "input, textarea, select, button, [contenteditable]:not([contenteditable='false']), [role='textbox'], [role='slider']";
const nodeControlSelector = editingSelector + ", .floatingSlot";

// 选框是否让点击穿透取决于按键和工具。节点控件可能拦截点击，不能依赖节点的冒泡回调恢复穿透。
const multiSelectionMode = ref(false);
function setMultiSelectionMode(active: boolean) {
  multiSelectionMode.value = active;
  flow.multiSelectionActive.value = active;
}

function syncSelectionTool() {
  setMultiSelectionMode(props.active && !props.settingsVisible && selectMode.value && !handMode.value);
}

watch([selectMode, handMode], syncSelectionTool, { flush: "sync" });

function updateCanvasSelection(event: MouseEvent | KeyboardEvent) {
  controlPressed = event.ctrlKey;
  const shortcuts = generalSettings.value.canvasShortcuts;
  const enabled = props.active && !props.settingsVisible && !handMode.value;
  const toggle = enabled && shortcutPressed(event, shortcuts.multiSelection, pressedCodes);
  const append = enabled && shortcutPressed(event, shortcuts.appendSelection, pressedCodes);
  // 触屏框选工具仍可直接点按切换选择。
  setMultiSelectionMode(enabled && (selectMode.value || toggle || append));
  selectionKeyPressed.value = toggle || append || defaultDragSelection.value || shortcutPressed(event, shortcuts.selection, pressedCodes);
  return toggle ? "toggle" : append ? "append" : undefined;
}

// 按下时固定选区和操作，拖动时只合并 Vue Flow 已算好的命中 ID，不再逐帧改写两次节点。
let boxSelection: { ids: Set<string>; expanded: Set<string>; toggle: boolean; hadFrame: boolean } | undefined;
let preservePaneClick = false;
// 节点与选区覆盖层按下时记录初态：
// 1. 按下未选节点后（无论修饰键先按还是后按），超过屏幕拖动阈值时临时关闭 multiSelectionActive，让 Vue Flow 的 startDrag 只拖动该节点。
// 2. 轻移后可能收不到原生 click。先等浏览器派发点击，未触发拖动且未收到点击时再补选。
type NodePointerPress = {
  pointerId: number;
  nodeId?: string;
  wasSelected: boolean;
  overlay?: Element;
  temporarySelection?: GraphNode;
  startX: number;
  startY: number;
  moved: boolean;
  dragged: boolean;
};
type PendingNodeClick =
  | { kind: "node"; nodeId: string; select: boolean; event: PointerEvent; timer: number }
  | { kind: "selection"; nodeId?: string; overlay: Element; event: PointerEvent; timer: number };
let nodePress: NodePointerPress | undefined;
let pendingNodeClick: PendingNodeClick | undefined;
// ACT: 触屏和笔补选后按指针编号去重，最多保留 8 次。旧 WebView 只发 MouseEvent 时，
// 只能匹配下次按下前 1 秒内同位置的点击。宿主统一支持 PointerEvent 后可移除坐标判断。
const handledPointers = new Set<number>();
let lastFallback: { id: number; x: number; y: number; time: number } | undefined;
function rememberPointer(event: PointerEvent) {
  if (event.pointerType !== "touch" && event.pointerType !== "pen") return;
  if (handledPointers.size >= 8) handledPointers.delete(handledPointers.values().next().value!);
  handledPointers.add(event.pointerId);
  lastFallback = { id: event.pointerId, x: event.clientX, y: event.clientY, time: performance.now() };
}
function consumeDelayedClick(event: MouseEvent) {
  if (event instanceof PointerEvent && event.pointerType) {
    if (event.pointerType !== "touch" && event.pointerType !== "pen") return false;
    if (lastFallback?.id === event.pointerId) lastFallback = undefined;
    return handledPointers.delete(event.pointerId);
  }
  if (!event.detail || !lastFallback || performance.now() - lastFallback.time > 1000
    || Math.hypot(event.clientX - lastFallback.x, event.clientY - lastFallback.y) > dragThreshold) return false;
  handledPointers.delete(lastFallback.id);
  lastFallback = undefined;
  return true;
}
function clearPendingNodeClick() {
  if (!pendingNodeClick) return;
  window.clearTimeout(pendingNodeClick.timer);
  pendingNodeClick = undefined;
}
function bindNodePressListeners() {
  window.addEventListener("pointermove", handleNodePointerMove, true);
  window.addEventListener("pointerup", clearNodePress, true);
  window.addEventListener("pointercancel", clearNodePress, true);
  window.addEventListener("blur", clearNodePress);
}
// 只有分组成员变化才需重建，普通画布拖框时无需每帧扫描全部节点来判断分组。
const groupedNodes = computed(() => flow.nodes.value.filter(node => node.parentNode));
// 单击组标题时只高亮组本身。即使目标成员已单独高亮，其他成员也可能仍由组代表。
function expandSelectedGroup(node: GraphNode) {
  if (!node.parentNode) return;
  const group = getNodeAncestors(node, flow.nodeLookup.value).reverse().find(parent => parent.selected);
  if (!group) return;
  selectGroupMembers(group);
}

// 组标题只能代表完整选区。含不可选成员时改为高亮可操作的成员，避免复制、删除带上其余节点。
function selectGroupMembers(group: GraphNode, keepCompleteGroup = false) {
  const { members, ids } = selectableMembers(flow, [group], mediaResults.isPersistent);
  if (keepCompleteGroup && ids.has(group.id)) return;
  for (const member of members) member.selected = ids.has(member.id);
}

// 单独操作组内节点时取消未完整选中的祖先分组。
function reconcileGroupSelection(node: GraphNode) {
  if (node.selected && node.type === "canvasGroup") selectGroupMembers(node, true);
  if (node.selected && !flow.multiSelectionActive.value) return;
  for (const ancestor of getNodeAncestors(node, flow.nodeLookup.value)) {
    if (!ancestor.selected) continue;
    if (node.selected && !flow.nodes.value.some(child => child.parentNode === ancestor.id && !child.selected)) continue;
    ancestor.selected = false;
  }
}
// 选区最终只剩单个无外框节点时，补发 nodeClick 让 nodeSkeleton 恢复该节点的悬浮操作栏。
function restoreSingleNodeToolbar(event: MouseEvent | TouchEvent, excludedNodeId?: string) {
  if (flow.nodesSelectionActive.value) return;
  const selected = flow.getSelectedNodes.value;
  if (selected.length !== 1 || selected[0]!.id === excludedNodeId) return;
  flow.emits.nodeClick({ event, node: selected[0]! });
}
function nodeUnderPointer(event: MouseEvent) {
  const element = document.elementsFromPoint(event.clientX, event.clientY).find(item => item.classList.contains("vue-flow__node"));
  return element instanceof HTMLElement && element.dataset.id ? flow.findNode(element.dataset.id) : undefined;
}

// 选区覆盖层零位移 click 与轻移补偿共用同一单选路径。
function selectFromSelectionOverlay(event: MouseEvent, node: GraphNode | undefined) {
  flow.nodesSelectionActive.value = false;
  if (node && node.selectable !== false) {
    flow.addSelectedNodes([node]);
    flow.emits.nodeClick({ event, node });
  } else flow.removeSelectedElements();
}
function applyPendingNodeClick() {
  const pending = pendingNodeClick;
  if (!pending) return;
  clearPendingNodeClick();
  if (!props.active || props.settingsVisible || handMode.value || flow.userSelectionActive.value) return;
  if (pending.kind === "selection") {
    if (!flow.nodesSelectionActive.value || flow.multiSelectionActive.value || !pending.overlay.isConnected) return;
    rememberPointer(pending.event);
    selectFromSelectionOverlay(pending.event, pending.nodeId ? flow.findNode(pending.nodeId) : undefined);
    return;
  }
  const node = flow.findNode(pending.nodeId);
  if (!node || node.selectable === false) return;
  rememberPointer(pending.event);
  if (pending.select && selectedInGroup(node)) return;
  expandSelectedGroup(node);
  if (node.selected !== pending.select) node.selected = pending.select;
  reconcileGroupSelection(node);
  flow.nodesSelectionActive.value = flow.getSelectedNodes.value.length > 1;
  restoreSingleNodeToolbar(pending.event);
}
function canDragNodeTarget(target: Element, nodeElement: HTMLElement, node: GraphNode) {
  if (!(node.draggable ?? flow.nodesDraggable.value)) return false;
  const noDrag = target.closest(".nodrag");
  if (noDrag && nodeElement.contains(noDrag)) return false;
  if (node.dragHandle) {
    const handle = target.closest(node.dragHandle);
    if (!handle || !nodeElement.contains(handle)) return false;
  }
  return true;
}
function handleNodePointerMove(event: PointerEvent) {
  if (!nodePress || event.pointerId !== nodePress.pointerId) return;
  if (event.pointerType === "mouse" && !(event.buttons & 1)) {
    clearNodePress();
    return;
  }
  if (event.clientX !== nodePress.startX || event.clientY !== nodePress.startY) nodePress.moved = true;
  if (!nodePress.dragged && Math.hypot(event.clientX - nodePress.startX, event.clientY - nodePress.startY) > dragThreshold) {
    // 覆盖层从已选节点收集拖动对象。先按鼠标再按修饰键时，先把选区切到按下的节点。
    if (!nodePress.wasSelected && nodePress.nodeId) {
      if (!nodePress.overlay) flow.multiSelectionActive.value = false;
      else if (flow.multiSelectionActive.value) {
        const node = flow.findNode(nodePress.nodeId);
        flow.multiSelectionActive.value = false;
        if (!node || node.selectable === false || node.draggable === false) {
          // 临时素材不能成为覆盖层的拖动目标，避免转而拖动旧选区。
          flow.removeSelectedElements();
          flow.nodesSelectionActive.value = false;
        } else {
          flow.addSelectedNodes([node]);
          nodePress.temporarySelection = node;
        }
      }
    }
    nodePress.dragged = true;
  }
}
function clearNodePress(event?: Event) {
  if (!nodePress) return;
  if (event instanceof PointerEvent && event.pointerId !== nodePress.pointerId) return;
  const press = nodePress;
  nodePress = undefined;
  // 覆盖层只在拖动期间借用单选，结束后与直接拖动未选节点一致。
  if (press.temporarySelection?.selected) {
    press.temporarySelection.selected = false;
    flow.nodesSelectionActive.value = flow.getSelectedNodes.value.length > 1;
  }
  window.removeEventListener("pointermove", handleNodePointerMove, true);
  window.removeEventListener("pointerup", clearNodePress, true);
  window.removeEventListener("pointercancel", clearNodePress, true);
  window.removeEventListener("blur", clearNodePress);
  if (event instanceof PointerEvent && event.type === "pointerup") {
    const mode = updateCanvasSelection(event);
    if (press.dragged) return;
    // 触屏先等 350 毫秒让浏览器派发兼容点击。若宿主能报告点击已取消，可直接补选。
    const delay = event.pointerType === "touch" ? 350 : 0;
    if (flow.multiSelectionActive.value) {
      // 先按选框再按修饰键，覆盖层会变为穿透，原生 click 可能只命中画布。
      if (!press.nodeId || (!press.overlay && !press.moved && event.pointerType === "mouse")) return;
      const node = flow.findNode(press.nodeId);
      if (!node || node.selectable === false) return;
      clearPendingNodeClick();
      pendingNodeClick = {
        kind: "node",
        nodeId: node.id,
        select: mode === "append" || !press.wasSelected,
        event,
        timer: window.setTimeout(applyPendingNodeClick, delay),
      };
    } else if (flow.nodesSelectionActive.value) {
      const overlay = document.elementFromPoint(event.clientX, event.clientY)?.closest(".vue-flow__nodesselection-rect");
      if (!overlay || (press.overlay && (!press.moved || overlay !== press.overlay))) return;
      if (!press.overlay && nodeUnderPointer(event)?.id !== press.nodeId) return;
      clearPendingNodeClick();
      pendingNodeClick = { kind: "selection", nodeId: press.nodeId, overlay, event, timer: window.setTimeout(applyPendingNodeClick, delay) };
    }
  } else {
    clearPendingNodeClick();
    syncSelectionTool();
  }
}
onScopeDispose(() => {
  clearNodePress();
  clearPendingNodeClick();
});
function selectedInGroup(node: GraphNode) {
  return !!node.selected || (!!node.parentNode && getNodeAncestors(node, flow.nodeLookup.value).some(parent => parent.selected));
}
function startCanvasSelection(event: PointerEvent) {
  controlPressed = event.ctrlKey;
  canvasWheel.finish();
  if (!event.isPrimary) {
    clearNodePress();
    return;
  }
  if (event.button !== 0 || !(event.target instanceof Element)) return;
  applyPendingNodeClick();
  handledPointers.delete(event.pointerId);
  lastFallback = undefined;
  clearNodePress();
  preservePaneClick = false;
  if (event.target.closest(nodeControlSelector)) return;
  const overlay = event.target.closest(".vue-flow__nodesselection-rect");
  const mode = updateCanvasSelection(event);
  const pressedNode = event.target.closest<HTMLElement>(".vue-flow__node");
  const node = overlay ? nodeUnderPointer(event) : pressedNode?.dataset.id ? flow.findNode(pressedNode.dataset.id) : undefined;
  if (props.active && !props.settingsVisible && !handMode.value && (overlay || (pressedNode && node
    && canDragNodeTarget(event.target, pressedNode, node)))) {
    nodePress = {
      pointerId: event.pointerId,
      nodeId: node?.id,
      wasSelected: !!node && selectedInGroup(node),
      overlay: overlay ?? undefined,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      dragged: false,
    };
    bindNodePressListeners();
  }
  boxSelection = undefined;
  if (mode && event.target.classList.contains("vue-flow__pane") && (selectMode.value || !touchInput.value && selectionKeyPressed.value)) {
    const selection = flow.getSelectedNodes.value;
    const { ids: expanded } = selectableMembers(flow, selection, mediaResults.isPersistent);
    const ids = new Set(selection.map(node => node.id).filter(id => expanded.has(id)));
    boxSelection = { ids, expanded, toggle: mode === "toggle", hadFrame: flow.nodesSelectionActive.value };
  }
  preservePaneClick = !!boxSelection;
}

// 预览与松手时共用同一个初始选区。按下空白处时只查询是否应保留选区。
function mergeBoxSelection(hits?: Set<string>) {
  if (!hits) return !!boxSelection;
  // 先独立判断本次选框，旧选区中的成员不能让只擦过留白的组成为命中项。
  const nodes = groupedNodes.value;
  const lookup = flow.nodeLookup.value;
  pruneIncompleteGroups(hits, nodes, lookup);
  if (boxSelection) {
    // 原先只点了组标题时，空框和无关节点不能把组员变为单独选中。
    const { ids, expanded, toggle } = boxSelection;
    for (const id of expanded) {
      if (toggle && hits.delete(id)) continue;
      hits.add(id);
    }
    pruneIncompleteGroups(hits, nodes, lookup);
    if (expanded.size !== ids.size) {
      for (const id of expanded) {
        if (ids.has(id)) continue;
        const node = lookup.get(id);
        if (node && getNodeAncestors(node, lookup).some(parent => ids.has(parent.id) && hits.has(parent.id))) hits.delete(id);
      }
    }
  }
  return !!boxSelection;
}
provide("mergeBoxSelection", mergeBoxSelection);

flow.onSelectionEnd(event => {
  if (!boxSelection) return;
  const selected = flow.getSelectedNodes.value;
  const sameSingle = selected.length === 1 && boxSelection.ids.size === 1 && boxSelection.ids.has(selected[0]!.id);
  flow.nodesSelectionActive.value = selected.length > 1 || (sameSingle && boxSelection.hadFrame);
  boxSelection = undefined;
  if (event instanceof MouseEvent) restoreSingleNodeToolbar(event);
});

flow.onNodeClick(({ event, node }) => {
  clearPendingNodeClick();
  if (node.selectable === false) return;
  if (!(event instanceof MouseEvent)) {
    reconcileGroupSelection(node);
    flow.nodesSelectionActive.value = flow.getSelectedNodes.value.length > 1;
    if (!node.selected) restoreSingleNodeToolbar(event, node.id);
    return;
  }
  // 控件点击完成后立即恢复修饰键和框选工具，下一次点按可能没有 pointermove。
  const mode = updateCanvasSelection(event);
  const controlClick = event.target instanceof Element && !!event.target.closest(nodeControlSelector);
  if (!controlClick) {
    if (mode === "append" && !node.selected) flow.addSelectedNodes([node]);
    if (!clickDragged && !flow.multiSelectionActive.value && flow.getSelectedNodes.value.length > 1) flow.addSelectedNodes([node]);
    reconcileGroupSelection(node);
  }
  // 编辑区点击也会经过 Vue Flow 的节点处理，需恢复多选外框和工具栏。
  flow.nodesSelectionActive.value = flow.getSelectedNodes.value.length > 1;
  if (!controlClick && !node.selected) restoreSingleNodeToolbar(event, node.id);
});

function handleCanvasClick(event: MouseEvent) {
  if (consumeDelayedClick(event)) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  if (pendingNodeClick && event.target instanceof Element && event.target.matches(".vue-flow__pane, .vue-flow__nodesselection-rect")) {
    applyPendingNodeClick();
    event.stopPropagation();
    return;
  }
  clearPendingNodeClick();
  if (!(event.target instanceof Element)) return;
  // 让编辑器收到原始点击，同时避免 Vue Flow 把文字选择解释为节点反选。
  if (event.target.closest(nodeControlSelector)) {
    if (event.target.closest(".vue-flow__node.selected")) flow.multiSelectionActive.value = false;
    return;
  }
  const mode = updateCanvasSelection(event);
  if (flow.multiSelectionActive.value) {
    const id = event.target.closest<HTMLElement>(".vue-flow__node")?.dataset.id;
    const node = id && flow.findNode(id);
    // Shift 追加已由组选中的成员是空操作，展开会让后续解组连同内组一起执行。
    if (node && mode === "append" && selectedInGroup(node)) {
      event.stopPropagation();
      return;
    }
    if (node) expandSelectedGroup(node);
  }
  if ((mode || preservePaneClick) && event.target.classList.contains("vue-flow__pane")) {
    preservePaneClick = false;
    nodeMenuRef.value?.closeMenu();
    edgeDisconnect.value = undefined;
    event.stopPropagation();
    return;
  }
  // 选区覆盖层负责整组拖动，仅在单击时命中下方的节点。
  if (clickDragged || flow.multiSelectionActive.value || !event.target.classList.contains("vue-flow__nodesselection-rect")) return;
  selectFromSelectionOverlay(event, nodeUnderPointer(event));
}

async function deleteSelectedNodes() {
  const menu = nodeMenuRef.value;
  if (selectionInProgress(flow) || !menu || menu.deleting || !canDeleteSelection.value || selectionToolbarRef.value?.busy) return;
  const nodes = [...flow.getSelectedNodes.value];
  try {
    await canvasHistory.batch(() => menu.deleteSelection(nodes));
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "节点删除失败");
  }
}

function updateCanvasKeys(event: KeyboardEvent) {
  if (document.querySelector("dialog[open]")) return resetCanvasKeys();
  if (event.type === "keydown") {
    pressedCodes.add(event.code);
  } else pressedCodes.delete(event.code);
  if (!props.active || props.settingsVisible) return resetCanvasKeys();
  const target = event.target;
  const shortcuts = generalSettings.value.canvasShortcuts;
  const inCanvas =
    target instanceof Element &&
    !target.closest("[role='dialog'], #agentPanel") &&
    (target === document.body || target === document.documentElement || canvasElement.value?.contains(target));
  // None 只配置默认鼠标手势，不能触发会禁用节点交互的临时抓手或节点内部缩放。
  zoomKeyPressed.value = !event.isComposing && shortcutPressed(event, wheelZoomShortcut.value, pressedCodes);
  const editing = !(target instanceof Element) || !!target.closest(editingSelector);
  if (event.type === "keydown" && event.key === "Escape" && !event.isComposing && !event.defaultPrevented) {
    if (nodeMenuRef.value?.handleEscape()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (edgeDisconnect.value) {
      edgeDisconnect.value = undefined;
      return;
    }
    if (document.querySelector('.el-popper[aria-hidden="false"] [role="menu"], .el-popper[aria-hidden="false"] .groupColors')) return;
  }
  const canvasKeys = !!inCanvas && !editing && !event.isComposing;
  panKeyPressed.value = canvasKeys
    && shortcutPressed(event, getShortcutBindings(shortcuts.pan).filter(binding => binding !== "None").join(" / "), pressedCodes);
  if (!canvasKeys) {
    // 编辑时只更新选框穿透和多选状态，文字编辑快捷键仍交给输入框。
    if (inCanvas && editing && !event.isComposing) updateCanvasSelection(event);
    else syncSelectionTool();
    selectionKeyPressed.value = defaultDragSelection.value;
    return;
  }
  updateCanvasSelection(event);
  if (!selectionKeyPressed.value && !flow.userSelectionActive.value && !boxSelection) flow.userSelectionRect.value = null;
  if (event.type === "keyup" || event.defaultPrevented) return;
  // 长按平移键时，重复按键不再匹配其他快捷键或分发给各节点的编辑器。
  if (event.repeat && panKeyPressed.value && shortcutMatches(event, shortcuts.pan)) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  const action = ([
    "group", "mergeGroup", "ungroup", "addNode", "moveTool", "handTool", "arrange", "search",
    "selectAll", "clearSelection", "delete", "copy", "paste", "undo", "redo", "zoomIn", "zoomOut", "fitView",
  ] as const).find((action) =>
    shortcutMatches(event, shortcuts[action])
  );
  if (!action) {
    const nativeClipboardKey = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey
      && (event.code === "KeyV" || event.code === "KeyC" && flow.getSelectedNodes.value.length && !window.getSelection()?.toString());
    if (panKeyPressed.value || nativeClipboardKey) event.preventDefault();
    return;
  }
  if (!canvasId.value || !project.value?.directory) return;
  if (action === "copy" && (!flow.getSelectedNodes.value.length || window.getSelection()?.toString())) return;
  // 桌面快捷键直接复用原生剪贴板桥接；浏览器 Ctrl/Cmd+V 保留原生事件，避免额外读取权限。
  if (nodePress?.dragged || selectionInProgress(flow)) { event.preventDefault(); return; }
  if (!actualPlatform.isDesktop && action === "paste" && event.code === "KeyV" && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) return;
  event.preventDefault();
  if (event.repeat) return;
  if (action === "selectAll" || action === "clearSelection") {
    if (flow.connectionStartHandle.value || flow.userSelectionRect.value) return;
    if (pendingNodeClick) {
      rememberPointer(pendingNodeClick.event);
      clearPendingNodeClick();
    }
    flow.removeSelectedElements();
    if (action === "selectAll") {
      const { ids } = selectableMembers(flow, persistentNodes.value, mediaResults.isPersistent);
      flow.addSelectedNodes(persistentNodes.value.filter(node => ids.has(node.id)));
    }
    flow.nodesSelectionActive.value = flow.getSelectedNodes.value.length > 1;
    if (action === "selectAll") restoreSingleNodeToolbar(new MouseEvent("click", event));
  } else if (action === "delete") void deleteSelectedNodes();
  else if (action === "copy") void copySelectedNodes();
  else if (action === "paste") void pasteNodeAtCenter();
  else if (action === "undo" || action === "redo") void changeHistory(action);
  else if (action === "group" || action === "mergeGroup" || action === "ungroup") {
    void selectionToolbarRef.value?.operate(action);
  } else if (action === "addNode") addNodeAtPointer();
  else if (action === "moveTool" || action === "handTool") selectedTool.value = action === "handTool" ? "hand" : "move";
  else if (action === "arrange") void canvasControlsRef.value?.arrangeNodes();
  else if (action === "search") nodeSearchRef.value?.open();
  else if (action === "fitView") void fitView();
  else void flow[action]();
}

function resetCanvasKeys() {
  handledPointers.clear();
  lastFallback = undefined;
  clearNodePress();
  clearPendingNodeClick();
  // 正在拖框时，Vue Flow 还会在松手或失焦时提交；初始选区由 selectionEnd 释放。
  if (!flow.userSelectionActive.value) boxSelection = undefined;
  preservePaneClick = false;
  pressedCodes.clear();
  controlPressed = false;
  gestureScale = undefined;
  zoomKeyPressed.value = false;
  panKeyPressed.value = false;
  selectionKeyPressed.value = defaultDragSelection.value;
  syncSelectionTool();
  if (!flow.userSelectionActive.value) flow.userSelectionRect.value = null;
}

watch([() => props.active, () => props.settingsVisible, () => generalSettings.value.canvasShortcuts], resetCanvasKeys, { deep: true, flush: "sync", immediate: true });

function refreshInstalled(event: WindowEventMap["toonflow:plugin-installed"]) {
  const { type, name, status } = event.detail;
  if (type !== "node" || handledPluginEvents.has(event)) return;
  if (!name && (status === "enabled" || status === "disabled")) creationEnabled = status === "enabled";
  void loadRemoteNodes(name);
}

async function saveBeforeReload(nodeType: string) {
  const signal = canvasController.signal;
  // ACT: 复用画布修订号收敛等待期间的编辑；持续修改画布时延后刷新，不额外维护节点修订状态。
  let revision: number;
  do {
    const saved = Promise.all(flow.getNodes.value.filter(node => node.type === nodeType).map(node => useNodeEvent(node.id, flow).emit("save", "reload")));
    // ACT: 保存事件同步写回节点数据的改动（如运行中的时钟）先计入基准，不算等待期间的编辑，
    // 否则这类节点永远无法刷新；异步写回数据的节点仍会延后刷新。
    await nextTick();
    revision = saveRevision;
    await saved;
    await nextTick();
    signal.throwIfAborted();
  } while (revision !== saveRevision);
}

async function retireMissingNodes(enabled: Set<string>, requestId: number) {
  const types = new Set([...Object.keys(nodePlugins.value), ...Object.keys(loadedTypes), ...nodeLoads.keys()]);
  for (const type of types) {
    if (!type.startsWith("remote-") || enabled.has(type.slice(7))) continue;
    const name = type.slice(7);
    if (nodeTypes.value[type]) {
      try { await saveBeforeReload(type); }
      catch {
        if (!canvasController.signal.aborted && requestId === loadRequest) {
          ElMessage.warning({ message: t`节点 ${name} 已停用，因编辑内容尚未保存，暂时保留当前实例。请保存后重试。`, grouping: true });
        }
        continue;
      }
    }
    if (canvasController.signal.aborted || requestId !== loadRequest) return;
    unloadNodeComponent(name);
    nodeRevisions.delete(name);
    nodeLoads.delete(type);
    delete loadedTypes[type];
    const next = { ...nodePlugins.value };
    delete next[type];
    nodePlugins.value = next;
    nodeErrors.value[type] = "当前站点未启用这个节点";
  }
}

const refreshNodeConfig = () => { void loadRemoteNodes(); };

onMounted(() => {
  // 在捕获阶段同步修饰键，避免节点编辑器截断 keydown/keyup 后缩放状态丢失或卡住。
  window.addEventListener("keydown", updateCanvasKeys, true);
  window.addEventListener("keyup", updateCanvasKeys, true);
  window.addEventListener("blur", resetCanvasKeys);
  window.addEventListener("beforeunload", beforeUnload);
  window.addEventListener("toonflow:plugin-installed", refreshInstalled);
  window.addEventListener("toonflow:node-config-updated", refreshNodeConfig);
  document.addEventListener("paste", pasteNode);
  document.addEventListener("copy", copyNode);
  document.addEventListener("beforecopy", beforeClipboard);
  document.addEventListener("beforepaste", beforeClipboard);
  void loadRemoteNodes();
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", updateCanvasKeys, true);
  window.removeEventListener("keyup", updateCanvasKeys, true);
  window.removeEventListener("blur", resetCanvasKeys);
  window.removeEventListener("beforeunload", beforeUnload);
  window.removeEventListener("toonflow:plugin-installed", refreshInstalled);
  window.removeEventListener("toonflow:node-config-updated", refreshNodeConfig);
  document.removeEventListener("paste", pasteNode);
  document.removeEventListener("copy", copyNode);
  document.removeEventListener("beforecopy", beforeClipboard);
  document.removeEventListener("beforepaste", beforeClipboard);
  workspaceController.abort(new Error("工作区已关闭"));
  canvasController.abort(new Error("画布已关闭"));
  mediaResults.cancelAll();
  saveCanvas.flush();
  loadRequest++;
  resolveFirstTypes();
  nodeLoads.clear();
});

provide("nodeConfig", (nodeType: string) => nodeConfigs.value[nodeType] ?? {});
// 生成节点上次手动选择的模型及参数按媒体类型写入用户设置，新建节点优先使用；旧值只有模型键。
function readModelMemory(): Record<string, unknown> {
  try {
    const value = JSON.parse(settingsStorage.getItem("toonflow.nodeModels") ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
provide("nodeModelMemory", {
  get: (type: string) => readModelMemory()[type],
  set: (type: string, value: Record<string, unknown>) => {
    const memory = readModelMemory();
    if (JSON.stringify(memory[type]) !== JSON.stringify(value)) settingsStorage.setItem("toonflow.nodeModels", JSON.stringify({ ...memory, [type]: value }));
  },
});
provide("workspaceFiles", () => {
  const directory = project.value?.directory;
  if (!directory) throw new Error("请先选择工作目录");
  return useWorkspaceFiles(directory);
});
provide("workspaceDirectory", () => {
  const directory = project.value?.directory;
  if (!directory) throw new Error("请先选择工作目录");
  return directory;
});
provide("reloadRemoteNode", (type: string) => {
  const name = type.replace(/^remote-/, "");
  if (!type.startsWith("remote-") || !/^[a-z][a-zA-Z0-9]*$/.test(name)) throw new Error("节点类型无效");
  return loadRemoteNodes(name, true);
});

// 打开画布时各插件脚本陆续到达，每个脚本都会注入自己的样式表，其中的全局规则（如 :root 变量）会让整页重新计算样式并重排。
// 这一批脚本都处理完再一起登记节点类型：样式表在节点挂载前注入完，全部节点只挂载一轮。单独刷新某个节点类型时立即登记。
let holdingTypes = false;
const loadedTypes: Record<string, LoadedNodePlugin> = {};
function commitNodeTypes() {
  if (holdingTypes || !Object.keys(loadedTypes).length) return;
  nodePlugins.value = { ...nodePlugins.value, ...loadedTypes };
  for (const type of Object.keys(loadedTypes)) delete loadedTypes[type];
}
// 画布内容也等第一批节点类型登记完再放入（canvasMenu 的 beforeApply）：节点直接按真正的组件挂载一次。
// 否则每个节点先挂一遍占位、脚本到了再整批换掉，几百个节点的占位挂载还会挡住插件脚本的处理。
const { promise: firstTypesSettled, resolve: resolveFirstTypes } = Promise.withResolvers<void>();
function releaseNodeTypes() {
  holdingTypes = false;
  commitNodeTypes();
  resolveFirstTypes();
}

async function loadNode(name: string, url: string, force: boolean, revision: string, requestId: number, slots: NodeSlotMetadata): Promise<void> {
  const nodeType = `remote-${name}`;
  const pending = nodeLoads.get(nodeType);
  if (pending) {
    if (!force) return pending;
    await pending.catch(() => {});
  }
  if (!force && nodePlugins.value[nodeType] && !nodeErrors.value[nodeType]) return;
  if (force) {
    if (requestId !== loadRequest) return;
    await saveBeforeReload(nodeType);
    const loading = nodeLoads.get(nodeType);
    if (loading) return loading;
  }
  if (requestId !== loadRequest) return;
  delete nodeErrors.value[nodeType];
  // 1.5 秒后首张画布可先就绪并切换画布信号。类型属于面板，停用、换版或卸载才使对应加载失效。
  const nodeLoad: Promise<void> = loadNodeComponent(name, url, force, revision)
    .then((remoteNode) => {
      if (nodeLoads.get(nodeType) !== nodeLoad) return;
      nodeRevisions.set(name, revision);
      // 同类型节点共享组件，运行错误由每个节点自己的边界显示。
      const plugin: LoadedNodePlugin = {
        ...slots, name, component: markRaw(remoteNode),
        actions: bindSlotActions(name, remoteNode, slots, () => enabledPlugins.value.get(nodeType) === plugin),
      };
      loadedTypes[nodeType] = plugin;
      commitNodeTypes();
    })
    .catch((error) => {
      if (nodeLoads.get(nodeType) !== nodeLoad) return;
      nodeErrors.value[nodeType] = error instanceof Error ? error.message : String(error);
      throw error;
    })
    .finally(() => { if (nodeLoads.get(nodeType) === nodeLoad) nodeLoads.delete(nodeType); });
  nodeLoads.set(nodeType, nodeLoad);
  return nodeLoad;
}

async function loadRemoteNodes(reloadName?: string, requireReload = false) {
  if (reloadName) nodeReloads.add(reloadName);
  const requestId = ++loadRequest;
  const signal = canvasController.signal;
  nodeListLoading.value = true;
  holdingTypes = true;
  // ACT: 最多等 1.5 秒（含读取节点列表）。个别插件脚本很慢时不让画布和其余节点一直等着：超时后先放入画布、登记已到的类型，
  // 没到的节点显示占位，之后到一个登记一个。
  const releaseTimer = window.setTimeout(releaseNodeTypes, 1500);
  try {
    if (!creationEnabled) {
      nodeOptions.value = [];
      nodeConfigs.value = {};
      nodeReloads.clear();
      await retireMissingNodes(new Set(), requestId);
      if (requireReload) throw new Error("当前站点未启用画布");
      return;
    }
    const { data } = await axios.get<{ code: number; data: { name: string; displayName: string; url: string; revision?: string; enabled?: boolean; config?: Record<string, unknown> }[] }>(
      "/api/nodes/get",
      { headers: { "Cache-Control": "no-cache", "x-toonflow-workspace": "1" } }
    );
    if (requestId !== loadRequest) {
      if (requireReload) throw new Error("画布正在加载或编辑，请稍后重试");
      return;
    }
    if (data.code !== 200 || !Array.isArray(data.data)) throw new Error("节点列表格式错误");
    const nodes = data.data.filter(node => {
      if (!node || typeof node.name !== "string" || !/^[a-z][a-zA-Z0-9]*$/.test(node.name) || node.url !== `/api/nodes/files?name=${node.name}`) {
        console.error("节点地址无效", node);
        return false;
      }
      return true;
    });
    nodeConfigs.value = Object.fromEntries(nodes.map(node => [`remote-${node.name}`, node.config ?? {}]));
    const enabledNodes = nodes.filter(node => node.enabled !== false);
    // 节点各自加载完成后即可出现在菜单中，不等待其他节点的脚本。
    nodeOptions.value = enabledNodes.map(node => ({ type: `remote-${node.name}`, label: node.displayName }))
      .sort((left, right) => left.type.localeCompare(right.type));
    await retireMissingNodes(new Set(enabledNodes.map(node => node.name)), requestId);
    if (requestId !== loadRequest) {
      if (requireReload) throw new Error("画布正在加载或编辑，请稍后重试");
      return;
    }
    if (requireReload && !enabledNodes.some(node => node.name === reloadName)) throw new Error("节点类型未启用或尚未加载，请先查询 getCanvas");
    // ACT: 安装事件合并到最新列表请求，避免连续更新不同节点时丢失较早的刷新名称。
    const reloadNames = new Set(nodeReloads);
    nodeReloads.clear();
    await Promise.all(
      enabledNodes.map(async (node) => {
        const nodeType = `remote-${node.name}`;
        try {
          const revision = node.revision ?? "";
          const changed = nodeRevisions.has(node.name) && nodeRevisions.get(node.name) !== revision;
          if (changed || nodeLoads.has(nodeType)) reloadNames.add(node.name);
          await loadNode(node.name, node.url, reloadNames.has(node.name), revision, requestId, nodeSlotMetadataSchema.parse(node));
        } catch (error) {
          if (requireReload && node.name === reloadName) throw error;
          console.error("加载远端节点失败", node, error);
          // 保存拒绝时旧组件仍可用，不从节点菜单中移除；脚本加载错误仍排除。
          if (nodeTypes.value[nodeType] && !nodeErrors.value[nodeType]) {
            if (reloadNames.has(node.name) && !signal.aborted) ElMessage.warning({
              message: `${node.displayName}已安装，但当前节点无法刷新。请等待任务结束后，点击节点右上角的刷新按钮。`,
              grouping: true,
            });
          }
        }
      })
    ).finally(releaseNodeTypes);
    if (requireReload && !enabledPlugins.value.has(`remote-${reloadName}`)) throw new Error("节点插件未加载，请确认插件已安装并启用");
  } catch (error) {
    if (requireReload) throw error;
    if (requestId === loadRequest) console.error("获取远端节点列表失败", error);
  } finally {
    clearTimeout(releaseTimer);
    // 列表读取失败等提前结束的情况在这里放行；被新一次请求取代时由新请求放行。
    if (requestId === loadRequest) {
      releaseNodeTypes();
      nodeListLoading.value = false;
    }
  }
}

function isEdgeActive({ id, sourceNode, targetNode }: Pick<GraphEdge, "id" | "sourceNode" | "targetNode">) {
  return previewEdgeIds.has(id) || sourceNode.selected || sourceNode.dragging || targetNode.selected || targetNode.dragging;
}

// 普通连线直接绘制曲线和命中区，避免每条边再挂两层组件、把节点对象写入 SVG 属性。
const flowEdgeTypes = markRaw({ simplebezier: renderCanvasEdge });
function renderCanvasEdge(edge: EdgeProps) {
  if (!referenceEdgeIds.has(edge.id) && isEdgeActive(edge) && visibleGlowEdges.has(edge.id)) return h(glowEdge, { ...edge, compact: compactGlow.value });
  if (edge.label) return h(SimpleBezierEdge, edge);
  const [d] = getSimpleBezierPath(edge);
  const { id, style, markerStart, markerEnd, interactionWidth = 20 } = edge;
  const line = h("path", {
    id, d, style, class: "vue-flow__edge-path",
    "marker-start": markerStart,
    "marker-end": markerEnd,
  });
  if (!interactionWidth) return line;
  return [line, h("path", {
    d, class: "vue-flow__edge-interaction", fill: "none", "stroke-width": interactionWidth, "stroke-opacity": 0,
  })];
}

const defaultEdgeOptions = markRaw({
  type: "simplebezier",
  animated: false,
  class: (edge: GraphEdge) => {
    if (referenceEdgeIds.has(edge.id)) return "edgeNodeActive edgeReference edgeSolid";
    if (!isEdgeActive(edge)) return "";
    const { canvasEdgeStyle, canvasEdgeColorMode, canvasEdgeAnimationEnabled } = generalSettings.value;
    const line = canvasEdgeStyle === "glow" ? "edgeSolid" : canvasEdgeAnimationEnabled ? "animated" : "edgeDashed";
    return ["edgeNodeActive", canvasEdgeColorMode !== "none" && "edgeActive", line].filter(Boolean).join(" ");
  },
  focusable: false,
  selectable: false,
  updatable: false,
  interactionWidth: 40,
});

const { webglCanvas, showWebgl, webglEdgeLabels } = useWebglEdges(flow, {
  active: () => props.active && !!canvasId.value,
  movingSelection,
  showEdges,
  dim,
  edgeClass: defaultEdgeOptions.class,
  state: edge => referenceEdgeIds.has(edge.id) ? 2 : isEdgeActive(edge) ? 1 : 0,
  canPick: event => !handMode.value && !props.settingsVisible && !flow.connectionStartHandle.value && (event.type !== "click" || !clickDragged),
});
</script>

<style lang="scss" scoped>
:global(.referenceAssetDialog) {
  display: flex;
  flex-direction: column;
  height: 80%;
  max-height: calc(100% - 32px);
  overflow-y: auto;
}

:global(.referenceAssetDialog .el-dialog__body) {
  display: flex;
  flex: 1;
  min-height: 160px;
  overflow: hidden;
}

.pickedStrip {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  padding: 4px 4px 10px;

  button {
    position: relative;
    flex: none;
    border: none;
    padding: 0;
    background: none;
    cursor: pointer;
    .pickedThumbnail { width: 64px; height: 64px; word-break: break-all; }
    .pickedOrder, > svg {
      position: absolute;
      top: 2px;
      color: #fff;
      border-radius: 50%;
      background: rgb(0 0 0 / 65%);
    }
    .pickedOrder { left: 2px; min-width: 18px; line-height: 18px; font-size: 12px; }
    > svg { right: 2px; padding: 1px; }
  }
}

.assetPickFooter {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  .pickedToggle {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 32px;
    margin-inline-end: auto;
    border: none;
    padding: 0;
    background: none;
    color: var(--el-color-primary);
    font: inherit;
    cursor: pointer;
    &:disabled { color: var(--el-text-color-secondary); cursor: default; }
    &[aria-expanded="true"] svg { transform: rotate(180deg); }
  }
  :deep(.el-button + .el-button) { margin-left: 0; }
}

.canvas {
  width: 100%;
  height: 100%;

  // Vue Flow 直接以指针的屏幕坐标计算节点位置。界面缩放只作用于工具栏，画布保留自己的缩放比例。
  zoom: calc(1 / var(--uiZoom, 1));
  :deep(.canvasMenuPanel), :deep(.canvasControlsPanel) { zoom: var(--uiZoom, 1); }

  &.canvasUnselected :deep(.vue-flow__viewport) {
    visibility: hidden;
    pointer-events: none;
  }

  :deep(.vue-flow__viewport.freePan) {
    overflow: auto;
    overscroll-behavior: none;
    overflow-anchor: none;
    scrollbar-width: none;
    scroll-axis-lock: none;

    // 面板固定在视口，实际位移只由 Vue Flow 应用一次。节点不参与滚动范围计算。
    > .vue-flow__pane {
      position: sticky;
      overflow: clip;
    }

    // ACT: 每个方向预留 32768px，手势结束后回到中点，避免限制画布坐标。
    &::after {
      content: "";
      display: block;
      width: calc(100% + 65536px);
      height: 65536px;
      pointer-events: none;
    }
  }

  .canvasOverlay {
    position: absolute;
    inset: 0;
    z-index: 4;
    display: grid;
    place-items: center;
    padding: 24px;
    background: var(--el-bg-color);
    color: var(--el-text-color-secondary);
    font-size: 14px;
    line-height: 1.6;
    text-align: center;
    cursor: default;
  }

  .webglCanvas { pointer-events: none; }

  &.compositingEnabled :deep(.vue-flow__transformationpane) {
    will-change: transform;
  }

  &.edgesHidden :deep(.vue-flow__edges:not(:has(.edgeNodeActive))) {
    display: none;
  }
  &.edgesHidden :deep(.vue-flow__handle:not(.connectedNodeActive)) {
    // Vue Flow 仍会测量隐藏端口，必须保留布局以免零尺寸污染连线坐标。
    visibility: hidden !important;
  }

  :deep(.vue-flow__edge.edgeActive .vue-flow__edge-path) {
    stroke: var(--canvasEdgeColor);
  }

  :deep(.vue-flow__edge.edgeReference .vue-flow__edge-path) {
    stroke: var(--el-color-primary);
    stroke-width: 3px;
  }

  :deep(.vue-flow__node[data-reference-source] .cardContainer > .contentCard) {
    outline: 2px solid var(--el-color-primary);
    outline-offset: 2px;
  }

  :deep(.vue-flow__edge.edgeSolid .vue-flow__edge-path) {
    stroke-dasharray: none;
    animation: none;
  }

  :deep(.vue-flow__edge.edgeDashed .vue-flow__edge-path) {
    stroke-dasharray: 5;
    animation: none;
  }

  // 端口只检查连线两端的选中和拖动状态，卡片高亮不会继续传给下一层。
  :deep(.vue-flow__node[data-edge-preview] .cardContainer > .contentCard),
  &.highlightConnectedNodes :deep(.vue-flow__node:not(.dragging) .cardContainer:has(> .handleLayer > .connectedNodeActive) > .contentCard:not(.selected)) {
    border-color: var(--canvasEdgeColor);
  }

  :deep(.vue-flow__node[data-dim-unrelated]:not(.selected:not([data-selection-preview="remove"]), [data-selection-preview="add"], .dragging, [data-edge-preview], [data-reference-source], :has(.connectedNodeActive))),
  :deep(.vue-flow__edge[data-dim-unrelated]:not(.edgeNodeActive)) {
    opacity: var(--canvasDimUnrelatedOpacity);
  }

  // 让抓手直接命中画布，避免按下和松开平移键时重算全部节点子元素的 pointer-events。
  &.handMode :deep(.vue-flow__pane)::after,
  &[data-moving-selection] :deep(.vue-flow__pane.dragging)::after {
    content: "";
    position: absolute;
    inset: 0;
    z-index: 10;
    pointer-events: auto;
  }

  &.selectionLinkVisible :deep(.vue-flow__node:not(.selected) .nodeHandle.target .handleIcon) {
    opacity: 1;
  }

  // 卡片默认的阴影过渡会使旧选区在取消后短暂残留。
  :deep(.vue-flow__node .nodeSkeleton:not(.documentNode) > .cardContainer > .contentCard) {
    transition-property: border-color;
  }

  :deep(.vue-flow__node[data-selection-preview="remove"] .nodeSkeleton:not(.documentNode) > .cardContainer > .contentCard.selected) {
    border-color: var(--el-border-color-light);
  }

  // 框选中和松手后共用卡片的圆角、双层描边和标题色。拖线预览只设置卡片自身的 selected。
  :deep(.vue-flow__node:is(.selected:not([data-selection-preview="remove"]), [data-selection-preview="add"]) .nodeSkeleton:not(.documentNode) > .cardContainer > .contentCard) {
    border-color: var(--el-bg-color);
    --selectionShadow: 0 0 0 0.5px var(--el-bg-color),
      0 0 0 calc(0.5px + var(--selectionWidth)) var(--canvasCardSelected, var(--el-color-primary));
    box-shadow: var(--selectionShadow);
  }

  :deep(.vue-flow__node:not([data-reference-source]) .nodeSkeleton:not(.documentNode) > .cardContainer > .contentCard.selected) {
    outline: none;
  }

  :deep(.vue-flow__node:is(.selected:not([data-selection-preview="remove"]), [data-selection-preview="add"]) .nodeSkeleton > .titleBar > .titleIcon),
  :deep(.vue-flow__node:is(.selected:not([data-selection-preview="remove"]), [data-selection-preview="add"]) .nodeSkeleton > .titleBar > .labelText) {
    color: color-mix(in srgb, var(--canvasCardSelected, var(--el-color-primary)) 65%, var(--el-text-color-primary));
    font-weight: 500;
  }

  :deep(.vue-flow__node:not(.selected, [data-selection-preview]) .nodeSkeleton:not(.documentNode) > .cardContainer > .contentCard.selected) {
    border: 1px dashed var(--canvasCardSelected, var(--el-color-primary));
  }

  :deep(.vue-flow__selection) {
    pointer-events: none;
    will-change: transform;
    contain: layout paint;
    border: 1px dashed var(--el-color-primary);
    background: color-mix(in srgb, var(--el-color-primary) 8%, transparent);
  }

  :deep(.vue-flow__nodesselection-rect) {
    --selectionTopHitPadding: 8px;
    box-sizing: content-box;
    border: none;
    background: transparent;
    padding: var(--selectionTopHitPadding) var(--selectionPadding) var(--selectionPadding);
    margin: calc(-1 * var(--selectionTopHitPadding)) calc(-1 * var(--selectionPadding)) calc(-1 * var(--selectionPadding));
    border-radius: 4px;
  }

  // 仅让不拦截指针的装饰层向上包住分组标题，保留标题原有悬停与双击热区。
  // 将虚线画在选区外侧，缩小时仍给节点轮廓留出间隙。每段约 6px，间隔约 4px。
  :deep(.vue-flow__nodesselection-rect)::before {
    content: "";
    position: absolute;
    inset: calc(-1 * (var(--selectionTopPadding) - var(--selectionTopHitPadding) + var(--selectionWidth)))
      calc(-1 * var(--selectionWidth))
      calc(-1 * var(--selectionWidth));
    pointer-events: none;
    border-radius: calc(4px + var(--selectionWidth));
    --dashColor: color-mix(in srgb, var(--el-color-primary) 80%, transparent);
    --dashPeriod: calc(var(--selectionWidth) * 20 / 3);
    --horizontalDash: linear-gradient(to right, var(--dashColor) 30%, transparent 30% 70%, var(--dashColor) 70%);
    --verticalDash: linear-gradient(to bottom, var(--dashColor) 30%, transparent 30% 70%, var(--dashColor) 70%);
    background:
      var(--horizontalDash) top / var(--dashPeriod) var(--selectionWidth) round no-repeat,
      var(--horizontalDash) bottom / var(--dashPeriod) var(--selectionWidth) round no-repeat,
      var(--verticalDash) left / var(--selectionWidth) var(--dashPeriod) no-repeat round,
      var(--verticalDash) right / var(--selectionWidth) var(--dashPeriod) no-repeat round,
      color-mix(in srgb, var(--el-color-primary) 3%, transparent) padding-box;
  }

  &.multiSelectionMode :deep(.vue-flow__nodesselection-rect) {
    pointer-events: none;
  }
}
.edgeDisconnect {
  --el-button-bg-color: var(--el-bg-color-overlay);
  --el-button-hover-bg-color: var(--el-bg-color-overlay);
  --el-button-hover-border-color: var(--el-border-color-darker);
  --el-button-hover-text-color: var(--el-text-color-primary);
  --el-button-active-border-color: var(--el-color-danger);
  --el-button-active-text-color: var(--el-color-danger);
  zoom: calc(1 / var(--uiZoom, 1));
  position: fixed;
  z-index: 1000;
  padding: 0;
  box-shadow: var(--el-box-shadow-lighter);
  transform: translate(-50%, -50%);
  transition-property: color, border-color;

  &.edgeDisconnectLeaving {
    pointer-events: none;
    transition: opacity 250ms ease-out;

    @media (prefers-reduced-motion: reduce) {
      transition: none;
    }
  }

  &.edgeDisconnectHidden {
    opacity: 0;
  }

  // 保留 32px 的鼠标点击范围，触屏扩大到 44px。
  &::after {
    content: "";
    position: absolute;
    inset: -5px;
    border-radius: inherit;

    @media (any-pointer: coarse) {
      inset: -11px;
    }
  }
}
</style>

<style lang="scss">
html:root[data-theme-parts~="edge"] .canvas[data-theme-part="canvas"] {
  .vue-flow__edge-path { stroke-width: var(--themeEdgeWidth, 1px); }
}

html:root[data-theme-parts~="node"] .canvas[data-theme-part="canvas"] {
  .vue-flow__node {
    --canvasCardRadius: var(--themeNodeRadius, var(--ui-radius-large));
    --canvasCardSelected: var(--themeNodeSelected);

    .nodeSkeleton:not(.documentNode) {
      > .titleBar { color: var(--themeNodeTitle, inherit); }

      > .cardContainer {
        // 拖柄按实际卡片圆角定位，不改变节点内部控件的圆角。
        > .resizeCorner { --ui-radius-large: var(--canvasCardRadius); }
        > .contentCard {
          --canvasCardBorder: var(--themeNodeBorder);
        }
      }
    }

    .nodeSkeleton:not(.documentNode) > .cardContainer > .contentCard,
    .remoteNodeLoading > .loadingCard,
    > .remoteNodeState {
      --el-card-border-color: var(--themeNodeBorder, var(--el-border-color-light));
      --el-card-border-radius: var(--canvasCardRadius);
      box-shadow: var(--selectionShadow, var(--themeNodeShadow, none));
      -webkit-backdrop-filter: blur(var(--themeNodeBlur));
      backdrop-filter: blur(var(--themeNodeBlur));
    }
  }
}
</style>
