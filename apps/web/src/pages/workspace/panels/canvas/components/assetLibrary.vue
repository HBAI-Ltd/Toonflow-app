<template>
  <assetBrowser v-if="visible && expanded" v-model:folder="folder" v-model:searchQuery="searchQuery" v-model:newFolderName="newFolderName" :entries="entries" :loading="loading" :uploading="uploading" :newFolderParent="newFolderParent" :folderSaving="folderSaving" :mediaKind="mediaKind" :assetUrl="assetUrl" :accept="accept" :selectionOrder="selectionOrder" :canSelect="canSelect" :selecting="selecting" :expandedFolders="expandedFolders" @select="emit('select', $event)" @upload="fileInput?.click()" @startFolder="startFolder" @addRemote="openRemote" @saveFolder="saveFolder" @cancelFolder="cancelFolder" @preview="openPreview" @menu="openItemMenu" @drag="dragAsset" @expandFolder="expandFolder" @collapseFolder="collapseFolder" />
  <el-card v-else-if="visible" class="assetLibrary" shadow="never" :bodyStyle="{ padding: '8px' }" role="region" aria-label="素材库" @dblclick.stop>
    <div class="libraryToolbar">
      <el-input v-model="searchQuery" class="searchInput" :prefixIcon="IconSearch" placeholder="搜索素材" aria-label="搜索素材" clearable @keydown.esc.stop="searchQuery = ''" />
      <el-button class="toolbarButton" text :icon="IconUpload" title="本地上传" aria-label="本地上传" :loading="uploading" :disabled="loading || newFolderParent !== undefined" @click="fileInput?.click()" />
      <el-button class="toolbarButton" text :icon="IconFolderPlus" title="新建文件夹" aria-label="新建文件夹" :disabled="newFolderParent !== undefined" @click="startFolder" />
      <el-button class="toolbarButton" text :icon="IconCloudPlus" title="添加远端文件夹" aria-label="添加远端文件夹" :disabled="newFolderParent !== undefined" @click="openRemote" />
      <el-button class="toolbarButton" text :icon="IconX" title="关闭素材库" aria-label="关闭素材库" @click="visible = false" />
    </div>
    <el-scrollbar class="libraryScroll" maxHeight="min(440px, calc(100dvh - 198px))">
      <el-tree ref="assetTree" class="assetTree" :data="displayEntries" nodeKey="path" :props="{ label: 'name', class: (data: TreeNodeData) => ({ picked: pickedPaths.has(data.path) }) }" :icon="IconChevronRight" :currentNodeKey="folder === '.' ? undefined : folder" :filterNodeMethod="filterEntry" :defaultExpandAll="generalSettings.assetFoldersExpanded" :defaultExpandedKeys="expandedFolders" :autoExpandParent="false" highlightCurrent :emptyText="loading ? '' : searchQuery.trim() ? '没有找到匹配的素材' : '暂无素材'" @nodeClick="clickEntry" @nodeExpand="(entry: AssetEntry) => expandFolder(entry.path)" @nodeCollapse="(entry: AssetEntry) => collapseFolder(entry.path)">
        <template #default="{ data, node }">
          <div class="assetEntry" :title="data.error ? data.name + '：' + data.error : data.name" :draggable="data.type === 'file'" @dragstart.stop="dragAsset($event, data)" @dblclick.stop="openPreview(data)" @contextmenu="openItemMenu($event, data)">
            <span v-if="data.type === 'directory'" class="fileIcon">
              <component :is="node.expanded && !node.isLeaf ? IconFolderOpen : IconFolder" :size="18" aria-hidden="true" />
              <component :is="data.error ? IconCloudOff : IconCloud" v-if="data.remote" class="remoteBadge" :class="{ unavailable: data.error }" :size="11" role="img" :aria-label="data.error ? '远端文件夹无法访问' : '远端文件夹'" />
            </span>
            <mentionThumbnail v-else-if="mediaKind(data) === 'image'" class="assetThumbnail" :thumbnail="{ url: data.path, mimeType: getMediaMimeType({ name: data.path, type: '' }) }" globalAsset @click.exact.stop="openPreview(data)"><icon-photo :size="18" /></mentionThumbnail>
            <mentionThumbnail v-else-if="mediaKind(data) === 'video'" class="assetThumbnail" :thumbnail="{ url: data.path, mimeType: mentionAssetType(data.path).mimeType }" globalAsset @click.exact.stop="openPreview(data)"><icon-video :size="18" /></mentionThumbnail>
            <span v-else class="fileIcon">
              <icon-music v-if="mediaKind(data) === 'audio'" :size="18" />
              <icon-file v-else :size="18" />
            </span>
            <el-input v-if="data.draft" ref="folderInput" v-model="newFolderName" class="folderNameInput" size="small" aria-label="文件夹名称" :disabled="folderSaving" @click.stop @keydown.stop @keydown.enter.prevent="saveFolder" @keydown.esc.prevent="cancelFolder" @blur="saveFolder" />
            <span v-else class="assetName">{{ data.name }}</span>
            <el-button v-if="mediaKind(data)" class="moreButton" text :icon="IconEye" :aria-label="'预览 ' + data.name" title="预览（也可双击素材）" @click.stop="openPreview(data)" />
            <el-button v-if="!data.draft" class="moreButton" text :icon="IconDots" :aria-label="'更多 ' + data.name" title="更多" @click.stop="openItemMenu($event, data)" />
          </div>
        </template>
      </el-tree>
    </el-scrollbar>
    <div v-if="previewAsset?.kind === 'audio'" class="audioPreview">
      <div class="audioHeader">
        <span :title="previewAsset.name">{{ previewAsset.name }}</span>
        <el-button text :icon="IconX" aria-label="关闭音频预览" @click="previewAsset = undefined" />
      </div>
      <el-alert v-if="previewError" :title="previewError" type="error" :closable="false" showIcon />
      <audio v-else :src="mediaSrc" :aria-label="previewAsset.name" controls preload="auto" @loadeddata="handleLoaded" @error="handleError" />
      <p v-if="preparing" role="status">正在生成兼容预览…</p>
    </div>
  </el-card>

  <input ref="fileInput" type="file" multiple hidden aria-label="选择本地素材" :disabled="uploading" @change="uploadFiles" />
  <assetMenu v-if="visible" ref="assetMenuRef" :entries="entries" :insert="canSelect ? undefined : insertCanvasAsset" @changed="refreshAssets" />

  <el-image-viewer v-if="previewAsset?.kind === 'image'" :urlList="[mediaSrc]" teleported @error="handleError" @close="previewAsset = undefined" />

  <el-dialog :modelValue="previewAsset?.kind === 'video'" :title="previewAsset?.name" width="min(800px, calc(100vw - 32px))" alignCenter appendToBody destroyOnClose @update:modelValue="previewAsset = undefined">
    <videoPlayer v-if="previewAsset?.kind === 'video'" :src="previewAsset.url" :label="previewAsset.name" />
  </el-dialog>

  <el-dialog v-if="expanded" :modelValue="previewAsset?.kind === 'audio'" :title="previewAsset?.name" width="min(560px, calc(100vw - 32px))" alignCenter appendToBody destroyOnClose @update:modelValue="previewAsset = undefined">
    <div v-if="previewAsset?.kind === 'audio'" class="assetPreview">
      <el-alert v-if="previewError" :title="previewError" type="error" :closable="false" showIcon />
      <audio v-else class="previewAudio" :src="mediaSrc" :aria-label="previewAsset.name" controls preload="auto" @loadeddata="handleLoaded" @error="handleError" />
      <p v-if="preparing" role="status">正在生成兼容预览…</p>
    </div>
  </el-dialog>

  <el-dialog v-model="saveVisible" title="保存到素材库" width="460px" alignCenter appendToBody destroyOnClose :closeOnClickModal="false" @opened="assetNameInput?.select()">
    <el-form class="saveForm" labelPosition="top" @submit.prevent="saveAsset">
      <el-form-item v-if="!batchOutputs.length" :label="choosingFolder ? '文件夹名称' : '素材名称'">
        <el-input ref="assetNameInput" v-model="assetName" :aria-label="choosingFolder ? '文件夹名称' : '素材名称'" :placeholder="choosingFolder ? '' : '输入完整文件名'" :disabled="saving" @keydown.enter.prevent="saveAsset" />
      </el-form-item>
      <el-form-item v-if="outputs.length > 1" label="节点输出">
        <el-select v-model="selectedOutput" aria-label="节点输出" :disabled="saving">
          <el-option v-for="(item, index) in outputs" :key="index" :label="item.label" :value="index" />
        </el-select>
      </el-form-item>
      <div class="saveLocation">
        <div class="locationHeader">
          <span>保存位置</span>
          <el-button text :icon="IconFolderPlus" :disabled="saving || saveFolderName !== undefined" @click="startSaveFolder">新建文件夹</el-button>
        </div>
        <div class="locationPath" :title="saveLocationLabel">{{ saveLocationLabel }}</div>
        <el-scrollbar class="saveFolderScroll" maxHeight="220px">
          <el-tree class="saveFolderTree" :data="folders" nodeKey="path" :props="{ label: 'name' }" :icon="IconChevronRight" :currentNodeKey="saveDirectory" :expandOnClickNode="false" :defaultExpandAll="generalSettings.assetFoldersExpanded" :defaultExpandedKeys="saveExpandedKeys" highlightCurrent @nodeClick="(entry: AssetEntry) => { if (!saving && saveFolderName === undefined) saveDirectory = entry.path; }">
            <template #default="{ data, node }">
              <span class="saveFolderEntry">
                <span class="folderIcon">
                  <component :is="node.expanded && !node.isLeaf ? IconFolderOpen : IconFolder" :size="18" aria-hidden="true" />
                  <component :is="data.error ? IconCloudOff : IconCloud" v-if="data.remote" class="remoteBadge" :class="{ unavailable: data.error }" :size="11" role="img" :aria-label="data.error ? '远端文件夹无法访问' : '远端文件夹'" />
                </span>
                <span class="folderName">{{ data.name }}</span>
              </span>
            </template>
          </el-tree>
        </el-scrollbar>
        <div v-if="saveFolderName !== undefined" class="createFolderRow">
          <el-input ref="saveFolderInput" v-model="saveFolderName" aria-label="新文件夹名称" :disabled="folderSaving" @keydown.enter.prevent="createFolder" @keydown.esc.stop="saveFolderName = undefined" />
          <el-button :loading="folderSaving" :disabled="!saveFolderName.trim()" @click="createFolder">创建</el-button>
          <el-button text :disabled="folderSaving" @click="saveFolderName = undefined">取消</el-button>
        </div>
      </div>
    </el-form>
    <template #footer>
      <el-button :disabled="saving" @click="saveVisible = false">取消</el-button>
      <el-button type="primary" :loading="saving" :disabled="(!batchOutputs.length && (!assetName.trim() || /[\\/]/.test(assetName))) || saveFolderName !== undefined" @click="saveAsset">保存</el-button>
    </template>
  </el-dialog>

  <el-dialog v-model="remoteVisible" title="添加远端文件夹" width="460px" alignCenter appendToBody destroyOnClose :closeOnClickModal="false">
    <el-form labelPosition="top" @submit.prevent="addRemote">
      <el-form-item label="名称">
        <el-input v-model="remoteName" aria-label="远端文件夹名称" :disabled="remoteSaving" />
      </el-form-item>
      <el-form-item label="路径">
        <el-input v-model="remotePath" aria-label="远端文件夹路径" placeholder="\\nas\share 或 /mnt/nas" :disabled="remoteSaving" @keydown.enter.prevent="addRemote" />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button :disabled="remoteSaving" @click="remoteVisible = false">取消</el-button>
      <el-button type="primary" :loading="remoteSaving" :disabled="!remoteName.trim() || !remotePath.trim()" @click="addRemote">添加</el-button>
    </template>
  </el-dialog>
