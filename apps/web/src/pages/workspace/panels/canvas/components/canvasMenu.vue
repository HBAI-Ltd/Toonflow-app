<template>
  <panel class="canvasMenuPanel" position="top-left">
    <!-- 切换按钮排在最前，和文档面板里的位置一致，切换面板时不跳位置。 -->
    <panelSwitcher :class="{ afterWorkspaceMenu: !titleBarPlatform }" />
    <el-card class="canvasMenu" shadow="never" :bodyStyle="{ padding: '2px 4px' }">
      <div class="menuContent">
        <!-- 有标题栏时，项目名在标题栏的标签上显示和修改，这里只留画布切换；手机端没有标题栏，项目名仍在这里。 -->
        <span v-if="!titleBarPlatform && workspaceProject?.shared" class="sharedProject" :title="workspaceName"><span>共享</span>{{ workspaceName }}</span>
        <el-input v-else-if="!titleBarPlatform" v-model="projectNameDraft" class="workspaceNameInput" :style="{ '--workspaceName': JSON.stringify(projectNameDraft || ' ') }" size="small" :title="directory" :disabled="!workspaceProject" aria-label="项目名称"
          @keydown.stop @keydown.enter="saveProjectName" @keydown.esc.prevent="projectNameDraft = workspaceName" @blur="saveProjectName" />
        <el-divider v-if="!titleBarPlatform" direction="vertical" />
        <el-popover v-model:visible="canvasListVisible" trigger="click" placement="bottom-start" :width="320" :showArrow="false" :disabled="!directory">
          <template #reference>
            <el-button class="canvasTrigger" text :loading="busy" :disabled="busy || !directory" aria-label="切换画布" :aria-expanded="canvasListVisible">
              <span>{{ activeCanvasName }}</span><component :is="canvasListVisible ? IconChevronUp : IconChevronDown" :size="14" aria-hidden="true" />
            </el-button>
          </template>
          <div ref="canvasPicker" class="canvasPicker" @keydown.esc="canvasListVisible = false">
            <div class="pickerToolbar">
              <el-input v-model="searchQuery" :prefixIcon="IconSearch" placeholder="搜索画布" aria-label="搜索画布" clearable @keydown.esc.stop="searchQuery = ''" />
              <el-button class="iconButton" text :icon="IconFolderPlus" :disabled="pickerBusy || editingId !== null || folderDraft !== null" title="新建文件夹" aria-label="新建画布文件夹" @click="startFolder" />
              <el-button class="iconButton" text :icon="IconPlus" :disabled="pickerBusy || editingId !== null || folderDraft !== null" title="新增画布" aria-label="新增画布" @click="handleAddCanvas" />
            </div>
            <!-- ACT: 弹层常驻（条目菜单挂在 canvasPicker 内），面板随画布页重渲时这里也会更新；自绘滚动条每次更新都读尺寸、强制整页布局，
                 打开大画布时累计数百毫秒，改用全局样式的原生滚动条。 -->
            <el-scrollbar v-loading="loadingTree" native maxHeight="min(440px, calc(100dvh - 198px))">
              <el-tree v-if="canvasListVisible" ref="canvasTree" class="canvasTree" :data="treeEntries" nodeKey="path" :props="{ label: 'name', isLeaf: entry => entry.type === 'file' || entry.draft || entry.empty === true }" lazy :load="loadTreeNode" :defaultExpandedKeys="expandedFolders" :autoExpandParent="false" :icon="IconChevronRight" :currentNodeKey="activeCanvasId" :filterNodeMethod="filterEntry" highlightCurrent emptyText="" @nodeClick="selectEntry" @nodeExpand="expandFolder" @nodeCollapse="collapseFolder">
                <template #default="{ data, node }">
                  <div class="canvasEntry" :title="data.path" @contextmenu="openItemMenu($event, data)">
                    <component v-if="data.type === 'directory'" :is="node.expanded && !node.isLeaf ? IconFolderOpen : IconFolder" class="folderIcon" :size="18" aria-hidden="true" />
                    <icon-vector v-else class="canvasIcon" :size="18" />
                    <el-input v-if="data.draft" ref="folderInput" v-model="folderDraft" class="nameEditor" size="small" aria-label="文件夹名称" :disabled="busy" :maxlength="120" @click.stop @keydown.stop @keydown.enter.prevent="saveFolder" @keydown.esc.prevent="cancelFolder" @blur="saveFolder" />
                    <el-input v-else-if="editingId === data.path" ref="nameInput" v-model="canvasName" class="nameEditor" size="small" :disabled="busy" :maxlength="120" :aria-label="newCanvasId === data.path ? '新画布名称' : '画布名称'" @click.stop @keydown.stop @keydown.enter="saveCanvas" @keydown.esc.prevent="finishEdit" @blur="saveCanvas" />
                    <span v-else class="entryName">{{ data.name }}</span>
                    <span v-if="!data.draft && editingId !== data.path" class="taskNotice">{{ activity.label(data.path, data.type === 'directory') }}</span>
                    <icon-check v-if="activeCanvasId === data.path" class="selectedIcon" :size="16" aria-hidden="true" />
                    <el-button v-if="!data.draft && editingId !== data.path" class="moreButton" text :icon="IconDots" :disabled="pickerBusy || editingId !== null || folderDraft !== null" :aria-label="'更多 ' + data.name" title="更多" @click.stop="openItemMenu($event, data)" />
                  </div>
                </template>
              </el-tree>
            </el-scrollbar>
            <el-text v-if="renameError" type="danger" role="alert">{{ renameError }}</el-text>
          </div>
        </el-popover>
      </div>
    </el-card>
    <div class="menuExtension"><slot /></div>
  </panel>
  <panel v-if="!titleBarPlatform" class="balanceMenuPanel" position="top-right">
    <providerBalances />
  </panel>
  <el-dropdown ref="itemMenu" trigger="contextmenu" virtualTriggering :virtualRef="menuAnchor" placement="bottom-start" :showArrow="false" :persistent="false" :hideOnClick="false" :appendTo="canvasPicker" popperClass="canvasActionMenu" @command="handleItemCommand" @visibleChange="(opened: boolean) => { if (!opened) moveVisible = false; }">
    <template #dropdown>
      <el-dropdown-menu v-if="menuEntry">
        <el-dropdown-item command="move" :disabled="pickerBusy">
          <el-popover v-model:visible="moveVisible" trigger="hover" placement="right-start" :width="220" :offset="0" :showArrow="false" :showAfter="0" :hideAfter="150" :appendTo="canvasPicker">
            <template #reference><span class="moveTrigger"><span class="moveLabel">移动到</span><icon-chevron-right :size="14" /></span></template>
            <div class="moveDestinations" role="menu" aria-label="移动到目录" @click.stop @keydown.stop>
              <el-button text :icon="IconFolderPlus" :disabled="pickerBusy" role="menuitem" @click="createMoveFolder">新建文件夹</el-button>
              <el-scrollbar maxHeight="260px">
                <el-button v-for="folder in moveFolders" :key="folder.path" text :icon="IconFolder" :disabled="pickerBusy || destinationDisabled(folder.path)" role="menuitem" :title="folder.label" @click="moveEntry(folder.path)">{{ folder.label }}</el-button>
              </el-scrollbar>
            </div>
          </el-popover>
        </el-dropdown-item>
        <el-dropdown-item command="rename" :disabled="pickerBusy">重命名</el-dropdown-item>
        <el-dropdown-item class="deleteAction" command="delete" :disabled="pickerBusy || (menuEntry.type === 'directory' && !menuEntry.empty)" :title="menuEntry.type === 'directory' && !menuEntry.empty ? '请先移出或删除文件夹内的内容' : undefined">删除</el-dropdown-item>
      </el-dropdown-menu>
    </template>
  </el-dropdown>
