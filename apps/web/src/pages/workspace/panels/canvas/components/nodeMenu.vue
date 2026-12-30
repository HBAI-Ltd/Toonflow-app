<template>
  <div ref="handleLayer" class="handleLayer">
    <selectionHandle
      v-if="!singleGroupSelected"
      ref="selectionHandleRef"
      @start="startSelectionConnection"
      @release="(event, nodes) => openMenu(event, true, [], undefined, nodes)" />
    <selectionHandle
      v-for="group in groups"
      :key="group.id"
      ref="groupHandleRefs"
      :nodes="[group]"
      @start="startSelectionConnection"
      @release="(event, nodes) => openMenu(event, true, [], undefined, nodes)" />
  </div>
  <el-dropdown
    ref="menu"
    trigger="contextmenu"
    virtualTriggering
    :virtualRef="menuAnchor"
    placement="bottom-start"
    :popperOptions="{ strategy: 'fixed', modifiers: [{ name: 'preventOverflow', options: { altAxis: true, padding: 8 } }] }"
    :showArrow="false"
    :persistent="false"
    :showTimeout="0"
    :hideTimeout="0"
    :hideOnClick="false"
    @command="handleCommand"
    @visibleChange="onMenuVisibleChange">
    <template #dropdown>
      <el-dropdown-menu
        ref="menuList"
        class="nodeMenu"
        @focus.self="menuLevel === 'nodes' && nodeMenuItemsRef?.focusFirst()"
        :aria-label="menuLevel === 'selection' ? '选区操作' : menuLevel === 'arrange' ? '整理选中节点' : menuLevel === 'actions' ? '操作菜单' : '添加节点'">
        <template v-if="menuLevel === 'selection'">
          <el-dropdown-item v-if="saveSelection" command="saveSelection" :icon="IconLibraryPlus" :disabled="selectionBusy || deleting || !canSaveSelection">
            添加到素材库
          </el-dropdown-item>
          <el-dropdown-item command="duplicateSelection" :icon="IconCopyPlus" :disabled="selectionBusy || deleting || !selectedNodes.length">
            创建副本
          </el-dropdown-item>
          <el-dropdown-item command="arrange" :icon="IconLayoutDashboard" :disabled="!canArrangeSelection">
            <span>整理选中节点</span>
            <icon-chevron-right class="nextIcon" :size="14" />
          </el-dropdown-item>
          <el-dropdown-item
            command="deleteSelection"
            :icon="IconTrash"
            :disabled="selectionBusy || deleting || !deletableSelection.length">
            {{ deleting ? "删除中…" : `删除选中节点（${deletableSelection.length}）` }}
          </el-dropdown-item>
          <el-dropdown-item divided command="copySelectionAssets" :icon="IconCopy" :disabled="selectionBusy || deleting || !canCopySelectionAssets">
            复制素材到剪贴板
          </el-dropdown-item>
          <el-dropdown-item command="copySelection" :icon="IconCopy" :disabled="selectionBusy || deleting || !selectedNodes.length">
            复制节点到剪贴板
          </el-dropdown-item>
          <extensionMenu v-if="target" point="node.context" :target="selectionTarget" :blocked="selectionBusy || deleting" @close="menu?.handleClose()" />
        </template>
        <template v-else-if="menuLevel === 'arrange'">
          <el-dropdown-item command="selection" :icon="IconChevronLeft">返回选区操作</el-dropdown-item>
          <el-divider />
          <el-dropdown-item command="horizontal" :icon="IconLayoutColumns" :disabled="!canArrangeSelection">水平排列</el-dropdown-item>
          <el-dropdown-item command="vertical" :icon="IconLayoutRows" :disabled="!canArrangeSelection">垂直排列</el-dropdown-item>
          <el-dropdown-item command="grid" :icon="IconLayoutGrid" :disabled="!canArrangeSelection">宫格排列</el-dropdown-item>
        </template>
        <template v-else-if="menuLevel === 'actions'">
          <el-dropdown-item command="upload" :icon="IconUpload" :disabled="!uploadFiles">上传</el-dropdown-item>
          <el-dropdown-item command="nodes" :icon="IconPlus">
            <span>添加节点</span>
            <icon-chevron-right class="nextIcon" :size="14" />
          </el-dropdown-item>
          <el-divider />
          <el-dropdown-item command="undo" :icon="IconArrowBackUp" :disabled="!canUndo">撤销</el-dropdown-item>
          <el-dropdown-item command="redo" :icon="IconArrowForwardUp" :disabled="!canRedo">重做</el-dropdown-item>
          <el-divider />
          <el-dropdown-item command="paste" :icon="IconClipboard" :disabled="!pasteNode || pasting">
            {{ pasting ? "粘贴中…" : "粘贴" }}
          </el-dropdown-item>
          <extensionMenu v-if="target" point="canvas.context" :target="canvasTarget" @close="menu?.handleClose()" />
        </template>
        <template v-else>
          <el-dropdown-item v-if="!directNodes" command="actions" :icon="IconChevronLeft">返回操作菜单</el-dropdown-item>
          <el-dropdown-item v-else disabled>添加节点</el-dropdown-item>
          <el-dropdown-item v-if="!menuItems.length" disabled>{{ pendingHandle || pendingGroup.length ? "没有可连接的节点" : "没有可显示的节点" }}</el-dropdown-item>
          <cascadeMenuItems
            v-if="menuVisible"
            ref="nodeMenuItemsRef"
            :items="creationMenu"
            :icons="nodeIcons"
            :appendTo="menuContainer"
            @select="handleCommand"
            @close="menu?.handleClose()" />
        </template>
      </el-dropdown-menu>
    </template>
  </el-dropdown>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch, watchEffect, type Component } from "vue";