</template>

<script lang="ts">
import { onPageEvent, pageStream } from "@/lib/pageEvents";

// ACT: 素材库是全局的，各项目、各画布打开的素材库共用页面公共事件流的 assets 频道，断线重连由事件流负责。
const assetListeners = new Set<() => void>();
let stopAssetEvents: (() => void) | undefined;

function watchAssetChanges(listener: () => void) {
  assetListeners.add(listener);
  if (!stopAssetEvents) {
    const notify = () => { for (const item of assetListeners) item(); };
    // 断线期间的改动收不到通知，连上新的事件流后补读一次。
    let connected = !!pageStream.value;
    const stops = [onPageEvent("assets", notify), onPageEvent("ready", () => {
      if (connected) notify();
      connected = true;
    })];
    stopAssetEvents = () => { for (const stop of stops) stop(); };
  }
  return () => {
    assetListeners.delete(listener);
    if (assetListeners.size) return;
    stopAssetEvents?.();
    stopAssetEvents = undefined;
  };
}
</script>

<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import axios from "axios";
import { t } from "@toonflow/i18n/vue";
import { ElMessage, ElTree, type InputInstance, type RenderContentContext, type TreeNodeData } from "element-plus";
import { IconChevronRight, IconCloud, IconCloudOff, IconCloudPlus, IconDots, IconEye, IconFile, IconFolder, IconFolderOpen, IconFolderPlus, IconMusic, IconPhoto, IconSearch, IconUpload, IconVideo, IconX } from "@tabler/icons-vue";
import type { NodeOutput } from "@toonflow/nodes-scaffold/values";
import { mentionAssetType } from "@toonflow/contracts/agent/mentionSources";
import mentionThumbnail from "@/components/agent/mentionThumbnail.vue";
import videoPlayer from "@/components/videoPlayer.vue";
import { startAssetDrag } from "../canvasDrop";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { generalSettings } from "@/stores/settings";
import assetMenu from "./assetMenu.vue";
import assetBrowser from "./assetBrowser.vue";
import { useMediaPreview } from "@toonflow/node-shared/mediaPreview";
import { getMediaMimeType } from "@toonflow/node-shared/mediaTypes";

