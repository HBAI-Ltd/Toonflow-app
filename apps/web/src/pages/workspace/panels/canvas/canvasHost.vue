<template>
  <div class="canvasHost">
    <canvasPanel
      v-for="entry in entries"
      v-model:selectedTool="selectedTool"
      :key="entry.key"
      :ref="value => setInstance(entry.key, value)"
      class="canvasRuntime"
      :class="{ backgroundCanvas: entry.key !== activeKey }"
      :aria-hidden="entry.key !== activeKey"
      :inert="entry.key !== activeKey"
      :runtimeKey="entry.key"
      :initialCanvasId="entry.fileName"
      :preferredCanvasId="preferredCanvasId || activity.preferred"
      :active="active && entry.key === activeKey"
      :settingsVisible="settingsVisible"
      :activateCanvas="activateCanvas"
      :resolveCanvasContext="resolveCanvasContext"
      :flushCanvases="flushSave" />
    <uploadPluginDialog v-if="pendingUpload" :plugin="pendingUpload.plugin" :pluginFile="pendingUpload.file" :token="toonflowAccountToken" @closed="pendingUpload = undefined" />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onScopeDispose, provide, shallowReactive, shallowRef, ref, watch, type ComponentPublicInstance } from "vue";
import { throttle } from "lodash-es";
import { ElMessageBox } from "element-plus";
import { t, translate } from "@toonflow/i18n/vue";
import type { CanvasContext } from "@toonflow/tool-canvas/runtime";
import { waitForControlValue } from "@/lib/mcpControl";
import { connectCollab } from "@/lib/collab";
import { pageStreamDenied } from "@/lib/pageEvents";
import canvasPanel from "./index.vue";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { useWorkspaceProject } from "@/stores/workspace";
import { generalSettings, settings, toonflowAccountToken } from "@/stores/settings";
import { publicWeb } from "@/stores/multiTenant";
import uploadPluginDialog from "@/components/settings/panels/pluginMarket/uploadPluginDialog.vue";
import { providePluginUpload } from "@/components/settings/panels/pluginMarket/marketUpload";
import { createCanvasMention, mentionNodeOutputs, mentionOutputValue, queryMentionNodes, type MentionCanvasSource } from "@toonflow/contracts/agent/mentionSources";
import type { NodeDocumentState } from "@toonflow/nodes-scaffold/nodeDocument";
import { copyCanvasFiles, findRemainingCanvas, readCanvasFiles, type DocumentNode, type DocumentNodeOptions } from "./canvasFiles";
import { renameWithCanvasLocks } from "./canvasLocks";
import { provideCanvasActivity } from "./useCanvasActivity";

// preferredCanvasId：首个实例优先打开的画布（丢弃修改后重新载入时回到原来的画布），其余实例都指定了文件，不用它。
const props = withDefaults(defineProps<{ active?: boolean; settingsVisible?: boolean; preferredCanvasId?: string }>(), { active: true, settingsVisible: false });
const selectedTool = defineModel<"move" | "hand" | "select">("selectedTool", { default: "move" });
type CanvasInstance = InstanceType<typeof canvasPanel>;
const entries = shallowRef<{ key: string; fileName?: string }[]>([{ key: crypto.randomUUID() }]);
const activeKey = ref(entries.value[0]!.key);
const instances = shallowReactive(new Map<string, CanvasInstance>());
const activeInstance = computed(() => instances.get(activeKey.value));
const assetsVisible = computed({
  get: () => activeInstance.value?.assetsVisible ?? false,
  set: (visible: boolean) => {
    if (activeInstance.value) activeInstance.value.assetsVisible = visible;
  },
});
const canvasId = computed(() => activeInstance.value?.canvasId ?? "");
const canvasIds = computed(() => entries.value.map(entry => instances.get(entry.key)?.canvasId || entry.fileName).filter((id): id is string => !!id));
const canvasReady = computed(() => activeInstance.value?.canvasReady ?? false);
const canvasListReady = computed(() => activeInstance.value?.canvasListReady ?? false);
const lifetime = new AbortController();
const project = useWorkspaceProject();
const activity = provideCanvasActivity(project.value?.directory ?? "", () => props.active ? canvasId.value : "", () => instances.values());
const pendingUpload = providePluginUpload();
const canvases = shallowRef<{ id: string; name: string }[]>([]);
let fileActionBusy = false;
provide("canvasList", canvases);
provide("openCanvasIds", canvasIds);
provide("canvasFolders", shallowRef([]));
provide("canvasLoadedDirectories", shallowRef<string[]>([]));
provide("canvasAssetNodes", (id: string) => [...instances.values()].find(panel => panel.canvasId === id)?.getRetainedNodes() ?? []);
watch(canvases, (current, previous) => {
  const removed = new Set(previous.filter(canvas => !current.includes(canvas)).map(canvas => canvas.id));
  if (!removed.size) return;
  entries.value = entries.value.filter(entry => {
    const panel = instances.get(entry.key);
    if (!removed.has(panel?.canvasId || entry.fileName || "")) return true;
    // 卸载会刷新待保存内容，删除文件后必须先取消，避免重新创建 JSON。
    panel?.cancelSave();
    return false;
  });
  if (!entries.value.some(entry => entry.key === activeKey.value)) activeKey.value = entries.value[0]?.key ?? "";
}, { flush: "sync" });
onScopeDispose(() => lifetime.abort(new Error("工作区已关闭")));