import { useVueFlow, type ConnectingHandle, type GraphNode, type HandleType } from "@vue-flow/core";
import { connectionError, getAssetOutputs, isTypeCompatible, type NodeHandle } from "@toonflow/nodes-scaffold/runtime";
import { ElMessage } from "element-plus";
import type { DropdownInstance } from "element-plus";
import selectionHandle from "./selectionHandle.vue";
import cascadeMenuItems, { type CascadeMenuItem } from "@toonflow/node-shared/cascadeMenuItems";
import { translate } from "@toonflow/i18n/vue";
import { generalSettings } from "@/stores/settings";
import extensionMenu from "@/pages/workspace/components/extensionMenu.vue";
import { nodeTarget, type WorkspaceTarget } from "@/pages/workspace/tenantTarget";
import { filterNodeMenu, resolveNodeMenu } from "@toonflow/contracts/nodeMenu";
import { getSelectionConnections } from "../selectionConnections";
import { deleteCanvasNodes, getSelectionRoots, getSelectionTree } from "../selectionNodes";
import { canConnectNode, mountRemoteNode } from "../useDeferredNodes";
import { arrangeSelection } from "../arrangeSelection";
import {
  IconClipboard,
  IconCopy,
  IconCopyPlus,
  IconTrash,
  IconBox,
  IconLibraryPlus,
  IconUpload,
  IconPlus,
  IconArrowBackUp,
  IconArrowForwardUp,
  IconChevronLeft,
  IconChevronRight,
  IconLayoutColumns,
  IconLayoutRows,
  IconLayoutGrid,
  IconLayoutDashboard,
} from "@tabler/icons-vue";