</template>

<script setup lang="ts">
import axios from "axios";
import { translate } from "@toonflow/i18n/vue";
import { computed, inject, nextTick, onBeforeUnmount, ref, shallowRef, watch, type ShallowRef } from "vue";
import { Panel, useVueFlow, type FlowExportObject } from "@vue-flow/core";
import { debounce } from "lodash-es";
import { ElMessage, ElMessageBox, type DropdownInstance, type FilterNodeMethodFunction, type InputInstance, type LoadFunction, type TreeInstance } from "element-plus";
import { IconVector, IconCheck, IconChevronDown, IconChevronUp, IconChevronRight, IconDots, IconFolder, IconFolderOpen, IconFolderPlus, IconPlus, IconSearch } from "@tabler/icons-vue";
import { useWorkspaceProject, useWorkspaceStore } from "@/stores/workspace";
import { currentUser, publicWeb } from "@/stores/multiTenant";
import { mobileConnection } from "@/lib/mobile";
import useWorkspaceFiles, { type TextSnapshot } from "@/lib/workspaceFiles";
import type { RoomDraft } from "@/lib/canvasDelta";
import { getCanvasAssetDirectories, isCanvasFile } from "@/pages/workspace/canvasFile";
import { findRemainingCanvas } from "../canvasFiles";
import { useCanvasActivity } from "../useCanvasActivity";
import { lockCanvas, renameWithCanvasLocks } from "../canvasLocks";
import providerBalances from "@/components/providerBalances.vue";
import panelSwitcher from "@/pages/workspace/components/panelSwitcher.vue";
// 余额有标题栏时显示在标题栏，没有标题栏（手机端）时才显示在画布右上角。
import { titleBarPlatform } from "@/lib/platform";

const props = defineProps<{
  directory?: string;
  initialCanvasId?: string;
  /** 未指定 initialCanvasId 时优先打开的画布，不存在时照常打开第一个。 */
  preferredCanvasId?: string;
  activateCanvas?: (id: string, signal?: AbortSignal) => Promise<void>;
  flushSave: (action?: () => Promise<void>) => Promise<void>;
  /** 画布内容读到后、放入画布前等待；画布用它等第一批节点类型登记完。 */
  beforeApply?: () => Promise<void>;
  /** 画布 id 更新后设置磁盘版本，恢复草稿时还要给出原文件内容。 */
  setRevision: (snapshot: TextSnapshot, restored: boolean, draft?: RoomDraft) => void;
  getDraft: () => { revision: string; identity: string; text: string; writingText?: string } | RoomDraft | undefined;
}>();
const workspaceStore = useWorkspaceStore();
const workspaceProject = useWorkspaceProject();
const workspaceName = computed(() => workspaceProject.value?.name || translate("未命名工作区"));
const projectNameDraft = ref("");
watch([() => workspaceProject.value?.directory, workspaceName], () => {
  projectNameDraft.value = workspaceName.value;
}, { immediate: true });

function saveProjectName(event: Event) {
  if (event instanceof KeyboardEvent && event.isComposing) return;
  const project = workspaceProject.value;
  if (project && !project.shared) workspaceStore.renameProject(project.directory, projectNameDraft.value);
  projectNameDraft.value = workspaceName.value;
}

type Canvas = { id: string; name: string };
const canvases = inject<ShallowRef<Canvas[]>>("canvasList", shallowRef<Canvas[]>([]));
const openCanvasIds = inject<ShallowRef<string[]>>("openCanvasIds", shallowRef<string[]>([]));
const getRetainedNodes = inject<(id: string) => { id: string; data?: unknown }[]>("canvasAssetNodes", () => []);
const performFileAction = inject<(directory: string, action: "copy" | "rename" | "move" | "delete", path: string, target?: string, entryType?: "canvas" | "directory") => Promise<void>>("performWorkspaceFileAction");
const boundCanvas = shallowRef<Canvas>();
const activeCanvasId = defineModel<string>("canvasId", { default: "" });
watch(canvases, () => {
  if (boundCanvas.value) activeCanvasId.value = canvases.value.includes(boundCanvas.value) ? boundCanvas.value.id : "";
}, { flush: "sync" });
const canvasListVisible = ref(false);
const activity = useCanvasActivity();
const activeCanvasName = computed(() => canvases.value.find(canvas => canvas.id === activeCanvasId.value)?.name || translate("选择画布"));
const busy = ref(false);
const initialized = ref(false);
const loadError = ref("");
const editingId = ref<string | null>(null);
const newCanvasId = ref<string | null>(null);
const nameInput = ref<InputInstance>();
const canvasName = ref("");
const renameError = ref("");
const { setNodes, setEdges, setViewport, viewport, viewportHelper } = useVueFlow();
const draftOwner = currentUser.value?.id;
const draftHost = mobileConnection.value.mode === "remote" ? mobileConnection.value.url : "local";
function draftKey(directory: string, id: string) {
  return JSON.stringify(["toonflow.canvasDraft", draftHost, draftOwner, directory, id]);
}

// ACT: 刷新时只暂存本标签页的未确认内容。浏览器禁用临时存储或容量不足时仍由离开提示保护。
function storeDraft() {
  saveViewport.flush();
  if (!props.directory || !activeCanvasId.value || (publicWeb.value && !draftOwner)) return;
  const draft = props.getDraft();
  if (!draft) return;
  try { sessionStorage.setItem(draftKey(props.directory, activeCanvasId.value), JSON.stringify(draft)); }
  catch { /* 浏览器禁用临时存储或容量不足。 */ }
}
window.addEventListener("pagehide", storeDraft);

function parseCanvas(text: string) {
  const data = JSON.parse(text) as Partial<FlowExportObject> & { toonflowCanvas?: boolean } | null;
  if (data?.toonflowCanvas !== true || !Array.isArray(data.nodes) || !Array.isArray(data.edges) || !data.viewport
    || ![data.viewport.x, data.viewport.y, data.viewport.zoom].every(Number.isFinite) || data.viewport.zoom <= 0) throw new Error("画布文件格式无效");
  return { nodes: data.nodes, edges: data.edges, viewport: data.viewport };
}