// 宿主按项目目录重建，一个项目一条协同连接；光标与选中节点只取当前显示的画布。
const collab = project.value?.directory ? connectCollab(project.value.directory) : undefined;
// 等本项目重新入房及当前画布补读。鉴权失败交给已有的登录失效、项目撤权流程。
const collabBlocked = computed(() => publicWeb.value && !!collab && !pageStreamDenied.value && !collab.denied.value
  && (!collab.client.value || activeInstance.value?.restoring));
const collabPaused = ref(false);
provide("collabRoom", collab);
provide("collabPaused", collabPaused);
const presence = computed(() => {
  const panel = activeInstance.value;
  return JSON.stringify(props.active && panel?.canvasId
    ? { canvas: panel.canvasId, cursor: panel.collabCursor, selected: panel.selectedNodeIds, connecting: panel.collabConnecting }
    : { canvas: "", cursor: null, selected: [], connecting: null });
});
// 团队成员名称由服务端提供。单机优先显示自定义名称，其次 Toonflow 账号名或电脑名。
const collabName = computed(() => {
  if (publicWeb.value) return;
  const account = settings.value.toonflowAccount as { info?: { userName?: unknown } } | null | undefined;
  const accountName = account?.info?.userName;
  return generalSettings.value.collabName || (typeof accountName === "string" ? accountName.trim() : "");
});
// 房间里没有其他人时不发；有人加入时收到 join 会立即补发。
const sendPresence = throttle(() => collab?.peers.size && collab.send({ type: "presence", name: collabName.value, ...JSON.parse(presence.value) }), 50);
watch([presence, collabName], sendPresence);
const peerNames = new Map<string, string>();
const lostPeers = new Set<string>();
let pauseNotice = false;
onScopeDispose(collab?.on(event => {
  if (event.type === "hello" || event.type === "join") sendPresence();
  if (event.type === "join") {
    peerNames.set(event.peer, event.name);
    // 对方重新连上后各画布会合并快照，随后恢复保存。
    if (lostPeers.delete(event.peer) && !lostPeers.size) {
      collabPaused.value = false;
      if (pauseNotice) ElMessageBox.close();
    }
  } else if (event.type === "message" && event.payload.type === "presence") {
    // 断线提示与光标显示同一个名称。
    peerNames.set(event.peer, collab?.clients.get(event.client)?.name ?? event.name);
  } else if (event.type === "leave" && event.peer && !event.graceful) {
    lostPeers.add(event.peer);
    collabPaused.value = true;
    void notifyPaused(peerNames.get(event.peer) ?? event.peer);
  }
}) ?? (() => {}));
onScopeDispose(() => {
  sendPresence.cancel();
  collab?.close();
});