type AssetEntry = { name: string; path: string; type: "file" | "directory"; children?: AssetEntry[]; draft?: boolean; remote?: boolean; error?: string };
type AssetOutput = { label: string; output: NodeOutput };

const props = defineProps<{ directory?: string; expanded?: boolean; accept?: string; selectionOrder?: Map<string, number>; canSelect?: (entry: AssetEntry) => boolean; selecting?: boolean }>();
const emit = defineEmits<{ select: [entry: AssetEntry] }>();
const visible = defineModel<boolean>({ default: false });
const saveVisible = ref(false);
const saving = ref(false);
const entries = ref<AssetEntry[]>([]);
const loading = ref(false);
const uploading = ref(false);
const fileInput = ref<HTMLInputElement>();
const folder = ref(".");
const assetName = ref("");
const assetNameInput = ref<InputInstance>();
const saveDirectory = ref(".");
const saveFolderName = ref<string>();
const saveFolderInput = ref<InputInstance>();
const saveLocationLabel = computed(() => saveDirectory.value === "." ? "素材库" : `素材库 / ${saveDirectory.value.split("/").join(" / ")}`);
const saveExpandedKeys = computed(() => [saveDirectory.value]);
const expandedFolders = ref<string[]>([]);
const searchQuery = ref("");
const assetTree = ref<InstanceType<typeof ElTree>>();
const pickedPaths = shallowRef(new Set<string>());
let pickAnchor: string | undefined;
const folderInput = ref<InputInstance>();
const newFolderParent = ref<string>();
const newFolderName = ref("");
const folderSaving = ref(false);
const assetMenuRef = ref<InstanceType<typeof assetMenu>>();
const insertCanvasAsset = inject<((path: string) => Promise<void>) | undefined>("insertCanvasAsset", undefined);
const previewAsset = ref<{ name: string; url: string; kind: "image" | "audio" | "video" }>();
const { src: mediaSrc, preparing, error: previewError, handleError, handleLoaded } = useMediaPreview(() => previewAsset.value?.url, () => previewAsset.value?.kind ?? "image");
watch(previewError, error => { if (error && previewAsset.value?.kind === "image") ElMessage.error(error); });
let loadRequest = 0;
let stopAssetEvents: (() => void) | undefined;
let reloadTimer: ReturnType<typeof setTimeout> | undefined;
onBeforeUnmount(() => {
  loadRequest++;
  closeAssetEvents();
});