const { remoteNodes = [], target, getSignal, disabled = false, pasteNode, uploadFiles, saveSelection, canUndo = false, canRedo = false, selectionBusy = false, canCopyAssets, batchHistory } = defineProps<{
  target?: WorkspaceTarget;
  getSignal: () => AbortSignal;
  remoteNodes?: { type: string; label: string }[];
  disabled?: boolean;
  pasteNode?: (position: { x: number; y: number }) => Promise<boolean>;
  uploadFiles?: (position: { x: number; y: number }) => void;
  saveSelection?: (nodes: GraphNode[]) => void;
  canUndo?: boolean;
  canRedo?: boolean;
  selectionBusy?: boolean;
  canCopyAssets?: (nodes: GraphNode[]) => boolean;
  batchHistory?: (action: () => Promise<void>) => Promise<void>;
}>();
const emit = defineEmits<{ history: []; undo: []; redo: []; duplicateSelection: []; copySelectionAssets: []; copySelection: []; manualCreate: [node: GraphNode] }>();
const menu = ref<DropdownInstance>();
const menuList = ref<{ $el: HTMLElement }>();
const menuVisible = ref(false);
const nodeMenuItemsRef = ref<InstanceType<typeof cascadeMenuItems>>();
const menuContainer = computed(() => menuList.value?.$el.closest<HTMLElement>(".el-dropdown__popper") ?? undefined);
const menuLevel = ref<"actions" | "nodes" | "selection" | "arrange">("actions");
const selectedNodes = shallowRef<GraphNode[]>([]);
const deleting = ref(false);
const pasting = ref(false);
const directNodes = ref(false);
const menuAnchor = shallowRef({ getBoundingClientRect: () => new DOMRect() });
const flow = useVueFlow();
function canvasTarget() {
  return menuVisible.value && !disabled ? target : undefined;
}
function selectionTarget() {
  const selected = flow.getSelectedNodes.value;
  const snapshot = selectedNodes.value;
  if (selected.length !== snapshot.length || snapshot.some(node => flow.findNode(node.id) !== node || !node.selected)) return;
  return nodeTarget(canvasTarget(), snapshot);
}
const { addNodes, screenToFlowCoordinate, onPaneContextMenu, onSelectionContextMenu, onPaneClick, onMoveStart } = flow;
let nodePosition = { x: 0, y: 0 };
type DraggedHandle = { node: GraphNode; id: string; type: HandleType; start: ConnectingHandle };
const pendingHandle = shallowRef<DraggedHandle>();
const pendingGroup = shallowRef<GraphNode[]>([]);
let connectingId: string | undefined;
const selectionHandleRef = ref<InstanceType<typeof selectionHandle>>();
const groupHandleRefs = ref<InstanceType<typeof selectionHandle>[]>([]);
const handleLayer = ref<HTMLElement>();
watchEffect(() => {
  if (!handleLayer.value) return;
  const { x, y, zoom } = flow.viewport.value;
  handleLayer.value.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
});
const groups = computed(() => flow.getNodes.value.filter(node => node.type === "canvasGroup" && !node.hidden));
const singleGroupSelected = computed(() => flow.getSelectedNodes.value.length === 1 && flow.getSelectedNodes.value[0]?.type === "canvasGroup");
const canArrangeSelection = computed(() => {
  const nodes = getSelectionRoots(selectedNodes.value, flow.getNodes.value);
  return !selectionBusy && !deleting.value && nodes.length > 1
    && nodes.every(node => flow.findNode(node.id) === node && node.draggable !== false
      && Number.isFinite(node.dimensions.width) && node.dimensions.width > 0
      && Number.isFinite(node.dimensions.height) && node.dimensions.height > 0);
});
const canSaveSelection = computed(() => getSelectionTree(selectedNodes.value, flow.getNodes.value).some(node => getAssetOutputs(node.data ?? {}).length));
const deletableSelection = computed(() => getSelectionTree(selectedNodes.value.filter(node => node.deletable !== false), flow.getNodes.value));
const canCopySelectionAssets = computed(() => !!canCopyAssets?.(selectedNodes.value));
const filteredNodes = computed(() => {
  const nodes = remoteNodes.map(node => ({
    ...node,
    icon: (flow.nodeTypes?.value?.[node.type] as { icon?: Component } | undefined)?.icon ?? IconBox,
  }));
  if (pendingGroup.value.length) {
    if (!flow.nodesConnectable.value || pendingGroup.value.some(node => flow.findNode(node.id) !== node || !canConnectNode(node))) return [];
    return nodes.filter(node => {
      const targets = (flow.nodeTypes?.value?.[node.type] as { handles?: NodeHandle[] } | undefined)?.handles?.filter(handle => handle.type === "target") ?? [];
      return pendingGroup.value.every(source => (source.data.handles as NodeHandle[] | undefined)?.some(output =>
        output.type === "source" && targets.some(input => isTypeCompatible(output.dataType, input.dataType))));
    });
  }
  const handle = pendingHandle.value;
  if (!handle) return nodes;
  if (flow.findNode(handle.node.id) !== handle.node || !flow.nodesConnectable.value || !canConnectNode(handle.node)) return [];
  const port = (handle.node.data.handles as NodeHandle[] | undefined)?.find((item) => item.id === handle.id && item.type === handle.type);
  if (!port) return [];
  return nodes.filter((node) => {
    const handles = (flow.nodeTypes?.value?.[node.type] as { handles?: NodeHandle[] } | undefined)?.handles;
    return handles?.some((item) => item.type !== port.type && isTypeCompatible(port.dataType, item.dataType));
  });
});