async function notifyPaused(name: string) {
  if (pauseNotice) return;
  pauseNotice = true;
  try {
    await ElMessageBox.confirm(t`与 ${name} 的协同连接意外中断，画布已暂停自动保存。对方重新连接后会自动合并并恢复保存；如果对方已经退出，可以继续保存。`, translate("协同连接中断"), {
      confirmButtonText: translate("继续保存"), cancelButtonText: translate("等待重连"), type: "warning",
    });
    lostPeers.clear();
    collabPaused.value = false;
  } catch {
    // 选择等待或对方已重连。
  } finally {
    pauseNotice = false;
  }
}

function setInstance(key: string, value: Element | ComponentPublicInstance | null) {
  if (value) instances.set(key, value as CanvasInstance);
  else instances.delete(key);
}

function canonicalCanvasPath(path: string) {
  path = relativePath(path);
  if (!/^(?:[a-z]:[\\/]|\\\\|\/\/)/i.test(project.value?.directory ?? "")) return path;
  const paths = [...entries.value.map(entry => instances.get(entry.key)?.canvasId || entry.fileName), ...canvases.value.map(canvas => canvas.id)];
  return paths.find(candidate => candidate?.replaceAll("\\", "/").toLowerCase() === path.toLowerCase()) ?? path;
}

async function ensureCanvas(fileName: string, signal?: AbortSignal, activate = false) {
  const directory = project.value?.directory ?? "";
  checkDirectory(directory);
  const callSignal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(120000), ...(signal ? [signal] : [])]);
  callSignal.throwIfAborted();
  fileName = relativePath(fileName);
  // 未指定文件的首个实例装载完之前 canvasId 为空、匹配不到（列表读到了也一样），先等它，避免为它正在打开的画布再建一个实例。
  const firstLoading = () => entries.value.some(entry => entry.fileName === undefined && !instances.get(entry.key)?.canvasListReady);
  if (firstLoading()) await waitForControlValue(() => firstLoading() ? undefined : true, callSignal);
  fileName = canonicalCanvasPath(fileName);
  if (!canvases.value.some(canvas => canvas.id === fileName)) {
    const data = await useWorkspaceFiles(directory).readJson<{ toonflowCanvas?: boolean; nodes?: unknown[]; edges?: unknown[]; viewport?: { x: number; y: number; zoom: number } }>(fileName);
    checkDirectory(directory);
    callSignal.throwIfAborted();
    if (data?.toonflowCanvas !== true || !Array.isArray(data.nodes) || !Array.isArray(data.edges) || !data.viewport
      || ![data.viewport.x, data.viewport.y, data.viewport.zoom].every(Number.isFinite) || data.viewport.zoom <= 0) throw new Error("画布文件格式无效");
    fileName = canonicalCanvasPath(fileName);
    if (!canvases.value.some(canvas => canvas.id === fileName)) canvases.value = [...canvases.value, { id: fileName, name: canvasName(fileName) }];
  }
  checkDirectory(directory);
  callSignal.throwIfAborted();
  const previousKey = activeKey.value;
  let entry = entries.value.find(item => instances.get(item.key)?.canvasId === fileName || (!instances.get(item.key)?.canvasId && item.fileName === fileName));
  if (!entry) {
    // ACT: 已打开的画布保留至退出工作区，避免卸载后台节点任务；大量画布时可按任务引用回收空闲实例。
    entry = { key: crypto.randomUUID(), fileName };
    entries.value = [...entries.value, entry];
  }
  if (activate) activeKey.value = entry.key;
  const key = entry.key;
  try {
    const panel = await waitForControlValue(() => {
      const instance = instances.get(key);
      return instance?.canvasReady || instance?.loadError ? instance : undefined;
    }, callSignal);
    checkDirectory(directory);
    if (panel.loadError) throw new Error(panel.loadError);
    return panel;
  } catch (error) {
    if (activate && activeKey.value === key) activeKey.value = previousKey;
    // 单次等待取消不卸载共享实例，其他 Agent/MCP 可能仍在等待同一画布加载。
    if (!callSignal.aborted && !instances.get(key)?.canvasId) entries.value = entries.value.filter(item => item.key !== key);
    throw error;
  }
}