function assetUrl(path: string) {
  return `/api/assets/read?path=${encodeURIComponent(path)}`;
}

function mediaKind(entry: AssetEntry) {
  if (entry.type !== "file" || entry.draft) return;
  const mimeType = getMediaMimeType({ name: entry.name, type: "" });
  if (mimeType === "audio/pcm") return;
  const kind = mimeType.split("/")[0];
  if (kind === "image" || kind === "video" || kind === "audio") return kind;
}

function openPreview(entry: AssetEntry) {
  const kind = mediaKind(entry);
  if (!kind) return;
  previewError.value = "";
  previewAsset.value = { name: entry.name, url: assetUrl(entry.path), kind };
}

function openItemMenu(event: MouseEvent, entry: AssetEntry) {
  if (entry.draft) return;
  event.preventDefault();
  event.stopPropagation();
  assetMenuRef.value?.openMenu(event, entry);
}

async function refreshAssets(path?: string, target?: string) {
  if (path && (folder.value === path || folder.value.startsWith(path + "/"))) {
    folder.value = target ? target + folder.value.slice(path.length) : ".";
  }
  if (path) {
    expandedFolders.value = expandedFolders.value.flatMap(key => key !== path && !key.startsWith(path + "/") ? [key] : target ? [target + key.slice(path.length)] : []);
  }
  try { await loadEntries(); } catch (error) { showError(error); }
}