const menuItems = computed(() => filterNodeMenu(
  resolveNodeMenu(generalSettings.value.nodeMenu, remoteNodes),
  new Set(filteredNodes.value.map(node => node.type)),
));

const nodeIcons = computed(() => new Map(filteredNodes.value.map(node => [node.type, node.icon])));
const creationMenu = computed<CascadeMenuItem[]>(() => [...menuItems.value, {
  id: "upload", label: translate("上传"), type: "upload", icon: IconUpload, disabled: !uploadFiles, divided: true,
}]);

async function onMenuVisibleChange(visible: boolean) {
  menuVisible.value = visible;
  if (!visible) return clearConnection();
  await nextTick();
  if (menuLevel.value === "nodes") nodeMenuItemsRef.value?.focusFirst();
}

function clearSelectionHandles() {
  selectionHandleRef.value?.clear();
  groupHandleRefs.value.forEach(handle => handle.clear());
}

function clearConnection() {
  connectingId = undefined;
  if (pendingHandle.value) {
    pendingHandle.value = undefined;
    flow.endConnection();
  }
  if (pendingGroup.value.length) {
    pendingGroup.value = [];
    clearSelectionHandles();
  }
}

function startSelectionConnection() {
  clearConnection();
  clearSelectionHandles();
  menu.value?.handleClose();
}

onBeforeUnmount(clearConnection);
watch(() => disabled, value => {
  if (!value) return;
  menu.value?.handleClose();
  clearConnection();
});
flow.onConnectStart(() => {
  pendingHandle.value = undefined;
  clearConnection();
  menu.value?.handleClose();
});

flow.onConnectEnd((event) => {
  const handle = flow.connectionStartHandle.value;
  if (!handle || flow.connectionStatus.value === "valid" || !event || event.type === "touchcancel") return;
  const node = flow.findNode(handle.nodeId);
  if (!node || handle.id == null) return;
  const end = flow.connectionEndHandle.value;
  if (end && flow.connectionStatus.value === "invalid") {
    if (end.nodeId === handle.nodeId && end.type === handle.type && end.id === handle.id) return;
    const other = flow.findNode(end.nodeId);
    if (!other || disabled) return;
    if (end.type === handle.type) return void ElMessage.warning("请将输出端口连接到输入端口");
    const [source, target] = handle.type === "source" ? [handle, end] : [end, handle];
    const sourceNode = handle.type === "source" ? node : other;
    const targetNode = handle.type === "source" ? other : node;
    const reason = connectionError({
      source: source.nodeId, target: target.nodeId, sourceHandle: source.id ?? null, targetHandle: target.id ?? null,
    }, { sourceNode, targetNode, nodes: flow.getNodes.value, edges: flow.getEdges.value });
    ElMessage.warning(reason || "目标端口当前不允许连接，请选择其他端口");
    return;
  }
  const point = "changedTouches" in event ? event.changedTouches[0] : event;
  if (!point) return;
  const target = document.elementFromPoint(point.clientX, point.clientY);
  if (!target?.classList.contains("vue-flow__pane") || !flow.vueFlowRef.value?.contains(target)) return;
  void openMenu(event, true, [], { node, id: handle.id, type: handle.type, start: { ...handle } });
});