function readDraft(key: string, snapshot: TextSnapshot) {
  let raw: string | null;
  try { raw = sessionStorage.getItem(key); } catch { return; }
  if (!raw) return;
  try {
    const draft = JSON.parse(raw) as ReturnType<typeof props.getDraft>;
    if (publicWeb.value) {
      if (!draftOwner || !draft || !("operations" in draft) || !Array.isArray(draft.operations)) return;
      if (!Array.isArray(draft.copies) || !draft.copies.every(copy => typeof copy?.label === "string" && typeof copy.text === "string")) {
        throw new Error("画布草稿格式无效");
      }
      return { operations: draft.operations, copies: draft.copies };
    }
    if (!draft || !("text" in draft) || typeof draft.text !== "string") return;
    if (draft.text === snapshot.text) return sessionStorage.removeItem(key);
    // 刷新时在途的上一笔保存也可能已经成功。除此之外，磁盘变化时不能拿草稿直接覆盖。
    if (draft.identity === snapshot.identity && (draft.revision === snapshot.revision || draft.writingText === snapshot.text)) return parseCanvas(draft.text);
    ElMessage.warning("画布已在其他窗口或设备上修改，未自动恢复刷新前的内容");
  } catch { ElMessage.warning("画布草稿无法读取，已打开保存的版本"); }
}

function viewportKey(directory: string, id: string) {
  return JSON.stringify(["toonflow.canvasViewport", draftHost, draftOwner, directory, id]);
}

// 从首页重开时，工作区可能还在 KeepAlive 的隐藏容器里，Vue Flow 暂时无法设置视口。
// 先让后台画布按文件中的位置工作，首次取得窗口尺寸后再同步到手势控制器。
let pendingViewport: FlowExportObject["viewport"] | undefined;
watch(() => viewportHelper.value.viewportInitialized, ready => {
  if (!ready || !pendingViewport) return;
  void setViewport(pendingViewport);
  pendingViewport = undefined;
});

// 工具栏缩放不会触发手势结束事件。直接观察视口，等动画停止后再记住本标签页的位置。
const saveViewport = debounce((key: string, view: FlowExportObject["viewport"]) => {
  try { sessionStorage.setItem(key, JSON.stringify(view)); }
  catch { /* 浏览器禁用临时存储时不影响编辑。 */ }
}, 150);
if (publicWeb.value) watch(viewport, ({ x, y, zoom }) => {
  if (!props.directory || !activeCanvasId.value || !draftOwner || pendingViewport) return;
  saveViewport(viewportKey(props.directory, activeCanvasId.value), { x, y, zoom });
}, { deep: true });

function restoredViewport(directory: string, id: string) {
  if (!publicWeb.value || !draftOwner) return;
  try {
    const raw = sessionStorage.getItem(viewportKey(directory, id));
    if (!raw) return;
    const { x, y, zoom } = JSON.parse(raw) as FlowExportObject["viewport"];
    if ([x, y, zoom].every(Number.isFinite) && zoom > 0) return { x, y, zoom };
  } catch { /* 临时视口不可用时沿用文件中的视口。 */ }
}
type CanvasEntry = { path: string; name: string; type: "file" | "directory"; children?: CanvasEntry[]; empty?: boolean; draft?: boolean };
const folders = inject<ShallowRef<CanvasEntry[]>>("canvasFolders", shallowRef<CanvasEntry[]>([]));
const loadedDirectories = inject<ShallowRef<string[]>>("canvasLoadedDirectories", shallowRef<string[]>([]));
const expandedFolders = ref<string[]>([]);
const pendingDirectories = new Map<string, Promise<void>>();
let treeController = new AbortController();
const canvasTree = ref<TreeInstance>();
const canvasPicker = ref<HTMLElement>();
const searchQuery = ref("");
const loadingTree = ref(false);
const pickerBusy = computed(() => busy.value || loadingTree.value);
const folderDraft = ref<string | null>(null);
const folderInput = ref<InputInstance>();
const draftFolderPath = crypto.randomUUID();
const itemMenu = ref<DropdownInstance>();
const menuAnchor = shallowRef({ getBoundingClientRect: () => new DOMRect() });
const menuEntry = shallowRef<CanvasEntry>();
const moveVisible = ref(false);
let treeRequest = 0;
const treeEntries = computed(() => {
  const entries: CanvasEntry[] = [];
  const visibleCanvases = canvases.value.filter(canvas => !canvas.id.split("/").slice(0, -1).some(name => ["assets", ".agent", ".toonflowpresence"].includes(name.toLowerCase())));
  const directories = new Map<string, CanvasEntry & { children: CanvasEntry[] }>();
  for (const folder of folders.value) directories.set(folder.path, { ...folder, children: [] });
  for (const canvas of visibleCanvases) {
    const parts = canvas.id.split("/").slice(0, -1);
    parts.forEach((name, index) => {
      const path = parts.slice(0, index + 1).join("/");
      if (!directories.has(path)) directories.set(path, { path, name, type: "directory", children: [], empty: false });
    });
  }
  for (const entry of [...directories.values(), ...visibleCanvases.map(canvas => ({ path: canvas.id, name: canvas.name, type: "file" as const }))]
    .sort((left, right) => Number(left.type !== "directory") - Number(right.type !== "directory") || left.name.localeCompare(right.name, "zh-CN", { numeric: true }))) {
    (directories.get(parentPath(entry.path))?.children ?? entries).push(entry);
  }
  if (folderDraft.value !== null) entries.unshift({ path: draftFolderPath, name: folderDraft.value, type: "directory", draft: true });
  return entries;
});
const moveFolders = computed(() => [{ path: "", label: translate("画布根目录") }, ...folders.value.map(folder => ({ path: folder.path, label: folder.path }))]);

function parentPath(path: string) { return path.slice(0, path.lastIndexOf("/") + 1).replace(/\/$/, ""); }
const filterEntry: FilterNodeMethodFunction = (query: string, entry) => !!entry.draft || String(entry.path).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
watch([searchQuery, treeEntries], async () => { await nextTick(); canvasTree.value?.filter(searchQuery.value); });
watch(canvasListVisible, (opened, _, onCleanup) => {
  if (!opened) { treeRequest++; loadingTree.value = false; itemMenu.value?.handleClose(); cancelFolder(); return; }
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  void activity.refresh(controller.signal);
  // 多人协同时其他成员可能新建了画布，每次打开列表重新扫描。
  if (!busy.value) void refreshTree().catch(error => {
    if (!axios.isCancel(error) && !(error instanceof Error && error.name === "AbortError")) renameError.value = errorMessage(error, "读取文件夹失败");
  });
});
let releaseCanvas: (() => void) | undefined;
onBeforeUnmount(() => {
  saveViewport.flush();
  window.removeEventListener("pagehide", storeDraft);
  treeController.abort();
  releaseCanvas?.();
});

