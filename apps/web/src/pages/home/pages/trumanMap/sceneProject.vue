<template>
  <!-- 编辑器挂到标签自己的容器里，独立于下方隐藏的单节点画布。 -->
  <div ref="editorTarget" v-show="active" class="sceneEditor" :inert="closing" role="region" :aria-label="tab.title" />
  <div class="sceneProject" inert aria-hidden="true">
    <vue-flow v-if="nodes" :id="flowId" :nodes="nodes" :nodeTypes="nodeTypes" :nodesDraggable="false" :nodesConnectable="false" :elementsSelectable="false" :deleteKeyCode="null" />
  </div>
  <!-- 素材库面板不显示，只借用它的“保存到素材库”对话框选导出位置和名称。 -->
  <assetLibrary ref="assetLibraryRef" />
</template>

<script setup lang="ts">
import axios from "axios";
import { computed, markRaw, onBeforeUnmount, onMounted, provide, ref, shallowRef, watch } from "vue";
import { ElMessage } from "element-plus";
import { VueFlow, useVueFlow, type Node, type NodeTypesObject } from "@vue-flow/core";
import type { NodePersistenceContext, NodeProjectContext } from "@toonflow/nodes-scaffold/nodeDocument";
import { useNodeEvent } from "@toonflow/nodes-scaffold/nodeEvent";
import { useNodeToolsContext } from "@toonflow/nodes-scaffold/nodeTools";
import { uploadNodeFile } from "@toonflow/nodes-scaffold/workspaceFiles";
import { unavailablePluginDB } from "@toonflow/plugin-server/pluginDB";
import { createPluginDB } from "@/lib/pluginDB";
import { assetPathLabel, assetUrl } from "@/lib/assetUrl";
import useWorkspaceFiles, { type TextSnapshot } from "@/lib/workspaceFiles";
import { connectCollab, type CollabRoom } from "@/lib/collab";
import { commitNodeData } from "@/lib/canvasDelta";
import { publicWeb } from "@/stores/multiTenant";
import { useWorkspaceStore } from "@/stores/workspace";
import type { PanelTab } from "@/stores/panelWorkspaces";
import { waitForProjectLoading } from "../../projectLoading";
import { loadNodeComponent } from "@/pages/workspace/panels/canvas/loadNodeComponent";
import assetLibrary from "@/pages/workspace/panels/canvas/components/assetLibrary.vue";
import { projectPath } from "./sceneNode";

type ProjectFile = { toonflowCanvas: true; nodes: Node[]; edges: unknown[]; viewport: { x: number; y: number; zoom: number } };
export type SceneRequest = { prompt: string; images: File[]; model: string; reasoningEffort: string; format: string };

// request：首页“生成预演”新建的场景，打开后设好画幅，把描述作为第一条消息发给内置 Agent。
const props = defineProps<{ nodeName: string; active: boolean; tab: PanelTab; hasScene: boolean; projectName?: string; request?: SceneRequest }>();
const emit = defineEmits<{ close: [] }>();
// 项目文件沿用画布格式，场景数据由插件写在同一目录的 assets/节点ID/ 下；同一文件夹也能作为普通项目打开。
const directory = props.tab.id;
const files = useWorkspaceFiles(directory);
const nodeName = props.nodeName;
const nodeType = `remote-${nodeName}`;
const flowId = `trumanMap-${crypto.randomUUID()}`;
const flow = useVueFlow(flowId);
const getNodeTools = useNodeToolsContext(flow);
const workspaceStore = useWorkspaceStore();
const editorTarget = ref<HTMLElement>();
const closing = ref(false);
watch(() => workspaceStore.recentScenes.find(scene => scene.directory === directory)?.name, name => {
  if (name) props.tab.title = name;
}, { immediate: true });
const assetLibraryRef = shallowRef<InstanceType<typeof assetLibrary>>();
let exportOwnerName: string | undefined;
const nodes = shallowRef<Node[]>();
const nodeTypes = shallowRef<NodeTypesObject>({});
let project: ProjectFile | undefined;
let projectVersion: TextSnapshot | undefined;
let room: CollabRoom | undefined;
let savedData: unknown;
onBeforeUnmount(() => room?.close());
const nodeId = shallowRef("");
const lifetime = new AbortController();
const nodeDB = shallowRef(unavailablePluginDB);
provide("nodePluginDB", nodeDB);
onBeforeUnmount(() => lifetime.abort());
let saving = Promise.resolve();