// 树数据刷新后会重建节点，展开状态由这里保存；自身及父级一并记录，收起只移除自身。
function expandFolder(path: string) {
  const parts = path === "." ? [] : path.split("/");
  expandedFolders.value = [...new Set([...expandedFolders.value, ...parts.map((_name, index) => parts.slice(0, index + 1).join("/"))])];
}

function collapseFolder(path: string) {
  expandedFolders.value = expandedFolders.value.filter(key => key !== path);
}
const displayEntries = computed(() => {
  function withDraft(items: AssetEntry[], parent: string): AssetEntry[] {
    const children = items.map(item => item.children ? { ...item, children: withDraft(item.children, item.path) } : item);
    if (newFolderParent.value === parent) children.push({ name: "新建文件夹", path: `${parent}/:newFolder`, type: "directory", draft: true });
    return children;
  }
  return newFolderParent.value === undefined ? entries.value : withDraft(entries.value, ".");
});

function filterEntry(query: string, entry: TreeNodeData) {
  return !!entry.draft || entry.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
}

watch(searchQuery, query => assetTree.value?.filter(query));

async function startFolder() {
  searchQuery.value = "";
  expandFolder(folder.value);
  newFolderParent.value = folder.value;
  newFolderName.value = "新建文件夹";
  await nextTick();
  await nextTick();
  folderInput.value?.select();
}

function cancelFolder() {
  newFolderParent.value = undefined;
}

async function saveFolder() {
  if (newFolderParent.value === undefined || folderSaving.value) return;
  const name = newFolderName.value.trim();
  if (!name) return cancelFolder();
  const parent = newFolderParent.value;
  folderSaving.value = true;
  try {
    await createAssetFolder(parent, name);
    cancelFolder();
    await loadEntries();
  } catch (error) {
    showError(error);
    await nextTick();
    folderInput.value?.focus();
  } finally {
    folderSaving.value = false;
  }
}

const outputs = ref<AssetOutput[]>([]);
const batchOutputs = shallowRef<AssetOutput[]>([]);
const selectedOutput = ref(0);
let sourceDirectory: string | undefined;
// 只选位置和命名（如白模预演导出整包）：沿用保存对话框，确认时只交回素材库内路径，由调用方写入；关闭对话框交回 undefined。
const choosingFolder = ref(false);
let folderChoice: ((path?: string) => void) | undefined;
watch(saveVisible, open => {
  if (open) return;
  folderChoice?.();
  folderChoice = undefined;
});
const folders = computed(() => directoryEntries(entries.value));
const extension = computed(() => outputExtension(outputs.value[selectedOutput.value]?.output));

function outputExtension(output?: NodeOutput) {
  if (!output) return "";
  if (typeof output.value !== "object") return output.dataType === "STRING" ? ".txt" : ".json";
  return output.value.url.match(/\.[^./\\]+$/)?.[0] ?? "";
}

function directoryEntries(items: AssetEntry[]): AssetEntry[] {
  return items.filter(item => item.type === "directory").map(item => ({ ...item, children: directoryEntries(item.children ?? []) }));
}

function findEntry(items: AssetEntry[], path: string): AssetEntry | undefined {
  for (const item of items) {
    if (item.path === path) return item;
    if (path.startsWith(item.path + "/")) return findEntry(item.children ?? [], path);
  }
}

async function loadEntries(silent = false) {
  const request = ++loadRequest;
  // 此刻发出的请求已经包含之前通知过的改动，不必再为它们补读。
  clearTimeout(reloadTimer);
  if (!silent) loading.value = true;
  try {
    const { data } = await axios.get<{ data: { entries: AssetEntry[] } }>("/api/assets/list");
    if (request !== loadRequest) return;
    entries.value = data.data.entries;
    await nextTick();
    if (request === loadRequest) assetTree.value?.filter(searchQuery.value);
  } catch (error) {
    if (request === loadRequest) throw error;
  } finally {
    if (request === loadRequest) loading.value = false;
  }
}