function treeChildren(path: string): CanvasEntry[] {
  let entries = treeEntries.value;
  if (!path) return entries;
  let current = "";
  for (const name of path.split("/")) {
    current = current ? `${current}/${name}` : name;
    entries = entries.find(entry => entry.path === current)?.children ?? [];
  }
  return entries;
}

function mergeCanvases(loaded: Canvas[], scanned?: (id: string) => boolean) {
  // 其他窗口可能刚改过名。只移除本次扫描范围内已消失的列表项，正在使用的画布不能随列表刷新卸载。
  const present = new Set(loaded.map(canvas => canvas.id));
  const retained = scanned ? canvases.value.filter(canvas => present.has(canvas.id) || !scanned(canvas.id) || openCanvasIds.value.includes(canvas.id) || canvas === boundCanvas.value) : canvases.value;
  const known = new Set(retained.map(canvas => canvas.id));
  const added = loaded.filter(canvas => !known.has(canvas.id));
  if (added.length || retained.length !== canvases.value.length) canvases.value = [...retained, ...added];
}

async function loadDirectory(path: string) {
  if (loadedDirectories.value.includes(path)) return;
  const pending = pendingDirectories.get(path);
  if (pending) return pending;
  const directory = props.directory;
  if (!directory) return;
  const signal = treeController.signal;
  const task = (async () => {
    const loaded = await listCanvases(directory, path, false, signal);
    checkCanvasDirectory(directory, signal);
    const names = new Set(loaded.folders.map(folder => folder.path));
    const removed = folders.value.filter(folder => parentPath(folder.path) === path && !names.has(folder.path)).map(folder => folder.path);
    loadedDirectories.value = [...loadedDirectories.value.filter(value => !removed.some(folder => value === folder || value.startsWith(`${folder}/`))), path];
    folders.value = [...folders.value.filter(folder => parentPath(folder.path) !== path && !removed.some(value => folder.path.startsWith(`${value}/`)))
      .map(folder => folder.path === path ? { ...folder, empty: loaded.empty } : folder), ...loaded.folders];
    mergeCanvases(loaded.canvases, id => parentPath(id) === path || removed.some(folder => id.startsWith(`${folder}/`)));
  })();
  pendingDirectories.set(path, task);
  try { await task; }
  finally { if (pendingDirectories.get(path) === task) pendingDirectories.delete(path); }
}

const loadTreeNode: LoadFunction = (node, resolve, reject) => {
  const path = node.level === 0 ? "" : String(node.data.path);
  if (node.level === 0) { resolve(treeChildren(path)); return; }
  if (!expandedFolders.value.includes(path)) expandedFolders.value.push(path);
  if (loadedDirectories.value.includes(path)) { resolve(treeChildren(path)); return; }
  void loadDirectory(path).then(() => resolve(treeChildren(path))).catch(error => {
    reject();
    expandedFolders.value = expandedFolders.value.filter(value => value !== path);
    if (!axios.isCancel(error) && !(error instanceof Error && error.name === "AbortError")) renameError.value = errorMessage(error, "读取文件夹失败");
  });
};

function collapseFolder(entry: CanvasEntry) {
  expandedFolders.value = expandedFolders.value.filter(path => path !== entry.path && !path.startsWith(`${entry.path}/`));
}

function expandFolder(entry: CanvasEntry) {
  if (!expandedFolders.value.includes(entry.path)) expandedFolders.value.push(entry.path);
}

watch(searchQuery, (query, _previous, onCleanup) => {
  if (!query.trim()) return;
  const controller = new AbortController();
  const timer = setTimeout(() => { void getCanvases(controller.signal).catch(error => {
    if (!controller.signal.aborted) renameError.value = errorMessage(error, "搜索画布失败");
  }); }, 250);
  onCleanup(() => { clearTimeout(timer); controller.abort(); });
});

watch(moveVisible, (visible, _previous, onCleanup) => {
  if (!visible || !props.directory) return;
  const directory = props.directory;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  void listCanvasEntries(directory, "", true, controller.signal).then(loaded => {
    checkCanvasDirectory(directory, controller.signal);
    folders.value = loaded.folders;
  }).catch(error => { if (!controller.signal.aborted) renameError.value = errorMessage(error, "读取移动目录失败"); });
});

async function refreshTree() {
  const directory = props.directory;
  if (!directory) return;
  const request = ++treeRequest;
  loadingTree.value = true;
  try {
    treeController.abort();
    treeController = new AbortController();
    pendingDirectories.clear();
    loadedDirectories.value = [];
    await loadDirectory("");
  } catch (error) {
    if (request !== treeRequest || directory !== props.directory) return;
    throw error;
  } finally { if (request === treeRequest) loadingTree.value = false; }
}

function selectEntry(entry: CanvasEntry) {
  if (entry.type === "file" && !pickerBusy.value && editingId.value === null && folderDraft.value === null) void handleSwitchCanvas(entry.path);
}

watch(() => props.directory, async (directory, _previous, onCleanup) => {
  let cancelled = false;
  treeController.abort();
  treeController = new AbortController();
  const controller = treeController;
  onCleanup(() => { cancelled = true; controller.abort(); });
  pendingDirectories.clear();
  expandedFolders.value = [];
  initialized.value = false;
  busy.value = true;
  loadError.value = "";
  treeRequest++;
  if (props.initialCanvasId === undefined) { folders.value = []; loadedDirectories.value = []; }
  folderDraft.value = null;
  searchQuery.value = "";
  releaseCanvas?.();
  releaseCanvas = undefined;
  boundCanvas.value = undefined;
  activeCanvasId.value = "";
  try {
    if (props.initialCanvasId === undefined) canvases.value = [];
    newCanvasId.value = null;
    editingId.value = null;
    renameError.value = "";
    if (!directory) return;
    if (props.initialCanvasId) {
      await applyCanvas(props.initialCanvasId, directory, controller.signal);
      return;
    }
    await loadDirectory("");
    // 优先打开的画布在子文件夹里时逐层读到它那一层；文件夹已不在时忽略，照常打开第一个。
    const preferred = props.preferredCanvasId;
    for (let index = preferred?.indexOf("/") ?? -1; preferred && index > 0 && !cancelled; index = preferred.indexOf("/", index + 1)) {
      await loadDirectory(preferred.slice(0, index)).catch(() => {});
    }
    // ACT: 根目录无画布时逐层查找，找到即停止；其余目录仍按需加载。
    for (let index = 0; !canvases.value.length && index < folders.value.length; index++) {
      await loadDirectory(folders.value[index]!.path);
    }
    if (cancelled) return;
    if (!canvases.value.length) {
      try {
        const canvas = await createCanvasFile(directory, "画布1", controller.signal);
        checkCanvasDirectory(directory, controller.signal);
        mergeCanvases([canvas]);
      } catch (err) {
        if (!axios.isAxiosError<{ data?: { code?: string } }>(err) || err.response?.status !== 409 || err.response.data.data?.code !== "EEXIST") throw err;
        // 同时打开工作区时，读取另一请求刚创建的默认画布，不覆盖同名文件。
        loadedDirectories.value = loadedDirectories.value.filter(path => path !== "");
        await loadDirectory("");
        // 画布1.json 若被其他 JSON 占用，则使用下一个空闲名称，保留原文件。
        if (!canvases.value.length) {
          const canvas = await createCanvasFile(directory, undefined, controller.signal);
          checkCanvasDirectory(directory, controller.signal);
          mergeCanvases([canvas]);
        }
      }
    }
    if (cancelled) return;
    const first = canvases.value.find(canvas => canvas.id === preferred) ?? canvases.value[0];
    if (first) {
      try { await applyCanvas(first.id, directory, controller.signal); }
      catch (error) {
        if (cancelled || first.id !== preferred || activeCanvasId.value) throw error;
        const fallback = canvases.value.find(canvas => canvas.id !== preferred);
        if (!fallback) throw error;
        await applyCanvas(fallback.id, directory, controller.signal);
        ElMessage.warning("上次使用的画布暂时无法打开，已切换到其他画布");
      }
    }
  } catch (err) {
    if (!cancelled) {
      loadError.value = errorMessage(err, "读取画布失败");
      if (!props.initialCanvasId) ElMessage.error(loadError.value);
    }
  } finally {
    if (!cancelled) { busy.value = false; initialized.value = true; }
  }
}, { immediate: true });