async function openMenu(event: MouseEvent | TouchEvent, nodesOnly = false, selection: GraphNode[] = [], handle?: DraggedHandle, group: GraphNode[] = []) {
  event.preventDefault();
  event.stopPropagation();
  if (disabled) return;
  emit("history");
  menu.value?.handleClose();
  clearConnection();
  await nextTick();
  if (disabled || !menu.value || (handle && flow.findNode(handle.node.id) !== handle.node)) return;
  pendingHandle.value = handle;
  pendingGroup.value = group;
  directNodes.value = nodesOnly;
  selectedNodes.value = [...selection];
  menuLevel.value = selection.length ? "selection" : nodesOnly ? "nodes" : "actions";
  const point = "changedTouches" in event ? event.changedTouches[0] : event;
  if (!point) return;
  const { clientX, clientY } = point;
  nodePosition = screenToFlowCoordinate({ x: clientX, y: clientY });
  menuAnchor.value = { getBoundingClientRect: () => new DOMRect(clientX, clientY, 0, 0) };
  if (handle) {
    const bounds = flow.vueFlowRef.value!.getBoundingClientRect();
    // ACT: VueFlow 在释放后清空拖线；菜单期间复用其预览，避免创建临时节点或边。
    flow.startConnection(handle.start, { x: clientX - bounds.left, y: clientY - bounds.top });
  }
  await nextTick();
  if (!disabled) menu.value?.handleOpen();
}

onPaneContextMenu(openMenu);
onSelectionContextMenu(({ event, nodes }) => openMenu(event, false, nodes));
onPaneClick(() => menu.value?.handleClose());
onMoveStart(() => menu.value?.handleClose());
flow.onNodeContextMenu(() => {
  clearConnection();
  menu.value?.handleClose();
});
function closeMenu() {
  if (!menuVisible.value) return false;
  menu.value?.handleClose();
  return true;
}

function handleEscape() {
  // 级联菜单自己处理逐级返回。
  if (menuLevel.value === "nodes" && nodeMenuItemsRef.value?.hasKeyboardFocus()) return false;
  return closeMenu();
}

defineExpose({ openMenu, closeMenu, handleEscape, deleteSelection, deleting, addNode });

async function addNode(type: string, position: { x: number; y: number }) {
  clearConnection();
  emit("history");
  nodePosition = { ...position };
  await handleCommand(type);
}

async function handleCommand(command: unknown) {
  // 扩展菜单用对象命令，与原生操作名及节点类型隔离，不进入画布历史。
  if (disabled || typeof command !== "string") return;
  if (command === "nodes" || command === "actions" || command === "selection" || command === "arrange") {
    if (command === "arrange" && !canArrangeSelection.value) return;
    menuLevel.value = command;
    await nextTick();
    if (command === "nodes") nodeMenuItemsRef.value?.focusFirst();
    else menuList.value?.$el.focus();
    return;
  }
  if (command === "saveSelection") {
    if (selectionBusy || deleting.value || !canSaveSelection.value) return;
    menu.value?.handleClose();
    saveSelection?.(selectedNodes.value);
    return;
  }
  if (command === "duplicateSelection" || command === "copySelectionAssets" || command === "copySelection") {
    if (selectionBusy || deleting.value || !selectedNodes.value.length || (command === "copySelectionAssets" && !canCopySelectionAssets.value)) return;
    menu.value?.handleClose();
    if (command === "duplicateSelection") emit("duplicateSelection");
    else if (command === "copySelectionAssets") emit("copySelectionAssets");
    else emit("copySelection");
    return;
  }
  if (command === "upload") {
    menu.value?.handleClose();
    uploadFiles?.({ ...nodePosition });
    return;
  }
  if (command === "undo" || command === "redo") {
    if (command === "undo" ? !canUndo : !canRedo) return;
    menu.value?.handleClose();
    if (command === "undo") emit("undo");
    else emit("redo");
    return;
  }
  if (batchHistory) {
    try {
      await batchHistory(() => runCommand(command));
    } catch (error) {
      ElMessage.error(error instanceof Error ? error.message : "画布操作失败");
    }
    return;
  }
  await runCommand(command);
}