// 其他设备或页面改动素材库后由服务端通知，这里不显示加载状态地重新读取列表；连续的通知合并成一次。
function scheduleReload() {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => {
    // 正在加载或命名新文件夹时先不打断，结束后再读。
    if (loading.value || newFolderParent.value !== undefined) return scheduleReload();
    loadEntries(true).catch(() => {});
  }, 300);
}

function closeAssetEvents() {
  clearTimeout(reloadTimer);
  stopAssetEvents?.();
  stopAssetEvents = undefined;
}

function showError(error: unknown, name?: string) {
  const message = axios.isAxiosError<{ message: string }>(error) ? error.response?.data.message || error.message : (error as Error).message;
  ElMessage.error(name ? `${name}：${message}` : message);
}

async function uploadFiles(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  input.value = "";
  if (!files.length || uploading.value) return;
  const directory = folder.value;
  let uploaded = 0;
  uploading.value = true;
  try {
    for (const file of files) {
      try {
        if (file.size > 100 * 1024 * 1024) throw new Error("素材文件不能超过 100 MB");
        const path = directory === "." ? file.name : `${directory}/${file.name}`;
        await axios.put("/api/assets/save", file, { params: { path }, headers: { "Content-Type": "application/octet-stream" } });
        uploaded++;
      } catch (error) {
        showError(error, file.name);
      }
    }
    if (uploaded) {
      ElMessage.success(t`已上传 ${uploaded} 个素材`);
      await refreshAssets();
    }
  } finally {
    uploading.value = false;
  }
}

watch(visible, opened => {
  closeAssetEvents();
  if (opened) {
    loadEntries().catch(showError);
    stopAssetEvents = watchAssetChanges(scheduleReload);
  } else {
    cancelFolder();
    previewAsset.value = undefined;
    expandedFolders.value = [];
    pickedPaths.value = new Set();
  }
}, { immediate: true });

function selectFolder(entry: AssetEntry) {
  if (entry.draft) return;
  const path = entry.type === "directory" ? entry.path : entry.path.split("/").slice(0, -1).join("/") || ".";
  folder.value = folder.value === path ? "." : path;
}

// 多选文件：Ctrl/⌘ 点击增减，Shift 点击按树中可见顺序连选；拖动已选文件时一起拖到画布。
function clickEntry(entry: AssetEntry, _node: unknown, _instance: unknown, event: MouseEvent) {
  const toggle = event.ctrlKey || event.metaKey;
  if (entry.type !== "file") return selectFolder(entry);
  if (!toggle && !event.shiftKey) {
    pickedPaths.value = new Set([entry.path]);
    pickAnchor = entry.path;
    return selectFolder(entry);
  }
  if (event.shiftKey) {
    const files = visibleFiles();
    const from = files.indexOf(pickAnchor ?? entry.path);
    const to = files.indexOf(entry.path);
    const range = from < 0 ? [entry.path] : files.slice(Math.min(from, to), Math.max(from, to) + 1);
    pickedPaths.value = new Set(toggle ? [...pickedPaths.value, ...range] : range);
    return;
  }
  const picked = new Set(pickedPaths.value);
  if (!picked.delete(entry.path)) picked.add(entry.path);
  pickedPaths.value = picked;
  pickAnchor = entry.path;
}

// 收起的文件夹与被搜索过滤掉的文件不算可见，连选和拖动都只取可见文件。
function visibleFiles() {
  const paths: string[] = [];
  function collect(nodes: RenderContentContext["node"][]) {
    for (const node of nodes) {
      if (!node.visible) continue;
      if (node.data.type === "file") paths.push(node.data.path);
      else if (node.expanded) collect(node.childNodes);
    }
  }
  collect(assetTree.value?.root.childNodes ?? []);
  return paths;
}

function dragAsset(event: DragEvent, entry: AssetEntry) {
  if (entry.type !== "file") return;
  const paths = pickedPaths.value.has(entry.path) ? visibleFiles().filter(path => pickedPaths.value.has(path)) : [];
  startAssetDrag(event, paths.length ? paths : [entry.path]);
}

async function startSaveFolder() {
  saveFolderName.value = "新建文件夹";
  await nextTick();
  saveFolderInput.value?.select();
}

