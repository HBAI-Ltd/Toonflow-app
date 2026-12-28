<template>
  <!-- ACT: TrumanMap 是画布节点插件：这里只给它搭一个看不见的单节点画布和宿主能力，编辑器自己全屏弹出；退出后整块卸载。 -->
  <div class="sceneProject" inert aria-hidden="true">
    <vue-flow v-if="nodes" :id="flowId" :nodes="nodes" :nodeTypes="nodeTypes" :nodesDraggable="false" :nodesConnectable="false" :elementsSelectable="false" :deleteKeyCode="null" />
  </div>
  <!-- 素材库面板不显示，只借用它的“保存到素材库”对话框选导出位置和名称。 -->
  <assetLibrary ref="assetLibraryRef" />
</template>

<script setup lang="ts">
import axios from "axios";
import { markRaw, onBeforeUnmount, onMounted, provide, shallowRef, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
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
import { loadNodeComponent, unloadNodeComponent } from "@/pages/workspace/panels/canvas/loadNodeComponent";
import assetLibrary from "@/pages/workspace/panels/canvas/components/assetLibrary.vue";

type ProjectFile = { toonflowCanvas: true; nodes: Node[]; edges: unknown[]; viewport: { x: number; y: number; zoom: number } };
export type SceneRequest = { prompt: string; images: File[]; model: string; reasoningEffort: string; format: string };

// request：首页“生成预演”新建的场景，打开后设好画幅，把描述作为第一条消息发给内置 Agent。
const props = defineProps<{ nodeName: string; directory: string; request?: SceneRequest; creating: boolean }>();
const emit = defineEmits<{ close: [] }>();
// 项目文件沿用画布格式，场景数据由插件写在同一目录的 assets/节点ID/ 下；同一文件夹也能作为普通项目打开。
const projectPath = "白模预演.json";
const nodeName = props.nodeName;
const nodeType = `remote-${nodeName}`;
const flowId = `trumanMap-${crypto.randomUUID()}`;
const flow = useVueFlow(flowId);
const getNodeTools = useNodeToolsContext(flow);
const workspaceStore = useWorkspaceStore();
const assetLibraryRef = shallowRef<InstanceType<typeof assetLibrary>>();
let exportOwnerName: string | undefined;
const nodes = shallowRef<Node[]>();
const nodeTypes = shallowRef<NodeTypesObject>({});
// 打开时取得规范目录后固定，保存排队执行，避免并发覆盖。
let files: ReturnType<typeof useWorkspaceFiles> | undefined;
let directory = "";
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
  unloadNodeComponent(nodeName);
}
defineExpose({ saveBeforeChange });

function showError(error: unknown) {
  ElMessage.error(axios.isAxiosError<{ message?: string }>(error) ? error.response?.data?.message || error.message : error instanceof Error ? error.message : "操作失败，请重试");
}

function saveProject() {
  const task = saving.then(async () => {
    if (!files || !project || !projectVersion) throw new Error("请先选择工作目录");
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

provide("workspaceFiles", () => {
  if (!files) throw new Error("请先选择工作目录");
  return files;
});
provide("workspaceDirectory", () => {
  if (!directory) throw new Error("请先选择工作目录");
  return directory;
});
provide("nodePersistence", (): NodePersistenceContext | undefined => directory ? {
  directory,
  canvasPath: projectPath,
  async save(signal?: AbortSignal) {
    signal?.throwIfAborted();
    await saveProject();
    signal?.throwIfAborted();
  },
} : undefined);
provide("nodeProject", {
  close(error?: unknown) {
    if (error) showError(error);
    emit("close");
  },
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
    const { data } = await axios.get<{ data: { name: string; url: string; enabled?: boolean; revision?: string; slotOnly?: boolean }[] }>("/api/nodes/get", { headers: { "Cache-Control": "no-cache", "x-toonflow-workspace": "1" } });
    const plugin = data.data.find(item => item.name === nodeName && !item.slotOnly && item.enabled !== false && item.url === `/api/nodes/files?name=${nodeName}`);
    if (!plugin) throw new Error("远程节点未加载，请确认插件已安装并启用");
    // 不支持独立项目的旧版插件挂上去不会打开编辑器，只会一直等：先查声明；页面里缓存的可能是更新前的脚本，重新拉一次最新安装的再判断。
    const supportsProject = (value: unknown) => (value as { nodeProject?: unknown }).nodeProject === true;
    let component = await loadNodeComponent(nodeName, plugin.url, false, plugin.revision);
    if (!supportsProject(component)) component = await loadNodeComponent(nodeName, plugin.url, true, plugin.revision);
    if (!supportsProject(component)) throw new Error("TrumanMap 插件版本过旧，不支持白模预演，请更新插件后重试");
    lifetime.signal.throwIfAborted();
    const listing = await useWorkspaceFiles(props.directory).list().catch(error => {
      if (!publicWeb.value || !axios.isAxiosError(error) || error.response?.status !== 404) throw error;
      void workspaceStore.refreshRecentProjects();
      throw new Error("场景所属项目已不可用，请在“从项目打开”中查看当前可用的项目。");
    });
    lifetime.signal.throwIfAborted();
    const target = useWorkspaceFiles(listing.directory);
    // 文件夹里已有白模预演场景就打开它，没有就新建（只新建，不覆盖同名文件）。
    if (!listing.entries.some(entry => entry.path === projectPath && entry.type === "file")) {
      if (publicWeb.value && !props.creating) {
        const confirmed = await ElMessageBox.confirm("该项目还没有白模场景，要在这个项目中创建吗？", "新建白模场景", {
          confirmButtonText: "新建场景", cancelButtonText: "取消",
        }).then(() => true, () => false);
        if (!confirmed) return emit("close");
        lifetime.signal.throwIfAborted();
      }
      const saved: ProjectFile = { toonflowCanvas: true, nodes: [{ id: crypto.randomUUID(), type: nodeType, position: { x: 0, y: 0 }, data: { label: nodeName } }], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
      await target.writeJson(projectPath, saved, true);
    }
    projectVersion = await target.readTextSnapshot(projectPath);
    const saved = JSON.parse(projectVersion.text) as ProjectFile;
    const node = saved?.toonflowCanvas === true && Array.isArray(saved.nodes) ? saved.nodes.find(item => item?.type === nodeType && typeof item.id === "string") : undefined;
    if (!node) throw new Error(publicWeb.value ? "该项目里的“白模预演.json”不是白模预演场景，请选择其他项目" : "该文件夹里的“白模预演.json”不是白模预演场景，请换一个文件夹");
    lifetime.signal.throwIfAborted();
    workspaceStore.addScene(listing.directory, listing.name);
    files = target;
    directory = listing.directory;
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
    showError(error);
    emit("close");
    return;
  }
  if (props.request) sendRequest(props.request, files).catch(error => { if (!lifetime.signal.aborted) showError(error); });
});

// 通过插件注册的节点函数操作编辑器（自动打开编辑器、等视口就绪），和画布总 Agent 调用的是同一入口。
async function sendRequest(request: SceneRequest, target: ReturnType<typeof useWorkspaceFiles>) {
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
    images.push(await uploadNodeFile(target, nodeId.value, file));
  }
  await call("editorAgentChat", { message: request.prompt, ...(images.length ? { images } : {}), ...(request.model ? { model: request.model } : {}), ...(request.reasoningEffort ? { thinking: request.reasoningEffort } : {}) });
}
</script>

<style lang="scss" scoped>
.sceneProject {
  position: fixed;
  top: 0;
  left: 0;
  width: 320px;
  height: 240px;
  visibility: hidden;
  pointer-events: none;
}
</style>