async function saveBeforeChange() {
  if (nodeId.value) {
    await useNodeEvent(nodeId.value, flow).emit("save", "reload");
    await saveProject();
  }
}
defineExpose({ saveBeforeChange, directory, ready: computed(() => !!nodes.value) });

// 从标题栏关闭也要等待场景与项目文件落盘。编辑器主动退出时已经保存过，加载失败时也无需再写。
props.tab.beforeClose = async () => {
  closing.value = true;
  try {
    await saveBeforeChange();
    return true;
  } catch (error) {
    showError(error);
    return false;
  } finally {
    closing.value = false;
  }
};

function close(error?: unknown) {
  if (error) showError(error);
  props.tab.beforeClose = undefined;
  emit("close");
}

function showError(error: unknown) {
  ElMessage.error(axios.isAxiosError<{ message?: string }>(error) ? error.response?.data?.message || error.message : error instanceof Error ? error.message : "操作失败，请重试");
}

function saveProject() {
  const task = saving.then(async () => {
    if (!project || !projectVersion) throw new Error("请先选择工作目录");
    const data = flow.findNode(nodeId.value)?.data;
    if (publicWeb.value) {
      if (!data) return;
      const next = JSON.parse(JSON.stringify(data));
      await commitNodeData(directory, projectPath, room, projectVersion.identity, nodeId.value, savedData, next);
      savedData = next;
      return;
    }
    const next = { ...project, nodes: project.nodes.map(item => item.id === nodeId.value && data ? { ...item, data } : item) };
    projectVersion.revision = await files.writeTextSnapshot(projectPath, JSON.stringify(next, null, 2) + "\n", projectVersion);
  });
  saving = task.catch(() => {});
  return task;
}

provide("workspaceFiles", () => files);
provide("workspaceDirectory", () => directory);
provide("nodePersistence", (): NodePersistenceContext => ({
  directory,
  canvasPath: projectPath,
  async save(signal?: AbortSignal) {
    signal?.throwIfAborted();
    await saveProject();
    signal?.throwIfAborted();
  },
}));
provide("nodeProject", {
  get target() { return editorTarget.value!; },
  get active() { return props.active; },
  close,
  async chooseAssetFolder(name: string) {
    const choice = await assetLibraryRef.value?.chooseFolder(name);
    exportOwnerName = choice?.ownerName;
    return choice?.path;
  },
  saveAssets,
} satisfies NodeProjectContext);

// 素材库建目录不递归：先建不重名的导出文件夹，再逐级建子文件夹；文件只新建不覆盖。
async function saveAssets(folder: string, entries: { path: string; file: Blob }[], signal?: AbortSignal) {
  let target = folder;
  for (let number = 2; ; number++) {
    try {
      await axios.post(assetUrl("/api/assets/mkdir"), { path: target }, { signal });
      break;
    } catch (error) {
      if (!axios.isAxiosError<{ data?: { code?: string } }>(error) || error.response?.data?.data?.code !== "EEXIST" || number > 99) throw error;
      target = `${folder} (${number})`;
    }
  }
  const folders = new Set<string>();
  for (const entry of entries) {
    const parts = entry.path.split("/");
    for (let index = 1; index < parts.length; index++) {
      const path = `${target}/${parts.slice(0, index).join("/")}`;
      if (folders.has(path)) continue;
      await axios.post(assetUrl("/api/assets/mkdir"), { path }, { signal });
      folders.add(path);
    }
    await axios.put(assetUrl("/api/assets/save", `${target}/${entry.path}`), entry.file, { headers: { "Content-Type": "application/octet-stream" }, signal });
  }
  return assetPathLabel(exportOwnerName, target);
}

// 插件只在首次写场景时把场景路径记进节点数据：随即保存项目文件，避免中途退出后重开找不到场景。
watch(() => flow.findNode(nodeId.value)?.data, (data, previous) => {
  if (data && previous) saveProject().catch(showError);
}, { deep: true });