async function createFolder() {
  const name = saveFolderName.value?.trim();
  if (!name || folderSaving.value) return;
  folderSaving.value = true;
  try {
    const path = await createAssetFolder(saveDirectory.value, name);
    await loadEntries();
    saveDirectory.value = path;
    saveFolderName.value = undefined;
  } catch (error) {
    showError(error);
  } finally {
    folderSaving.value = false;
  }
}

const remoteVisible = ref(false);
const remoteSaving = ref(false);
const remoteName = ref("");
const remotePath = ref("");

function openRemote() {
  remoteName.value = "";
  remotePath.value = "";
  remoteVisible.value = true;
}

async function addRemote() {
  const name = remoteName.value.trim();
  const path = remotePath.value.trim();
  if (!name || !path || remoteSaving.value) return;
  remoteSaving.value = true;
  try {
    await axios.post("/api/assets/remotes/add", { name, path }, { headers: { "x-toonflow-workspace": "1" } });
    remoteVisible.value = false;
    await refreshAssets();
  } catch (error) {
    showError(error);
  } finally {
    remoteSaving.value = false;
  }
}

async function createAssetFolder(parent: string, name: string) {
  if (/[\\/]/.test(name)) throw new Error("文件夹名称不能包含斜杠");
  const path = parent === "." ? name : `${parent}/${name}`;
  await axios.post("/api/assets/mkdir", { path });
  return path;
}

async function openSave(nodes: { label: string; outputs: AssetOutput[] }[]) {
  const node = nodes.length === 1 ? nodes[0] : undefined;
  // 多个节点按节点名称逐个保存，节点有多个输出时追加输出名称。
  batchOutputs.value = node ? [] : nodes.flatMap(item => item.outputs.map(({ label, output }) => ({ label: item.outputs.length > 1 ? `${item.label}-${label}` : item.label, output })));
  outputs.value = node?.outputs ?? [];
  selectedOutput.value = 0;
  assetName.value = !node || node.label.endsWith(extension.value) ? node?.label ?? "" : `${node.label}${extension.value}`;
  saveDirectory.value = folder.value;
  saveFolderName.value = undefined;
  sourceDirectory = props.directory;
  choosingFolder.value = false;
  saveVisible.value = true;
  try {
    await loadEntries();
  } catch (error) {
    showError(error);
  }
}

function chooseFolder(name: string) {
  folderChoice?.();
  const choice = new Promise<string | undefined>(resolve => { folderChoice = resolve; });
  batchOutputs.value = [];
  outputs.value = [];
  assetName.value = name;
  saveDirectory.value = folder.value;
  saveFolderName.value = undefined;
  choosingFolder.value = true;
  saveVisible.value = true;
  loadEntries().catch(error => showError(error));
  return choice;
}

async function saveAsset() {
  const output = outputs.value[selectedOutput.value]?.output;
  const name = assetName.value.trim();
  const batch = batchOutputs.value;
  if (choosingFolder.value) {
    if (saving.value || saveFolderName.value !== undefined || !name || /[\\/]/.test(name)) return;
    folderChoice?.(saveDirectory.value === "." ? name : `${saveDirectory.value}/${name}`);
    folderChoice = undefined;
    saveVisible.value = false;
    return;
  }
  if (saving.value || saveFolderName.value !== undefined || (!batch.length && (!output || !name || /[\\/]/.test(name)))) return;
  const directory = saveDirectory.value;
  // ACT: 批量保存按已加载的目录列表顺延编号，服务端仍拒绝覆盖；列表过期导致的同名冲突按单项失败提示，不自动重试。
  const names = new Set((directory === "." ? entries.value : findEntry(entries.value, directory)?.children ?? []).map(item => item.name.toLocaleLowerCase()));
  const items = batch.map(item => {
    const base = item.label.replace(/[\\/]/g, "_");
    const fileExtension = outputExtension(item.output);
    let fileName = `${base}${fileExtension}`;
    for (let number = 2; names.has(fileName.toLocaleLowerCase()); number++) fileName = `${base} (${number})${fileExtension}`;
    names.add(fileName.toLocaleLowerCase());
    return { name: fileName, output: item.output };
  });
  if (!batch.length && output) items.push({ name, output });
  let saved = 0;
  saving.value = true;
  try {
    for (const item of items) {
      try {
        const content = typeof item.output.value === "object"
          ? await useWorkspaceFiles(() => sourceDirectory).read(item.output.value.url)
          : new Blob([String(item.output.value)]);
        await axios.put("/api/assets/save", content, { params: { path: directory === "." ? item.name : `${directory}/${item.name}` }, headers: { "Content-Type": "application/octet-stream" } });
        saved++;
      } catch (error) {
        showError(error, batch.length ? item.name : undefined);
      }
    }
    if (!saved) return;
    saveVisible.value = false;
    if (batch.length) ElMessage.success(t`已保存 ${saved} 个素材到素材库`);
    else ElMessage.success("已保存到素材库");
    await loadEntries();
  } catch (error) {
    showError(error);
  } finally {
    saving.value = false;
  }
}