async function activateCanvas(fileName: string, signal?: AbortSignal) {
  if (fileActionBusy) throw new Error("工作区文件正在操作，请稍后重试");
  await ensureCanvas(fileName, signal, true);
}

async function focusDocumentNode(directory: string, canvasPath: string, nodeId: string) {
  if (fileActionBusy) throw new Error("工作区文件正在操作，请稍后重试");
  checkDirectory(directory);
  const panel = await ensureCanvas(canvasPath, undefined, true);
  checkDirectory(directory);
  await nextTick();
  const node = panel.findMentionNode(nodeId);
  if (!node) throw new Error("节点已删除，请刷新文件树");
  if (node.hidden) throw new Error("节点已隐藏，无法在画布上聚焦");
  const context = panel.getCanvasContext();
  if (!context) throw new Error("画布尚未就绪");
  await context.call({ name: "selectNodes", args: { nodeIds: [nodeId] } }, lifetime.signal);
  const result = await context.call({ name: "fitCanvas", args: { nodeIds: [nodeId] } }, lifetime.signal) as { fitted: boolean };
  checkDirectory(directory);
  if (!result.fitted) throw new Error("节点尚未完成尺寸测量，请稍后重试");
}

async function mountDocumentNode(directory: string, canvasPath: string, nodeId: string, target: HTMLElement) {
  if (fileActionBusy) throw new Error("工作区文件正在操作，请稍后重试");
  if (!directory || project.value?.directory !== directory) throw new Error("工作目录已切换，请重新打开节点");
  const panel = await ensureCanvas(canvasPath);
  if (project.value?.directory !== directory) throw new Error("工作目录已切换，请重新打开节点");
  return panel.mountDocumentNode(directory, panel.canvasId, nodeId, target);
}

async function observeDocumentNode(directory: string, canvasPath: string, nodeId: string, onState: (state: NodeDocumentState) => void) {
  if (fileActionBusy) throw new Error("工作区文件正在操作，请稍后重试");
  checkDirectory(directory);
  const panel = await ensureCanvas(canvasPath);
  checkDirectory(directory);
  return panel.observeDocumentNode(directory, panel.canvasId, nodeId, onState);
}

async function resolveDocumentNodeFile(directory: string, path: string) {
  checkDirectory(directory);
  path = relativePath(path);
  if (!/^assets\/[^/]+\/content\.md$/i.test(path)) return;
  const caseFold = /^(?:[a-z]:[\\/]|\\\\|\/\/)/i.test(directory);
  const identity = (value: string) => caseFold ? value.replaceAll("\\", "/").toLowerCase() : value.replaceAll("\\", "/");
  const matches: { canvasPath: string; nodeId: string; label: string }[] = [];
  const sources = await readDocumentCanvases(directory);
  for (const source of sources.values()) for (const node of source.nodes) {
    if (node.type !== "remote-textNode") continue;
    const textPath = node.data?.textPath ?? `assets/${node.id}/content.md`;
    if (typeof textPath === "string" && identity(textPath) === identity(path)) matches.push({ canvasPath: source.path, nodeId: node.id, label: node.data?.label || node.id });
  }
  if (matches.length > 1) throw new Error("多个画布共用此节点正文，请先创建独立画布副本，再从对应节点编辑");
  return matches[0];
}

async function readDocumentCanvases(directory: string, options: DocumentNodeOptions = {}) {
  checkDirectory(directory);
  const signal = AbortSignal.any([lifetime.signal, ...(options.signal ? [options.signal] : [])]);
  signal.throwIfAborted();
  const windowsPath = /^(?:[a-z]:[\\/]|\\\\|\/\/)/i.test(directory);
  const identity = (path: string) => windowsPath ? path.replaceAll("\\", "/").toLowerCase() : path.replaceAll("\\", "/");
  const path = options.canvasPath ? relativePath(options.canvasPath) : "";
  const live = [...instances.values()].filter(panel => panel.canvasId && (!path || identity(panel.canvasId) === identity(path)));
  // 已加载画布直接取实时节点；展开单个 JSON 不再扫描其余画布和素材目录。
  if (path && live.length) return new Map(live.map(panel => [identity(panel.canvasId), { path: panel.canvasId, nodes: panel.getMentionNodes() }]));
  const stored = await readCanvasFiles(useWorkspaceFiles(directory), path, { signal, onError: options.onError });
  checkDirectory(directory);
  signal.throwIfAborted();
  const sources = new Map(stored.map(canvas => [identity(canvas.id), { path: canvas.id, nodes: canvas.data.nodes }]));
  for (const panel of live) sources.set(identity(panel.canvasId), { path: panel.canvasId, nodes: panel.getMentionNodes() });
  return sources;
}