function errorMessage(err: unknown, fallback: string) {
  // 没有响应时 http.ts 已把 axios 的原文换成当前界面语言的说明（断网、超时），直接显示。
  return axios.isAxiosError<{ message?: string }>(err) ? err.response?.data.message || err.message : err instanceof Error ? err.message : fallback;
}

function peekCanvases() {
  return canvases.value.map(({ id, name }) => ({ id, name }));
}

async function getCanvases(signal?: AbortSignal) {
  const directory = getCanvasDirectory(signal);
  const callSignal = AbortSignal.any([treeController.signal, ...(signal ? [signal] : [])]);
  const loaded = await listCanvases(directory, "", true, callSignal);
  checkCanvasDirectory(directory, callSignal);
  loadedDirectories.value = ["", ...loaded.folders.map(folder => folder.path)];
  folders.value = loaded.folders;
  mergeCanvases(loaded.canvases, () => true);
  return loaded.canvases.map(({ id, name }) => ({ id, name }));
}

function getCanvasDirectory(signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (!props.directory) throw new Error("请先选择工作目录");
  if (busy.value || editingId.value !== null) throw new Error("画布正在加载或编辑，请稍后重试");
  return props.directory;
}

function checkCanvasDirectory(directory: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (props.directory !== directory) throw new Error("工作目录已切换，本次画布操作已停止");
}

async function applyCanvas(canvasId: string, directory: string, signal?: AbortSignal) {
  checkCanvasDirectory(directory, signal);
  const nextCanvas = canvases.value.find(canvas => canvas.id === canvasId);
  const currentCanvas = canvases.value.find(canvas => canvas.id === activeCanvasId.value);
  if (!nextCanvas) throw new Error("画布不存在，请重新获取画布列表");
  if (nextCanvas === currentCanvas) return;
  if (currentCanvas && props.activateCanvas) {
    await props.activateCanvas(canvasId, signal);
    checkCanvasDirectory(directory, signal);
    return;
  }
  const lifetime = treeController.signal;
  const release = await lockCanvas(directory, canvasId);
  // 读取或等待插件期间项目就可能关闭，此时占用尚未交给当前画布。
  lifetime.addEventListener("abort", release, { once: true });
  try {
    lifetime.throwIfAborted();
    checkCanvasDirectory(directory, signal);
    await loadCanvas(nextCanvas, directory, lifetime, signal);
    lifetime.throwIfAborted();
    releaseCanvas?.();
    releaseCanvas = release;
    loadError.value = "";
  } catch (error) {
    release();
    throw error;
  } finally {
    lifetime.removeEventListener("abort", release);
  }
  signal?.throwIfAborted();
}

async function loadCanvas(nextCanvas: Canvas, directory: string, lifetime: AbortSignal, signal?: AbortSignal) {
  // 新建文件到确认名称之间，其他窗口也可能已保存。取得占用后再读内容和对应的版本。
  const snapshot = await useWorkspaceFiles(directory).readTextSnapshot(nextCanvas.id, { signal: lifetime });
  lifetime.throwIfAborted();
  checkCanvasDirectory(directory, signal);
  const key = draftKey(directory, nextCanvas.id);
  const draft = readDraft(key, snapshot);
  const data = draft && "nodes" in draft ? draft : parseCanvas(snapshot.text);
  // 旧画布可能保存了临时导出进度，重新打开时任务已不存在。
  for (const node of data.nodes) if (node.type === "remote-videoNode" && node.data) delete node.data.exportProgress;
  await props.beforeApply?.();
  lifetime.throwIfAborted();
  await props.flushSave();
  lifetime.throwIfAborted();
  checkCanvasDirectory(directory, signal);
  // 应用画布数据时暂时清空文件名，避免初始化触发自动保存。
  activeCanvasId.value = "";
  setNodes(data.nodes);
  // 命中宽度由画布统一配置，不使用旧文件中的覆盖值。
  setEdges(data.edges.map(({ interactionWidth, ...edge }) => edge));
  const view = restoredViewport(directory, nextCanvas.id) ?? data.viewport;
  if (viewportHelper.value.viewportInitialized) await setViewport(view);
  else {
    pendingViewport = view;
    viewport.value = view;
  }
  await nextTick();
  checkCanvasDirectory(directory, lifetime);
  boundCanvas.value = nextCanvas;
  activeCanvasId.value = nextCanvas.id;
  props.setRevision(snapshot, !!draft, draft && "operations" in draft ? draft : undefined);
  if (draft) try { sessionStorage.removeItem(key); } catch { /* 临时存储不可用。 */ }
}

async function switchCanvas(canvasId: string, signal?: AbortSignal) {
  const directory = getCanvasDirectory(signal);
  canvasListVisible.value = false;
  busy.value = true;
  try {
    if (props.activateCanvas) await props.activateCanvas(canvasId, signal);
    else await applyCanvas(canvasId, directory, signal);
    checkCanvasDirectory(directory, signal);
  } finally {
    if (props.directory === directory) busy.value = false;
  }
}

async function handleSwitchCanvas(canvasId: string) {
  const directory = props.directory;
  try {
    await switchCanvas(canvasId);
  } catch (err) {
    if (props.directory === directory) ElMessage.error(errorMessage(err, "切换画布失败"));
  }
}