defineExpose({ openSave, chooseFolder });
</script>

<style lang="scss" scoped>
.assetLibrary {
  width: min(320px, calc(100vw - 30px));
  max-height: calc(100dvh - 140px);

  :deep(.el-card__body) {
    display: flex;
    flex-direction: column;
    max-height: inherit;
    box-sizing: border-box;
  }

  .libraryToolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-shrink: 0;
    gap: 8px;
    height: 32px;
    margin-bottom: 8px;

    .toolbarButton {
      flex-shrink: 0;
      width: 28px;
      height: 28px;
      margin: 0;
      padding: 0;
    }

    .searchInput {
      flex: 1;
      min-width: 0;
    }
  }

  .libraryScroll {
    min-height: 0;
    max-height: 440px;
  }

  .audioPreview {
    flex-shrink: 0;
    margin-top: 8px;

    .audioHeader {
      display: flex;
      align-items: center;
      gap: 8px;

      span {
        flex: 1;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: var(--el-font-size-small);
      }
    }

    audio { display: block; width: 100%; }
  }

  .assetTree {
    :deep(.el-tree-node__content) {
      height: 36px;
      padding-right: 6px;
      border-radius: var(--el-border-radius-base);
    }

    :deep(.el-tree-node.picked > .el-tree-node__content) {
      color: var(--el-color-primary);
      background: var(--el-color-primary-light-9);
    }

    .assetEntry {
      display: flex;
      flex: 1;
      align-items: center;
      gap: 8px;
      min-width: 0;
      overflow: hidden;

      &[draggable="true"] {
        cursor: grab;
      }

      .assetThumbnail,
      .fileIcon {
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        width: 32px;
        height: 32px;
        border-radius: var(--el-border-radius-base);
        color: var(--el-text-color-secondary);
      }

      .assetThumbnail { background: var(--el-fill-color-light); }

      .fileIcon {
        position: relative;

        .remoteBadge {
          position: absolute;
          right: 4px;
          bottom: 5px;
          padding: 1px;
          border-radius: 50%;
          color: var(--el-color-primary);
          background: var(--el-bg-color-overlay);

          &.unavailable { color: var(--el-color-danger); }
        }
      }

      .moreButton {
        flex-shrink: 0;
        width: 24px;
        height: 24px;
        margin: 0;
        padding: 0;
        color: var(--el-text-color-secondary);

        @media (any-pointer: coarse) {
          width: 32px;
          height: 32px;
        }
      }

      .assetName {
        flex: 1;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: var(--el-font-size-base);
        user-select: none;
      }

      .folderNameInput {
        flex: 1;
        min-width: 0;
      }
    }
  }
}

.assetPreview {
  .previewAudio { display: block; width: 100%; }
}

.saveForm {
  .saveLocation {
    .locationHeader {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: var(--el-font-size-base);
      color: var(--el-text-color-regular);
    }

    .locationPath {
      margin: 4px 0 10px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: var(--el-font-size-small);
      color: var(--el-text-color-secondary);
    }

    .saveFolderScroll {
      height: auto;
      max-height: 220px;
    }

    .saveFolderTree {
      :deep(.el-tree-node__content) {
        height: 36px;
        border-radius: var(--el-border-radius-base);
      }

      .saveFolderEntry {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;

        .folderIcon {
          position: relative;
          display: flex;
          flex-shrink: 0;
          color: var(--el-text-color-secondary);

          .remoteBadge {
            position: absolute;
            right: -4px;
            bottom: -3px;
            padding: 1px;
            border-radius: 50%;
            color: var(--el-color-primary);
            background: var(--el-bg-color-overlay);

            &.unavailable { color: var(--el-color-danger); }
          }
        }

        .folderName { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      }
    }

    .createFolderRow {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-top: 10px;

      .el-input { flex: 1; min-width: 0; }
      .el-button { margin: 0; }
    }
  }
}
</style>