async function readDocumentNodes(directory: string, options: DocumentNodeOptions = {}): Promise<DocumentNode[]> {
  const sources = await readDocumentCanvases(directory, options);
  return [...sources.values()].flatMap(source => source.nodes.filter(node => options.includeGroups || node.type !== "canvasGroup").map(node => {
    const outputs = mentionNodeOutputs(node);
    const textOutput = outputs.find(output => output.available && output.dataType === "STRING");
    const text = textOutput && mentionOutputValue(node, textOutput.id);
    return {
      canvasPath: source.path, nodeId: node.id, nodeType: node.type, parentNode: node.parentNode,
      label: typeof node.data?.label === "string" && node.data.label.trim() ? node.data.label : node.id,
      thumbnail: outputs.find(output => output.thumbnail)?.thumbnail,
      text: typeof text?.value === "string" ? text.value.slice(0, 600) : undefined, textPath: text?.textPath,
    };
  }));
}

async function resolveCanvasContext(fileName: string, signal?: AbortSignal): Promise<CanvasContext | undefined> {
  if (fileActionBusy) throw new Error("工作区文件正在操作，请稍后重试");
  return (await ensureCanvas(fileName, signal)).getCanvasContext();
}

function getCanvasContext() {
  return activeInstance.value?.getCanvasContext();
}

async function flushSave(action?: () => Promise<void>) {
  const panels = entries.value.map(entry => instances.get(entry.key)).filter((panel): panel is CanvasInstance => !!panel);
  if (!action) {
    await Promise.all(panels.map(panel => panel.flushSave()));
    return;
  }
  // 重命名文件期间暂停所有实例自动保存，目标实例同步新路径后再恢复。
  const run = (index: number): Promise<void> => index < panels.length ? panels[index]!.flushSave(() => run(index + 1)) : action();
  await run(0);
}

function relativePath(path: string) {
  const parts = path.replaceAll("\\", "/").split("/").filter(part => part && part !== ".");
  if (!parts.length || path.startsWith("/") || path.startsWith("\\") || /^[a-z][a-z\d+.-]*:/i.test(path) || parts.includes("..")) throw new Error("请选择工作区内的文件或目录");
  return parts.join("/");
}

function containsPath(parent: string, path: string) { return path === parent || path.startsWith(`${parent}/`); }
function canvasName(path: string) { return path.split("/").at(-1)!.replace(/\.json$/i, ""); }
function checkDirectory(directory: string) {
  lifetime.signal.throwIfAborted();
  if (!directory || project.value?.directory !== directory) throw new Error("工作目录已切换，本次文件操作已停止");
}

function checkNodeResources(path: string) {
  const requested = path.toLowerCase();
  for (const panel of instances.values()) {
    for (const node of panel.getRetainedNodes()) {
      const data = node.data as { textPath?: unknown; outputs?: Record<string, { value?: unknown } | undefined> } | undefined;
      const references: unknown[] = [`assets/${node.id}`, data?.textPath];
      for (const output of Object.values(data?.outputs ?? {})) {
        if (output?.value && typeof output.value === "object" && "url" in output.value) references.push(output.value.url);
      }
      for (const reference of references) {
        if (typeof reference !== "string" || !reference || /^(?:[a-z][a-z\d+.-]*:|[\\/])/i.test(reference)) continue;
        const resource = reference.replaceAll("\\", "/").split("/").filter(part => part && part !== ".").join("/").toLowerCase();
        // ACT: 包含撤销历史，并保守合并大小写；节点资源仍被运行时持有时拒绝移动，避免后台生成写回旧路径。
        if (containsPath(requested, resource) || containsPath(resource, requested)) throw new Error(`“${path}”仍被画布“${panel.canvasId}”中的节点使用，无法重命名或移动`);
      }
    }
  }
}