async function removeCanvas(canvas: Canvas) {
  if (busy.value || editingId.value !== null || !props.directory) return;
  const directory = props.directory;
  const id = canvas.id;
  busy.value = true;
  canvasListVisible.value = false;
  try {
    const files = useWorkspaceFiles(directory);
    const nextCanvas = await findRemainingCanvas(files, id, treeController.signal);
    checkCanvasDirectory(directory, treeController.signal);
    if (!nextCanvas) {
      ElMessage.warning("项目里需要保留至少一个画布。你可以先新建一个，再删除这个画布。");
      return;
    }
    mergeCanvases([nextCanvas]);
    const confirmed = await ElMessageBox.confirm(`确定删除画布“${canvas.name}”吗？对应的“${id}”文件及仅由这个画布使用的素材也会删除，其他画布共用的素材会保留。删除后无法恢复。`, "删除画布", {
      type: "warning", confirmButtonText: "删除", cancelButtonText: "取消", closeOnClickModal: false,
    }).then(() => true, () => false);
    if (!confirmed) return;
    checkCanvasDirectory(directory);
    if (activeCanvasId.value === id) await applyCanvas(nextCanvas.id, directory);
    const readNodes = async (canvasId: string) => {
      const data = await files.readJson<{ toonflowCanvas?: boolean; nodes?: { id: string; data?: unknown }[] }>(canvasId);
      if (data?.toonflowCanvas !== true || !Array.isArray(data.nodes) || data.nodes.some(node => !node || typeof node.id !== "string")) {
        throw new Error(`无法确认画布“${canvasId}”的素材引用，已停止后续删除操作。`);
      }
      return [...data.nodes, ...getRetainedNodes(canvasId)];
    };
    let removedNodes: { id: string; data?: unknown }[] = [];
    await props.flushSave(async () => {
      checkCanvasDirectory(directory);
      if (canvas.id !== id || !canvases.value.includes(canvas)) throw new Error("画布已变更，请重新选择");
      removedNodes = await readNodes(id);
      if (!performFileAction) {
        await files.remove(id);
        checkCanvasDirectory(directory);
        canvases.value = canvases.value.filter(item => item !== canvas);
        await nextTick();
      }
    });
    // coordinator 自己进入保存临界区，必须在上一次 flush 完成后调用，避免重入保存队列。
    if (performFileAction) await performFileAction(directory, "delete", id);
    await props.flushSave(async () => {
      checkCanvasDirectory(directory);
      const retainedNodes = (await Promise.all((await listCanvases(directory, "", true)).canvases.map(canvas => readNodes(canvas.id)))).flat();
      const assetDirectories = getCanvasAssetDirectories(removedNodes, retainedNodes);
      checkCanvasDirectory(directory);
      const results = await Promise.allSettled(assetDirectories.map(path => files.remove(path, true).catch(error => {
        if (!axios.isAxiosError<{ data?: { code?: string } }>(error) || error.response?.data.data?.code !== "ENOENT") throw error;
      })));
      const failed = results.flatMap((result, index) => result.status === "rejected" ? [assetDirectories[index]] : []);
      if (failed.length) throw new Error(`画布已删除，但 ${failed.length} 个素材目录清理失败：${failed.join("、")}`);
    });
    if (props.directory === directory) ElMessage.success("画布已删除");
  } catch (err) {
    if (props.directory === directory) ElMessage.error(errorMessage(err, "删除画布失败"));
  } finally {
    if (props.directory === directory) busy.value = false;
  }
}