onMounted(async () => {
  try {
    const { data } = await axios.get<{ data: { name: string; url: string; enabled?: boolean; revision?: string; slotOnly?: boolean }[] }>("/api/nodes/get", { signal: lifetime.signal, headers: { "Cache-Control": "no-cache", "x-toonflow-workspace": "1" } });
    const plugin = data.data.find(item => item.name === nodeName && !item.slotOnly && item.enabled !== false && item.url === `/api/nodes/files?name=${nodeName}`);
    if (!plugin) throw new Error("远程节点未加载，请确认插件已安装并启用");
    // 旧版独立编辑器会锁住标题栏。缓存不支持标签时，重新读取已安装的插件再确认。
    const supportsProject = (value: unknown) => (value as { nodeProject?: unknown }).nodeProject === "tab";
    let component = await loadNodeComponent(nodeName, plugin.url, false, plugin.revision);
    if (!supportsProject(component)) component = await loadNodeComponent(nodeName, plugin.url, true, plugin.revision);
    if (!supportsProject(component)) throw new Error("TrumanMap 插件版本过旧，不支持白模预演标签，请更新插件后重试");
    lifetime.signal.throwIfAborted();
    // 与画布一致，先等插件异步解包，避免首次挂载节点时同步解包阻塞绘制。
    await (component as { load?: () => Promise<void> | void }).load?.();
    lifetime.signal.throwIfAborted();
    // 文件夹里已有白模预演场景就打开它，没有就新建（只新建，不覆盖同名文件）。
    if (!props.hasScene) {
      const saved: ProjectFile = { toonflowCanvas: true, nodes: [{ id: crypto.randomUUID(), type: nodeType, position: { x: 0, y: 0 }, data: { label: nodeName } }], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
      await files.writeJson(projectPath, saved, true);
    }
    lifetime.signal.throwIfAborted();
    projectVersion = await files.readTextSnapshot(projectPath, { signal: lifetime.signal });
    const saved = JSON.parse(projectVersion.text) as ProjectFile;
    const node = saved?.toonflowCanvas === true && Array.isArray(saved.nodes) ? saved.nodes.find(item => item?.type === nodeType && typeof item.id === "string") : undefined;
    if (!node) throw new Error(publicWeb.value ? "该项目里的“白模预演.json”不是白模预演场景，请选择其他项目" : "该文件夹里的“白模预演.json”不是白模预演场景，请换一个文件夹");
    // 切走时先不初始化 WebGL，等标签可见并且加载动画就绪后再挂载。
    await waitForProjectLoading(lifetime.signal, () => props.active);
    workspaceStore.addScene(directory, props.projectName);
    project = saved;
    if (publicWeb.value) {
      room = connectCollab(directory);
      savedData = node.data && JSON.parse(JSON.stringify(node.data));
    }
    nodeId.value = node.id;
    nodeDB.value = createPluginDB("node", plugin.name, () => !lifetime.signal.aborted);
    nodeTypes.value = { [nodeType]: markRaw(component) };
    nodes.value = [node];
  } catch (error) {
    if (lifetime.signal.aborted) return;
    close(error);
    return;
  }
  if (props.request) sendRequest(props.request).catch(error => { if (!lifetime.signal.aborted) showError(error); });
});

// 通过插件注册的节点函数操作编辑器（自动打开编辑器、等视口就绪），和画布总 Agent 调用的是同一入口。
async function sendRequest(request: SceneRequest) {
  const tools = getNodeTools();
  const call = (name: string, args: Record<string, unknown>) => tools.call({ nodeId: nodeId.value, name: `node:${name}`, args }, lifetime.signal);
  // ACT: 节点函数在节点组件 setup 时注册，挂载时机由 Vue Flow 决定，这里轮询最多 10 秒。
  for (let tries = 0; !tools.list([nodeId.value], ["node:editorAgentChat"]).next().value; tries++) {
    lifetime.signal.throwIfAborted();
    if (tries >= 200) throw new Error("TrumanMap 插件版本过旧，不支持自动发送描述，请更新插件后重试");
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  await call("editorCameras", { action: "format", format: request.format });
  const images: string[] = [];
  for (const file of request.images) {
    lifetime.signal.throwIfAborted();
    images.push(await uploadNodeFile(files, nodeId.value, file));
  }
  await call("editorAgentChat", { message: request.prompt, ...(images.length ? { images } : {}), ...(request.model ? { model: request.model } : {}), ...(request.reasoningEffort ? { thinking: request.reasoningEffort } : {}) });
}
</script>

<style lang="scss" scoped>
.sceneEditor {
  height: var(--appContentHeight);
  overflow: hidden;
}

.sceneProject {
  position: fixed;
  top: 0;
  left: 0;
  width: 320px;
  height: 240px;
  // Vue Flow 测量后会将子节点的 visibility 设为 visible。整层透明保留测量尺寸和独立挂载的编辑器。
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
}
</style>