async function performFileAction(directory: string, action: "copy" | "rename" | "move" | "mkdir" | "delete", path: string, target?: string, nodeId?: string) {
  checkDirectory(directory);
  if (fileActionBusy) throw new Error("工作区文件正在操作，请稍后重试");
  path = relativePath(path);
  if (!["copy", "rename", "move", "mkdir", "delete"].includes(action)) throw new Error("不支持的文件操作");
  if (nodeId && action !== "delete") throw new Error("此操作不支持画布节点");
  if (action !== "delete" && action !== "mkdir") {
    if (!target) throw new Error("请提供目标文件名");
    target = relativePath(target);
    if (target === path) return;
  }
  if (target) target = relativePath(target);
  fileActionBusy = true;
  try {
    if (nodeId) {
      const panel = await ensureCanvas(path);
      checkDirectory(directory);
      const context = panel.getCanvasContext();
      if (!context) throw new Error("画布尚未就绪");
      await context.call({ name: "deleteNodes", args: { nodeIds: [nodeId] } }, lifetime.signal);
      checkDirectory(directory);
      return;
    }
    if (action === "rename" || action === "move") checkNodeResources(path);
    const files = useWorkspaceFiles(directory);
    const deletingPanels = new Set<CanvasInstance>();
    if (action === "delete") {
      const stored = await readCanvasFiles(files, path);
      checkDirectory(directory);
      if (stored.length) {
        const replacement = await findRemainingCanvas(files, path, lifetime.signal);
        checkDirectory(directory);
        if (!replacement) throw new Error("项目里需要保留至少一个画布。你可以先新建一个，再删除这个画布。");
        if (!canvases.value.some(canvas => canvas.id === replacement.id)) canvases.value = [...canvases.value, replacement];
      }
      for (const canvas of stored) {
        deletingPanels.add(await ensureCanvas(canvas.id));
        checkDirectory(directory);
      }
      for (const panel of instances.values()) if (panel.canvasId && containsPath(path, panel.canvasId)) deletingPanels.add(panel);
    }
    const removed = action === "delete" ? canvases.value.filter(canvas => containsPath(path, canvas.id)) : [];
    if (removed.length) {
      const replacement = canvases.value.find(canvas => !removed.includes(canvas));
      if (replacement && !entries.value.some(entry => {
        const id = instances.get(entry.key)?.canvasId;
        return id && !containsPath(path, id);
      })) await ensureCanvas(replacement.id);
    }
    await flushSave(async () => {
      checkDirectory(directory);
      if (action === "rename" || action === "move") checkNodeResources(path);
      const affected = canvases.value.filter(canvas => containsPath(path, canvas.id));
      if (action === "mkdir") {
        await files.mkdir(path);
      } else if (action === "copy") {
        const copies = await copyCanvasFiles(files, path, target!);
        checkDirectory(directory);
        if (copies.length) canvases.value = [...canvases.value, ...copies];
      } else if (action === "rename" || action === "move") {
        await renameWithCanvasLocks(directory, path, target!, () => {
          checkDirectory(directory);
          return files.rename(path, target!);
        });
        checkDirectory(directory);
        for (const canvas of affected) {
          const previous = canvas.id;
          const id = `${target}${previous.slice(path.length)}`;
          Object.assign(canvas, { id, name: canvasName(id) });
          for (const panel of instances.values()) panel.syncCanvasPath(previous, id);
        }
        activity.move(path, target);
        for (const entry of entries.value) {
          if (entry.fileName && containsPath(path, entry.fileName)) entry.fileName = `${target}${entry.fileName.slice(path.length)}`;
        }
        canvases.value = [...canvases.value];
      } else {
        for (const panel of deletingPanels) {
          await panel.prepareCanvasDelete();
          checkDirectory(directory);
        }
        await files.remove(path, true);
        checkDirectory(directory);
        activity.move(path);
        // 共享列表移除会同步取消匹配实例的保存；只删除所选路径，不连带清理画布的素材。
        canvases.value = canvases.value.filter(canvas => !affected.includes(canvas));
        await nextTick();
      }
    });
  } finally { fileActionBusy = false; }
}