async function createCanvasFile(directory: string, name?: string, signal?: AbortSignal) {
  if (name !== undefined) name = normalizeCanvasName(name);
  const files = useWorkspaceFiles(directory);
  const flow = { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
  for (let number = 1; ; number++) {
    checkCanvasDirectory(directory, signal);
    const canvasName = name ?? `画布${number}`;
    const id = `${canvasName}.json`;
    try {
      await files.writeJson(id, { toonflowCanvas: true, ...flow }, true);
      return { id, name: canvasName };
    } catch (err) {
      if (name !== undefined || !axios.isAxiosError<{ data?: { code?: string } }>(err) || err.response?.status !== 409 || err.response.data.data?.code !== "EEXIST") throw err;
    }
  }
}

async function listCanvasEntries(directory: string, path = "", recursive = false, signal?: AbortSignal) {
  const files = useWorkspaceFiles(directory);
  const { entries, empty } = await files.list(path, signal);
  const folders: CanvasEntry[] = [];
  // ACT: 每次只读当前一层；完整查询仅由搜索、Agent 列举及文件操作显式触发。
  for (let index = 0; index < entries.length; index++) {
    checkCanvasDirectory(directory, signal);
    const entry = entries[index]!;
    if (entry.type !== "directory" || ["assets", ".agent", ".toonflowpresence"].includes(entry.name.toLowerCase())) continue;
    const folder: CanvasEntry = { ...entry };
    folders.push(folder);
    if (recursive) {
      const children = await files.list(entry.path, signal);
      folder.empty = children.empty;
      entries.push(...children.entries);
    }
  }
  return { entries, empty, folders: folders.sort((left, right) => left.path.localeCompare(right.path, "zh-CN", { numeric: true })) };
}

async function listCanvases(directory: string, path = "", recursive = false, signal?: AbortSignal) {
  const files = useWorkspaceFiles(directory);
  const { entries, folders, empty } = await listCanvasEntries(directory, path, recursive, signal);
  const loaded = await Promise.all(entries.filter(entry => entry.type === "file" && /\.json$/i.test(entry.name)).map(async entry => {
    if (!(await isCanvasFile(files, entry.path, signal))) return null;
    return { id: entry.path, name: entry.name.slice(0, -5) };
  }));
  return {
    canvases: loaded.filter(canvas => canvas !== null).sort((left, right) => left.name.localeCompare(right.name, "zh-CN", { numeric: true })),
    folders,
    empty,
  };
}

async function addCanvas(name?: string, signal?: AbortSignal): Promise<string> {
  const directory = getCanvasDirectory(signal);
  busy.value = true;
  try {
    const canvas = await createCanvasFile(directory, name, signal);
    checkCanvasDirectory(directory);
    canvases.value = [...canvases.value, canvas];
    signal?.throwIfAborted();
    await applyCanvas(canvas.id, directory, signal);
    canvasListVisible.value = false;
    return canvas.id;
  } finally {
    if (props.directory === directory) busy.value = false;
  }
}

async function handleAddCanvas() {
  if (pickerBusy.value || editingId.value !== null || folderDraft.value !== null || !props.directory) return;
  const directory = props.directory;
  busy.value = true;
  try {
    const canvas = await createCanvasFile(directory);
    checkCanvasDirectory(directory);
    canvases.value = [...canvases.value, canvas];
    searchQuery.value = "";
    newCanvasId.value = canvas.id;
    busy.value = false;
    await editCanvas(canvas);
  } catch (err) {
    if (props.directory === directory) ElMessage.error(errorMessage(err, "新增画布失败"));
  } finally {
    if (props.directory === directory) busy.value = false;
  }
}

async function editCanvas(canvas: { id: string; name: string }) {
  if (busy.value || editingId.value !== null) return;
  editingId.value = canvas.id;
  canvasName.value = canvas.name;
  renameError.value = "";
  await nextTick();
  nameInput.value?.focus();
  nameInput.value?.select();
}

async function startFolder() {
  if (pickerBusy.value || editingId.value !== null || folderDraft.value !== null) return;
  searchQuery.value = "";
  renameError.value = "";
  folderDraft.value = "新建文件夹";
  await nextTick();
  folderInput.value?.focus();
  folderInput.value?.select();
}

function cancelFolder() { if (!busy.value) folderDraft.value = null; }

function normalizeFolderName(name: string) {
  name = normalizeCanvasName(name, "文件夹");
  if (name.toLowerCase() === "assets") throw new Error("“assets”是保留的节点素材目录名称，请使用其他文件夹名称。");
  if (name.toLowerCase() === ".agent") throw new Error("“.agent”是保留的 Agent 数据目录名称，请使用其他文件夹名称。");
  return name;
}

async function saveFolder(event?: Event) {
  if (event instanceof KeyboardEvent && event.isComposing) return;
  if (folderDraft.value === null || busy.value || !props.directory) return;
  if (!folderDraft.value.trim()) { cancelFolder(); return; }
  const directory = props.directory;
  busy.value = true;
  renameError.value = "";
  try {
    const name = normalizeFolderName(folderDraft.value);
    await useWorkspaceFiles(directory).mkdir(name);
    checkCanvasDirectory(directory);
    folderDraft.value = null;
    await refreshTree();
  } catch (error) {
    if (directory === props.directory) renameError.value = errorMessage(error, "创建文件夹失败");
  } finally { if (directory === props.directory) busy.value = false; }
}

function openItemMenu(event: MouseEvent, entry: CanvasEntry) {
  event.preventDefault();
  if (pickerBusy.value || editingId.value !== null || folderDraft.value !== null || entry.draft) return;
  itemMenu.value?.handleClose();
  menuEntry.value = entry;
  moveVisible.value = false;
  const target = event.currentTarget as HTMLElement;
  const rect = event.type === "contextmenu" ? new DOMRect(event.clientX, event.clientY, 0, 0) : target.getBoundingClientRect();
  menuAnchor.value = { getBoundingClientRect: () => rect };
  void nextTick(() => itemMenu.value?.handleOpen());
}

function destinationDisabled(path: string) {
  const entry = menuEntry.value;
  return !entry || path === parentPath(entry.path) || (entry.type === "directory" && (path === entry.path || path.startsWith(`${entry.path}/`)));
}

async function relocateEntry(entry: CanvasEntry, target: string, directory: string) {
  checkCanvasDirectory(directory);
  if (!performFileAction) throw new Error("工作区文件管理尚未就绪");
  await performFileAction(directory, "move", entry.path, target, entry.type === "directory" ? "directory" : "canvas");
  checkCanvasDirectory(directory);
  await refreshTree();
}

async function moveEntry(path: string, createFolder = false) {
  const entry = menuEntry.value;
  const directory = props.directory;
  if (!entry || !directory || pickerBusy.value || destinationDisabled(path)) return;
  itemMenu.value?.handleClose();
  busy.value = true;
  renameError.value = "";
  try {
    if (createFolder) {
      await useWorkspaceFiles(directory).mkdir(path);
      checkCanvasDirectory(directory);
    }
    await relocateEntry(entry, `${path ? `${path}/` : ""}${entry.path.split("/").at(-1)}`, directory);
  } catch (error) {
    if (directory === props.directory) renameError.value = errorMessage(error, "移动失败");
  } finally { if (directory === props.directory) busy.value = false; }
}

async function createMoveFolder() {
  const directory = props.directory;
  itemMenu.value?.handleClose();
  try {
    const { value } = await ElMessageBox.prompt("新文件夹将创建在画布根目录", "新建文件夹", {
      inputValue: "新建文件夹", confirmButtonText: "创建并移动", cancelButtonText: "取消",
      inputValidator: name => { try { normalizeFolderName(name); return true; } catch (error) { return (error as Error).message; } },
    });
    if (directory !== props.directory) return;
    await moveEntry(normalizeFolderName(value), true);
  } catch (error) { if (error !== "cancel" && error !== "close") ElMessage.error(errorMessage(error, "创建文件夹失败")); }
}

async function handleItemCommand(command: string) {
  const entry = menuEntry.value;
  const directory = props.directory;
  if (!entry || !directory || pickerBusy.value) return;
  if (command === "move") { moveVisible.value = true; return; }
  itemMenu.value?.handleClose();
  if (entry.type === "file") {
    const canvas = canvases.value.find(canvas => canvas.id === entry.path);
    if (canvas) {
      if (command === "rename") await editCanvas(canvas);
      else if (command === "delete") await removeCanvas(canvas);
    }
    return;
  }
  busy.value = true;
  renameError.value = "";
  try {
    if (command === "rename") {
      const { value } = await ElMessageBox.prompt("文件夹名称", "重命名", {
        inputValue: entry.name, confirmButtonText: "保存", cancelButtonText: "取消",
        inputValidator: name => { try { normalizeFolderName(name); return true; } catch (error) { return (error as Error).message; } },
      });
      const name = normalizeFolderName(value);
      if (name !== entry.name) await relocateEntry(entry, `${parentPath(entry.path) ? `${parentPath(entry.path)}/` : ""}${name}`, directory);
    } else if (command === "delete") {
      await ElMessageBox.confirm(`确定删除文件夹“${entry.name}”？`, "删除文件夹", { type: "warning", confirmButtonText: "删除", cancelButtonText: "取消" });
      checkCanvasDirectory(directory);
      // 只删除真实空目录；隐藏文件和普通文档也应阻止删除，不能依据过滤后的画布树递归删除。
      await useWorkspaceFiles(directory).remove(entry.path);
      checkCanvasDirectory(directory);
      await refreshTree();
    }
  } catch (error) {
    if (directory === props.directory && error !== "cancel" && error !== "close") renameError.value = errorMessage(error, "文件夹操作失败");
  } finally { if (directory === props.directory) busy.value = false; }
}

async function finishEdit() {
  if (busy.value) return;
  editingId.value = null;
  renameError.value = "";
  const createdId = newCanvasId.value;
  newCanvasId.value = null;
  if (createdId) await handleSwitchCanvas(createdId);
}

function normalizeCanvasName(name: string, label = "画布") {
  name = name.trim();
  if (!name || name.length > 120 || /[<>:"/\\|?*\x00-\x1f]/.test(name) || /[. ]$/.test(name)
    || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) {
    throw new Error(label === "文件夹" ? "文件夹名称不是有效文件名" : "画布名称不是有效文件名");
  }
  return name;
}

async function renameCanvasFile(id: string, name: string, directory: string, signal?: AbortSignal) {
  checkCanvasDirectory(directory, signal);
  const canvas = canvases.value.find(item => item.id === id);
  if (!canvas) throw new Error("画布不存在，请重新获取画布列表");
  name = normalizeCanvasName(name);
  if (name === canvas.name) return;
  const target = `${id.slice(0, id.lastIndexOf("/") + 1)}${name}.json`;
  if (performFileAction) {
    await performFileAction(directory, "rename", id, target);
    checkCanvasDirectory(directory, signal);
    return;
  }
  await props.flushSave(async () => {
    checkCanvasDirectory(directory, signal);
    await renameWithCanvasLocks(directory, id, target, () => useWorkspaceFiles(directory).rename(id, target));
    checkCanvasDirectory(directory);
    // 文件已改名时先更新保存路径，再响应取消，避免自动保存重新创建旧文件。
    if (activeCanvasId.value === id) activeCanvasId.value = target;
    if (newCanvasId.value === id) newCanvasId.value = target;
    if (editingId.value === id) editingId.value = target;
    Object.assign(canvas, { id: target, name });
    canvases.value = [...canvases.value];
    signal?.throwIfAborted();
  });
  checkCanvasDirectory(directory, signal);
}

function syncCanvasPath(previous: string, target: string) {
  if (activeCanvasId.value === previous) activeCanvasId.value = target;
  if (newCanvasId.value === previous) newCanvasId.value = target;
  if (editingId.value === previous) editingId.value = target;
}

async function renameCanvas(canvasId: string, name: string, signal?: AbortSignal) {
  const directory = getCanvasDirectory(signal);
  busy.value = true;
  try {
    await renameCanvasFile(canvasId, name, directory, signal);
  } finally {
    if (props.directory === directory) busy.value = false;
  }
}

async function saveCanvas(event?: Event) {
  if (event instanceof KeyboardEvent && event.isComposing) return;
  const id = editingId.value;
  if (busy.value || !props.directory || id === null) return;
  const directory = props.directory;
  const canvas = canvases.value.find(item => item.id === id);
  if (!canvasName.value.trim() || canvasName.value.trim() === canvas?.name) {
    await finishEdit();
    return;
  }
  busy.value = true;
  renameError.value = "";
  try {
    await renameCanvasFile(id, canvasName.value, directory);
    busy.value = false;
    await finishEdit();
  } catch (err) {
    if (props.directory === directory) {
      renameError.value = errorMessage(err, "重命名画布失败");
      canvasListVisible.value = true;
    }
  } finally {
    if (props.directory === directory) busy.value = false;
  }
}

defineExpose({ getCanvases, peekCanvases, initialized, addCanvas, switchCanvas, renameCanvas, syncCanvasPath, loadError });
</script>

<style lang="scss" scoped>
.canvasMenuPanel.vue-flow__panel {
  left: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  // 面板切换按钮排在这一行里，不再占用顶部正中；这一行最多占到左半边，右半边留给余额。
  max-width: calc(50% - 21px);

  // 没有标题栏时，左上角还有工作区的退出和设置按钮，这一行排在它右边。
  .afterWorkspaceMenu { margin-left: 76px; }
}

.balanceMenuPanel.vue-flow__panel {
  max-width: calc(50% - 90px);

  // 余额浮在画布上时，底色和边框与画布上的其他悬浮卡片一致；横向滚动区域会把外阴影裁成矩形，不加阴影。
  :deep(.providerBalances .balanceItem) {
    background: color-mix(in srgb, var(--el-bg-color-overlay) 70%, transparent);
    border-color: var(--el-border-color-light);
    backdrop-filter: blur(6px);

    &:hover { background: var(--el-fill-color-light); }
  }
}

@container canvasWorkspace (max-width: 1040px) {
  .balanceMenuPanel.vue-flow__panel {
    top: 50px;
    max-width: calc(100% - 30px);
  }

  // 余额换到下一行后，这一行只需给右上角的搜索或 Agent 按钮留出位置。
  .canvasMenuPanel.vue-flow__panel { max-width: calc(100% - 76px); }
}

.canvasPicker {
  .iconButton { width: 28px; height: 28px; padding: 0; margin: 0; }

  .pickerToolbar {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-bottom: 8px;
    .el-input { flex: 1; min-width: 0; }
    .iconButton { flex-shrink: 0; }
  }

  .canvasTree {
    background: transparent;
    :deep(.el-tree-node__content) { height: 36px; border-radius: var(--el-border-radius-base); }
    :deep(.el-tree-node__expand-icon) { padding: 6px; }

    .canvasEntry {
      display: flex;
      align-items: center;
      gap: 8px;
      flex: 1;
      min-width: 0;
      height: 100%;
      padding-right: 4px;

      .folderIcon, .canvasIcon { flex-shrink: 0; color: var(--el-text-color-secondary); }
      .entryName { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
      .taskNotice { color: var(--el-color-primary); font-size: 12px; &:empty { display: none; } }
      .nameEditor { flex: 1; min-width: 0; }
      .selectedIcon { flex-shrink: 0; color: var(--el-color-primary); }
      .moreButton { width: 24px; height: 24px; padding: 0; margin: 0; flex-shrink: 0; opacity: 0; }

      &:hover, &:focus-within { .moreButton { opacity: 1; } }
      @media (hover: none), (any-pointer: coarse) { .moreButton { width: 32px; height: 32px; opacity: 1; } }
    }
  }
}

.moveTrigger {
  display: flex;
  align-items: center;
  width: 100%;
  .moveLabel { flex: 1; min-width: 132px; }
}

:global(.canvasActionMenu .deleteAction) { color: var(--el-color-danger); }

.moveDestinations {
  .el-button {
    display: flex;
    justify-content: flex-start;
    width: 100%;
    margin: 0;
    padding: 8px;
    font-weight: normal;
    :deep(> span) {
      display: block;
      text-align: left;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }
}

.menuExtension {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
}

.canvasMenu {
  min-width: 0;

  .menuContent {
    display: flex;
    align-items: center;
    gap: 2px;

    .el-divider { margin: 0 3px; }

    .sharedProject {
      padding-inline: 4px;
      max-width: 180px;
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
      font-size: 13px;
      span { margin-inline-end: 5px; color: var(--el-color-primary); font-size: 12px; }
    }

    .workspaceNameInput {
      width: auto;
      height: 28px;
      min-width: 2em;
      max-width: 180px;
      font-size: 13px;

      &::after {
        content: var(--workspaceName);
        padding: 0 7px;
        white-space: pre;
        visibility: hidden;
      }

      :deep(.el-input__wrapper) {
        position: absolute;
        inset: 0;
        background: transparent;
        box-shadow: none;
      }

      :deep(.el-input__inner) {
        font-family: inherit;
        font-weight: inherit;
        letter-spacing: inherit;
      }
    }

    .canvasTrigger {
      min-width: 0;
      height: 28px;
      padding: 0 3px;
      font-family: inherit;
      font-size: 13px;
      :deep(> span) { display: flex; align-items: center; gap: 4px; min-width: 0; }
      span { min-width: 0; max-width: 160px; overflow: hidden; text-overflow: ellipsis; }
    }

  }
}

</style>