async function runCommand(command: unknown) {
  if (command === "horizontal" || command === "vertical" || command === "grid") {
    if (!canArrangeSelection.value) return;
    await arrangeSelection(flow, selectedNodes.value, command);
    menu.value?.handleClose();
    return;
  }
  if (command === "paste") {
    if (!pasteNode || pasting.value) return;
    pasting.value = true;
    try {
      if (await pasteNode({ ...nodePosition })) menu.value?.handleClose();
    } finally {
      pasting.value = false;
    }
    return;
  }
  if (command === "deleteSelection") {
    await deleteSelection();
    return;
  }
  const node = filteredNodes.value.find((option) => option.type === command);
  if (!node || connectingId) return;
  const handle = pendingHandle.value;
  const group = pendingGroup.value;
  if (handle && flow.findNode(handle.node.id) !== handle.node) return;
  if (group.some(source => flow.findNode(source.id) !== source)) return;
  const id = crypto.randomUUID();
  addNodes({ id, type: node.type, position: { ...nodePosition }, data: { label: node.label } });
  const added = flow.findNode(id);
  if (added) emit("manualCreate", added);
  if (!handle && !group.length) {
    flow.removeSelectedElements();
    flow.nodesSelectionActive.value = false;
    if (added) flow.addSelectedNodes([added]);
    return menu.value?.handleClose();
  }
  // 关菜单、重新拖线或切换画布会清掉本次连接，旧加载完成后不能操作新的菜单和选区。
  connectingId = id;
  let created: GraphNode;
  try {
    created = await mountRemoteNode(flow, added);
  } catch (error) {
    if (connectingId !== id) return;
    clearConnection();
    menu.value?.handleClose();
    ElMessage.error(error instanceof Error ? error.message : "节点加载失败");
    return;
  }
  if (connectingId !== id || disabled) return;
  connectingId = undefined;
  if ((handle && flow.findNode(handle.node.id) !== handle.node) || group.some(source => flow.findNode(source.id) !== source)) {
    clearConnection();
    return menu.value?.handleClose();
  }
  if (group.length) {
    const result = flow.nodesConnectable.value
      ? getSelectionConnections(group, created, flow)
      : undefined;
    if (result?.connections) {
      flow.addEdges(result.connections);
      flow.removeSelectedElements();
      flow.nodesSelectionActive.value = false;
      clearConnection();
      menu.value?.handleClose();
    } else {
      flow.removeNodes(id, true);
      flow.removeSelectedElements();
      flow.addSelectedNodes(group);
      flow.nodesSelectionActive.value = true;
      ElMessage.warning(result?.error || "当前画布不允许连接");
    }
    return;
  }
  if (!handle) return;
  const sourceNode = handle.type === "source" ? handle.node : created;
  const targetNode = handle.type === "target" ? handle.node : created;
  let reason: string | undefined;
  const connection = (created.data.handles as NodeHandle[] | undefined)
    ?.filter((item) => item.type !== handle.type)
    .map((item) => ({
      source: sourceNode.id,
      target: targetNode.id,
      sourceHandle: handle.type === "source" ? handle.id : item.id,
      targetHandle: handle.type === "target" ? handle.id : item.id,
    }))
    .find(item => {
      if (!flow.nodesConnectable.value || !canConnectNode(sourceNode) || !canConnectNode(targetNode)) return false;
      reason = connectionError(item, { sourceNode, targetNode, nodes: flow.getNodes.value, edges: flow.getEdges.value });
      return !reason;
    });
  if (connection) flow.addEdges(connection);
  else ElMessage.warning(reason ? `节点已创建，${reason}` : "节点已创建，但没有兼容的端口可连接。");
  clearConnection();
  menu.value?.handleClose();
}

async function deleteSelection(selection = selectedNodes.value) {
  if (selectionBusy || deleting.value) return;
  const nodes = getSelectionTree(selection.filter(node => node.deletable !== false), flow.getNodes.value).reverse();
  if (!nodes.length) return;
  deleting.value = true;
  try {
    await deleteCanvasNodes(flow, nodes, getSignal());
    menu.value?.handleClose();
  } catch (error) {
    const message = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
    ElMessage.error(message || (error instanceof Error ? error.message : "删除选中节点失败"));
  } finally {
    selectedNodes.value = selectedNodes.value.filter((node) => flow.findNode(node.id) === node);
    deleting.value = false;
  }
}
</script>

<style lang="scss" scoped>
.handleLayer {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 5;
  transform-origin: 0 0;
  pointer-events: none;
}

.nodeMenu {
  min-width: 180px;

  :deep(.el-divider--horizontal) {
    margin: 4px 0;
  }

  .nextIcon {
    margin-left: auto;
  }
}
</style>