async function readDocumentNode(...args: Parameters<CanvasInstance["readDocumentNode"]>) {
  if (fileActionBusy) throw new Error("工作区文件正在操作，请稍后重试");
  checkDirectory(args[0]);
  const instance = await ensureCanvas(args[1]);
  checkDirectory(args[0]);
  args[1] = instance.canvasId;
  return instance.readDocumentNode(...args);
}

async function saveDocumentNode(...args: Parameters<CanvasInstance["saveDocumentNode"]>) {
  if (fileActionBusy) throw new Error("工作区文件正在操作，请稍后重试");
  checkDirectory(args[0]);
  const instance = await ensureCanvas(args[1]);
  checkDirectory(args[0]);
  args[1] = instance.canvasId;
  return instance.saveDocumentNode(...args);
}

function cancelSave() {
  for (const panel of instances.values()) panel.cancelSave();
}

function mentionInstance(canvasId: string) {
  canvasId = canonicalCanvasPath(canvasId);
  return [...instances.values()].find(panel => panel.canvasId === canvasId);
}

const mentionSource: MentionCanvasSource = {
  currentCanvasId: () => canvasId.value,
  async canvases(signal) {
    const directory = project.value?.directory;
    const panel = activeInstance.value;
    if (!directory || !panel) return [];
    const callSignal = AbortSignal.any([lifetime.signal, ...(signal ? [signal] : [])]);
    const loaded = await panel.getCanvases(callSignal);
    checkDirectory(directory);
    callSignal.throwIfAborted();
    return loaded.map(canvas => ({ id: canvas.id, name: canvas.id.replace(/\.json$/i, "") }));
  },
  nodes(canvasId, options) {
    const panel = mentionInstance(canvasId);
    if (!panel) return;
    return nextTick().then(() => queryMentionNodes(panel.getMentionNodes(), `${project.value?.directory}:${canvasId}:${panel.getMentionRevision()}`, options));
  },
  outputs(canvasId, nodeId) {
    const panel = mentionInstance(canvasId);
    if (!panel) return;
    const node = panel.findMentionNode(nodeId);
    if (!node) throw new Error("节点已删除，请重新选择");
    return mentionNodeOutputs(node);
  },
  selectCanvas(canvasId, nodeId, outputId) {
    const panel = mentionInstance(canvasId);
    if (!panel) return;
    const node = panel.findMentionNode(nodeId);
    if (!node) throw new Error("节点已删除，请重新选择");
    const directory = project.value?.directory;
    if (!directory) throw new Error("请先打开工作区");
    return createCanvasMention(node, canvasId, outputId, async path => {
      const text = await useWorkspaceFiles(directory).readText(path, 400001);
      if (text.length > 100000) throw new Error("文本引用最多支持 100000 个字符，请缩小内容后重试");
      return text;
    });
  },
};

defineExpose({ canvasId, canvasIds, canvasReady, canvasListReady, collabBlocked, assetsVisible, getCanvasContext, resolveCanvasContext, readDocumentNode, readDocumentNodes, focusDocumentNode, saveDocumentNode, mountDocumentNode, observeDocumentNode, resolveDocumentNodeFile, performFileAction, flushSave, cancelSave,
  addNodeAtPointer: () => activeInstance.value?.addNodeAtPointer(),
  openNodeSearch: () => activeInstance.value?.openNodeSearch(),
  mentionSource,
  get saveBusy() { return fileActionBusy || [...instances.values()].some(panel => panel.saveBusy); },
});
</script>

<style scoped lang="scss">
.canvasHost {
  position: relative;
  width: 100%;
  height: 100%;

  .canvasRuntime {
    position: absolute;
    inset: 0;

    &.backgroundCanvas {
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
    }
  }
}
</style>
