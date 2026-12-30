<template>
  <main class="workspacePage" :class="{ sideToolbar: activePanel === 'canvas' && canvasLayout.side, stackedControls }"
    :data-canvas-layout="activePanel === 'canvas' ? generalSettings.canvasLayoutMode : undefined"
    :data-agent-position="activePanel === 'canvas' ? canvasLayout.agent : undefined"
    :inert="workspaceStore.projectLoadingVisible || !active" :style="agentSpaceStyle">
    <canvasPanel
      :key="JSON.stringify([project?.directory, reloadCount])"
      v-model:selectedTool="selectedTool"
      ref="canvasPanelRef"
      :preferredCanvasId="reloadCanvasId"
      class="canvasPanel"
      :class="{ backgroundPanel: activePanel !== 'canvas' }"
      :inert="activePanel !== 'canvas'"
      :aria-hidden="activePanel !== 'canvas'"
      :active="active && activePanel === 'canvas'"
      :settingsVisible="canvasInteractionBlocked" />
    <!-- 后台项目停用文档面板，避免它的全局快捷键响应当前项目的按键。KeepAlive 内只能有一个子节点，注释不能放进去。 -->
    <keep-alive :key="JSON.stringify([project?.directory, reloadCount])" :max="1">
      <documentPanel
        v-if="active && activePanel === 'document'"
        :key="project?.directory"
        :ref="setDocumentPanel"
        :readNode="readDocumentNode"
        :readNodes="readDocumentNodes"
        :focusNode="focusDocumentNode"
        :mountNode="mountDocumentNode"
        :resolveNodeFile="resolveDocumentNodeFile"
        :observeNode="observeDocumentNode"
        :flushNodes="flushDocumentNodes"
        :fileAction="performFileAction"
        :saveNode="saveDocumentNode" />
    </keep-alive>
    <!-- 有标题栏时，退出（关闭项目标签）和设置都在标题栏上；手机端没有标题栏，才在左上角放这两个按钮。 -->
    <workspaceMenu v-if="!titleBarPlatform" class="workspaceMenu" @openSettings="settingsVisible = true" />
    <div ref="workspaceTools" class="workspaceTools">
      <el-card v-if="activePanel === 'canvas' && canvasLayout.cornerSearch && canvasPanelRef?.canvasId" class="cornerSearch" shadow="never" :bodyStyle="{ display: 'flex', padding: '2px' }">
        <canvasToolButtons :buttons="['search']" placement="bottom" :ready="canvasPanelRef?.canvasReady && !canvasInteractionBlocked" @search="canvasPanelRef?.openNodeSearch()" />
      </el-card>
      <div class="bottomTools" :class="{ topRow: toolsAbove }" :style="{ left: toolsLeft }">
        <el-card v-if="activePanel === 'canvas'" class="toolMenu" shadow="never" :bodyStyle="{ padding: canvasLayout.side ? '4px 2px' : '2px 4px' }">
          <div class="toolMenuContent" role="toolbar" :aria-orientation="canvasLayout.side ? 'vertical' : 'horizontal'" aria-label="画布工具">
            <canvasToolButtons
              v-if="canvasPanelRef"
              v-model:selectedTool="selectedTool"
              v-model:assetsVisible="canvasPanelRef.assetsVisible"
              :buttons="canvasPanelRef.canvasId ? canvasLayout.primary : canvasLayouts.default.primary"
              :placement="canvasLayout.side ? 'right' : toolsAbove ? 'bottom' : 'top'"
              :hasCanvas="!!canvasPanelRef.canvasId"
              :ready="canvasPanelRef.canvasReady && !canvasInteractionBlocked"
              @add="canvasPanelRef?.addNodeAtPointer()"
              @search="canvasPanelRef?.openNodeSearch()" />
            <extensionTools v-if="toolbarTarget" :key="JSON.stringify(toolbarTarget)" point="workspace.toolbar"
              :context="toolbarTarget" :side="canvasLayout.side" />
          </div>
        </el-card>
        <el-tooltip v-if="agentAvailable && !agentVisible" :content="agentLimit ?? agentButtonLabel" :disabled="agentPanel?.attention === 'question'" :triggerKeys="[]"
          :placement="activePanel === 'canvas' && canvasLayout.agent === 'topRight' ? 'bottom' : 'top'" :showArrow="false" :hideAfter="0">
          <el-button
            class="agentButton" :disabled="!!agentLimit"
            :class="{ standalone: activePanel !== 'canvas' }"
            :aria-expanded="agentVisible"
            :aria-label="agentButtonLabel"
            aria-controls="agentPanel"
            @click="agentVisible = true">
            <span class="agentGlass" aria-hidden="true" />
            <span v-if="agentPanel?.attention === 'question'" class="questionBadge" aria-hidden="true">等你确认</span>
            <span v-else-if="agentPanel?.attention === 'reply'" class="replyDot" aria-hidden="true" />
          </el-button>
        </el-tooltip>
      </div>
    </div>
    <!-- 对话面板传送到 body，不随页面隐藏；后台项目用 content-visibility 跳过面板内容，不干扰面板自己的 v-show。
      不用 visibility：它会传给每个子元素，对话很长时每次切换项目都要把两边的整段记录重算样式。opacity 藏起面板自己的底色和边框，后台时带 inert，不挡点击。 -->
    <floatingAgent v-if="agentAvailable && !agentLimit" ref="agentPanel" v-model="agentVisible" :inert="workspaceStore.projectLoadingVisible || !active" :style="active ? undefined : { contentVisibility: 'hidden', opacity: 0 }" @click.capture="trackAgentClick" @resize="agentSpace = $event" />
    <settings ref="settingsDialog" v-model="settingsVisible" />
    <modelInstallDialog v-if="!publicWeb" ref="modelInstaller" />
    <dialog v-if="publicWeb" ref="reconnectDialog" class="reconnectDialog" aria-label="正在恢复协作连接" @cancel.prevent @contextmenu.prevent>
      <div role="status">
        <icon-loader-2 :size="32" aria-hidden="true" />
        正在恢复协作连接…
      </div>
    </dialog>
  </main>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { computed, defineAsyncComponent, effectScope, h, nextTick, onMounted, onScopeDispose, provide, ref, shallowRef, watch, type ComponentPublicInstance, type EffectScope } from "vue";
import { useRouter } from "vue-router";
import axios from "axios";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconLoader2 } from "@tabler/icons-vue";
import settings from "@/components/settings/index.vue";
import modelInstallDialog from "@/components/settings/panels/pluginMarket/modelInstallDialog.vue";
import modelLoginGuide from "@/components/modelLoginGuide.vue";
import { emptyModelHint, type ModelKind } from "@toonflow/nodes-scaffold/nodeAi";
import { generalSettings, settingsOpener, toonflowAccountToken } from "@/stores/settings";
import { brandName, publicWeb } from "@/stores/multiTenant";
import { useTenantFeature } from "@/pages/multiTenant/tenantUi";
import { workspaceTarget } from "./tenantTarget";
import extensionTools from "./components/extensionTools.vue";
import { canvasLayouts } from "@/lib/canvasLayouts";
import { provideWorkspaceProject, useWorkspaceStore, type Project } from "@/stores/workspace";
import { registerWorkspaceControl, waitForControlValue } from "@/lib/mcpControl";
import anonymousData from "@/lib/anonymousData";
import { titleBarPlatform } from "@/lib/platform";
import { disabledReason } from "@toonflow2/webHook/features";
import canvasPanel from "./panels/canvas/canvasHost.vue";
import type { DocumentNodeOptions } from "./panels/canvas/canvasFiles";
import workspaceMenu from "./components/workspaceMenu.vue";
import canvasToolButtons, { type CanvasPointerTool } from "./components/canvasToolButtons.vue";
import floatingAgent from "./components/floatingAgent.vue";

const documentPanel = defineAsyncComponent(() => import("./panels/document/index.vue"));

// 每个打开的项目常驻一个工作区，只有 active 的那个显示并接收按键与 MCP 控制。
const props = defineProps<{ directory: string; active: boolean }>();

const activePanel = ref<"canvas" | "document">("canvas");
const canvasLayout = computed(() => canvasLayouts[generalSettings.value.canvasLayoutMode]);
const selectedTool = ref<CanvasPointerTool>("move");
const sideButtonEvents = ["mousedown", "mouseup", "auxclick"] as const;
// 鼠标侧键会直接触发原生历史导航，需在 DOM 事件阶段拦截，避免生成中的工作区被误关闭。
function preventSideButtonNavigation(event: MouseEvent) {
  if (event.button === 3 || event.button === 4) event.preventDefault();
}
onMounted(() => {
  anonymousData.track("workspace.canvas");
  for (const eventName of sideButtonEvents) window.addEventListener(eventName, preventSideButtonNavigation, true);
});
onScopeDispose(() => {
  for (const eventName of sideButtonEvents) window.removeEventListener(eventName, preventSideButtonNavigation, true);
});
const workspaceStore = useWorkspaceStore();
// 本工作区固定绑定自己的项目，后台运行时读写和保存不跟随当前选中的标签。
// 关闭标签时项目先移出列表、随后才卸载，期间保留上一次的值，避免误判为目录已切换。
const project = computed<Project | null>(previous => workspaceStore.openedProjects.find(item => item.directory === props.directory) ?? previous ?? null);
provideWorkspaceProject(project);
const agentPanelEnabled = useTenantFeature("agent.panel");
const agentAvailable = computed(() => !publicWeb.value || agentPanelEnabled.value);
const agentLimit = disabledReason("agent");
const agentVisible = ref(!agentLimit);
const agentSpace = ref({ width: 0, height: 0 });
const agentSpaceStyle = computed(() => agentAvailable.value && agentVisible.value ? {
  "--agentWidth": `${agentSpace.value.width}px`,
  "--agentHeight": `${agentSpace.value.height}px`,
} : undefined);
const settingsVisible = ref(false);
const settingsDialog = ref<InstanceType<typeof settings>>();
const modelInstaller = ref<InstanceType<typeof modelInstallDialog>>();
const canvasPanelRef = ref<InstanceType<typeof canvasPanel>>();
const reconnectDialog = ref<HTMLDialogElement>();
const reconnecting = computed(() => props.active && !!canvasPanelRef.value?.collabBlocked);
const canvasInteractionBlocked = computed(() => workspaceStore.projectLoadingVisible || reconnecting.value || settingsVisible.value || !!modelInstaller.value?.visible);
function blockInput(event: Event) {
  if (!reconnecting.value) return;
  event.stopImmediatePropagation();
  if (event.cancelable) event.preventDefault();
}
// 快捷键须先于子组件拦截。手势只在锁定期间拦截，松手仍可结束已有拖动。
if (publicWeb.value) {
  window.addEventListener("keydown", blockInput, true);
  onScopeDispose(() => window.removeEventListener("keydown", blockInput, true));
}
// 原生模态层同时阻止正文编辑器、设置和其他传送到 body 的弹层接收输入，保留原来的编辑现场。
watch([reconnecting, reconnectDialog], ([blocked, dialog], _, onCleanup) => {
  if (!blocked || !dialog) return;
  const controller = new AbortController();
  for (const event of ["paste", "beforeinput", "drop", "pointermove", "mousemove", "touchmove", "wheel"]) {
    window.addEventListener(event, blockInput, { capture: true, passive: false, signal: controller.signal });
  }
  dialog.showModal();
  onCleanup(() => {
    controller.abort();
    dialog.close();
  });
}, { flush: "post" });
provide("openSettingsPanel", (id: string) => settingsDialog.value?.openPanel(id));
provide("openModelInstaller", (id: string) => modelInstaller.value?.open(id));
// 多租户成员不能自己添加模型：节点的模型列表为空时提示联系管理员，不显示单机的配置与登录引导。
const memberModelGuide = ({ modelType = "text" }: { modelType?: ModelKind }) => h("span", emptyModelHint(modelType));
provide("modelLoginGuide", computed(() => publicWeb.value ? memberModelGuide : !toonflowAccountToken.value ? modelLoginGuide : undefined));
const toolbarTarget = computed(() => props.active && !canvasInteractionBlocked.value
  ? workspaceTarget(project.value?.directory, canvasPanelRef.value?.canvasId) : undefined);
const workspaceTools = ref<HTMLElement>();
const controlsCard = shallowRef<HTMLElement>();
const stackedControls = ref(false);
const toolsAbove = ref(false);
const toolsLeft = ref<string>();
provide("canvasControlsCard", controlsCard);
provide("stackedCanvasControls", stackedControls);

// 两组工具分属画布和工作区。按同一套界面像素计算，停靠 Agent、切换触屏或增减扩展按钮时重新排布。
watch([workspaceTools, controlsCard], ([workspace, card], _, onCleanup) => {
  const tools = workspace?.querySelector<HTMLElement>(".bottomTools");
  const menu = tools?.querySelector<HTMLElement>(".toolMenu");
  if (!workspace || !card || !tools || !menu) return;
  const canvasMenu = card.closest(".vue-flow")?.querySelector<HTMLElement>(".canvasMenuPanel");
  const layout = () => {
    const start = 15 + card.offsetWidth + 12;
    const end = workspace.clientWidth - 15 - tools.offsetWidth;
    // 矮窗优先用画布菜单右侧的空位，避免两排底栏挤掉生成提示词。
    toolsAbove.value = start > end && workspace.clientHeight < 400 && !!canvasMenu &&
      canvasMenu.offsetLeft + canvasMenu.offsetWidth + 12 <= end;
    stackedControls.value = start > end && !toolsAbove.value;
    // 优先保持主工具栏居中，紧凑时向右让出左栏和间距，连同 Agent 按钮也放不下才分行。
    const centered = (workspace.clientWidth - menu.offsetWidth) / 2;
    const left = toolsAbove.value ? end : Math.max(stackedControls.value ? 15 : start, Math.min(centered, end));
    toolsLeft.value = `${left + tools.offsetWidth / 2}px`;
  };
  const observer = new ResizeObserver(layout);
  for (const element of [workspace, card, tools, menu]) observer.observe(element);
  if (canvasMenu) observer.observe(canvasMenu);
  layout();
  onCleanup(() => {
    observer.disconnect();
    stackedControls.value = false;
    toolsAbove.value = false;
    toolsLeft.value = undefined;
  });
}, { flush: "post" });

const agentPanel = ref<InstanceType<typeof floatingAgent>>();
let returnAgentFocus = false;
function trackAgentClick(event: MouseEvent) {
  // 键盘、读屏激活按钮时回焦。鼠标关闭后避免入口按钮接管画布的空格键。
  returnAgentFocus = event.detail === 0;
}
watch(agentVisible, (visible) => {
  if (!props.active || (!visible && !returnAgentFocus)) return;
  const target = visible ? agentPanel.value?.panelElement : workspaceTools.value?.querySelector<HTMLElement>(".agentButton");
  target?.focus({ preventScroll: true });
}, { flush: "post" });
const agentButtonLabel = computed(() => {
  const status = agentPanel.value?.attention;
  const label = `打开 ${brandName.value} 对话`;
  return status ? `${label} · ${status === "question" ? translate("等你确认") : translate("有新回复")}` : label;
});
// 浮在画布上的面板，画布用底部“+”加节点时避开：对话面板（停靠或关闭时不压在画布上）、右上角搜索、底部工具条和对话按钮。
provide("canvasOverlays", () => [agentPanel.value?.panelElement, ...workspaceTools.value?.querySelectorAll(".cornerSearch, .toolMenu, .agentButton") ?? []]);
// 加载遮罩只由显示中的项目驱动，后台项目加载不遮挡当前项目。
watch([() => props.active, () => canvasPanelRef.value?.canvasListReady], ([active, ready]) => {
  if (active) workspaceStore.projectLoading = !ready;
}, { immediate: true });
onScopeDispose(() => { if (props.active) workspaceStore.projectLoading = false; });
// 关闭标签前由标题栏调用、离开工作区前由 host 的路由守卫调用，保存本项目未完成的修改。
workspaceStore.leaveChecks.set(props.directory, confirmLeave);
onScopeDispose(() => { if (workspaceStore.leaveChecks.get(props.directory) === confirmLeave) workspaceStore.leaveChecks.delete(props.directory); });
const documentPanelCache = shallowRef<{ directory: string; instance: InstanceType<typeof documentPanel> }>();
const documentPanelRef = computed(() => documentPanelCache.value?.directory === project.value?.directory ? documentPanelCache.value?.instance : undefined);
watch(() => project.value?.directory, () => {
  documentPanelCache.value?.instance.cancelSave();
  documentPanelCache.value = undefined;
}, { flush: "sync" });
function setDocumentPanel(value: Element | ComponentPublicInstance | null) {
  const directory = project.value?.directory;
  // KeepAlive 失活会清空模板 ref，保留同一工作区实例以协调后台文档保存和文件操作。
  if (value && directory) documentPanelCache.value = { directory, instance: value as InstanceType<typeof documentPanel> };
}
provide("canvas", () => canvasPanelRef.value?.getCanvasContext());
provide("mentionCanvas", () => canvasPanelRef.value?.mentionSource);
provide("focusDocumentNode", async (directory: string, canvasPath: string, nodeId: string) => {
  await focusDocumentNode(directory, canvasPath, nodeId);
});
provide("activateCanvasPanel", () => switchPanel("canvas"));
provide("workspacePanel", { active: activePanel, switch: switchPanel });
provide("performWorkspaceFileAction", (directory: string, action: "copy" | "rename" | "move" | "delete", path: string, target?: string, entryType: "canvas" | "directory" = "canvas") =>
  documentPanelRef.value ? documentPanelRef.value.performFileAction(directory, action, path, target, entryType) : performFileAction(directory, action, path, target));

const controlLifetime = new AbortController();
onScopeDispose(() => {
  controlLifetime.abort(new Error("工作区已关闭"));
  // 离开守卫已完成保存，先释放文档观察者，避免画布卸载被当成节点删除。
  documentPanelRef.value?.cancelSave();
});
const workspaceControl: Parameters<typeof registerWorkspaceControl>[0] = {
  getState: () => ({
    directory: project.value?.directory ?? null,
    canvasId: canvasPanelRef.value?.canvasId || null,
    canvasIds: canvasPanelRef.value?.canvasIds ?? [],
    panel: activePanel.value,
    tools: canvasPanelRef.value?.canvasReady ? canvasPanelRef.value.getCanvasContext()?.tools ?? [] : [],
    document: documentPanelRef.value?.getDocument(false),
  }),
  flushSave,
  async call(request, signal) {
    const directory = project.value?.directory;
    if (!directory) throw new Error("请先打开工作区");
    const callSignal = AbortSignal.any([signal, controlLifetime.signal]);
    const checkDirectory = () => {
      callSignal.throwIfAborted();
      if (directory !== project.value?.directory) throw new Error("工作区已切换，本次调用已停止");
    };
    checkDirectory();
    if (request.name === "switchPanel") {
      if (request.args.panel !== "canvas" && request.args.panel !== "document") throw new Error("未知面板");
      if (!(await switchPanel(request.args.panel))) throw new Error("面板切换失败，请检查文档是否保存成功");
      if (request.args.panel === "document") await waitForControlValue(() => documentPanelRef.value?.ready ? documentPanelRef.value : undefined, callSignal);
      checkDirectory();
      return { panel: activePanel.value };
    }
    if (["getDocument", "openDocument", "writeDocument"].includes(request.name)) {
      if (!(await switchPanel("document"))) throw new Error("文档面板无法打开");
      const panel = await waitForControlValue(() => documentPanelRef.value?.ready ? documentPanelRef.value : undefined, callSignal);
      checkDirectory();
      if (request.name === "openDocument") await panel.openDocument(request.args, callSignal);
      if (request.name === "writeDocument") await panel.writeDocument(request.args, callSignal);
      checkDirectory();
      return panel.getDocument();
    }
    const context = request.canvasId ? await canvasPanelRef.value?.resolveCanvasContext(request.canvasId, callSignal) : await waitForControlValue(
      () => (canvasPanelRef.value?.canvasReady || (!canvasPanelRef.value?.canvasId && canvasPanelRef.value?.canvasListReady) ? canvasPanelRef.value.getCanvasContext() : undefined),
      callSignal
    );
    checkDirectory();
    if (!context) throw new Error("目标画布不可用");
    return context.call({ name: request.name, args: request.args }, callSignal);
  },
};
// MCP 一次只控制一个工作区，标题栏的设置按钮也只打开这个工作区的设置，跟随显示中的项目登记与注销。
let controlScope: EffectScope | undefined;
const openSettings = () => { settingsVisible.value = true; };
watch(() => props.active, active => {
  controlScope?.stop();
  controlScope = active ? effectScope() : undefined;
  controlScope?.run(() => {
    registerWorkspaceControl(workspaceControl);
    settingsOpener.value = openSettings;
    onScopeDispose(() => { if (settingsOpener.value === openSettings) settingsOpener.value = undefined; });
  });
}, { immediate: true });
onScopeDispose(() => controlScope?.stop());

async function flushSave() {
  await documentPanelRef.value?.flushSave();
  await canvasPanelRef.value?.flushSave();
}

// “仍然退出”丢弃这次未保存的修改：画布和文档停止保存，再显示本项目时按磁盘重新载入，保存随新实例恢复。
// 重新载入后回到丢弃前显示的画布，它已不存在时照常打开第一个。
let discarded = false;
const reloadCount = ref(0);
const reloadCanvasId = ref<string>();
function reloadDiscarded() {
  if (!discarded) return;
  discarded = false;
  reloadCanvasId.value = canvasPanelRef.value?.canvasId || undefined;
  documentPanelCache.value = undefined;
  reloadCount.value++;
}
watch(() => props.active, active => { if (active) reloadDiscarded(); });
// 选了“仍然退出”却被其他项目拦下、仍停在本项目时，立即重新载入。
const router = useRouter();
onScopeDispose(router.afterEach(() => {
  if (props.active && router.currentRoute.value.path === "/workspace") reloadDiscarded();
}));

async function confirmLeave() {
  // 已丢弃修改的项目不再保存，也不拦截离开。
  if (discarded) return true;
  if (canvasPanelRef.value?.saveBusy) {
    ElMessage.warning("画布操作尚未完成，请稍后退出");
    return false;
  }
  try {
    await flushSave();
    return true;
  } catch (error) {
    const message = axios.isAxiosError<{ message?: string }>(error)
      ? error.response?.data?.message || error.message
      : error instanceof Error
      ? error.message
      : translate("项目保存失败");
    // 原因自带句号时去掉，避免拼出“。。”；同时有几个项目没存上时逐个询问，写明是哪个项目。
    const reason = message.trim().replace(/[。.]+$/, "");
    const name = project.value?.name || props.directory;
    const leave = await ElMessageBox.confirm(`无法保存项目“${name}”：${reason}。仍然退出将丢弃尚未保存的修改。`, "项目未保存", {
      type: "warning",
      confirmButtonText: "仍然退出",
      cancelButtonText: "留在项目",
      closeOnClickModal: false,
    }).then(
      () => true,
      () => false
    );
    if (leave) {
      documentPanelRef.value?.cancelSave();
      canvasPanelRef.value?.cancelSave();
      discarded = true;
    }
    return leave;
  }
}

async function switchPanel(value: string | number | boolean) {
  if (value !== "canvas" && value !== "document") return false;
  try {
    if (activePanel.value === "document") await documentPanelRef.value?.flushSave();
    const changed = activePanel.value !== value;
    activePanel.value = value;
    await nextTick();
    if (changed) anonymousData.track(value === "canvas" ? "workspace.canvas" : "workspace.document");
    return true;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "文本保存失败");
    return false;
  }
}

function readDocumentNode(directory: string, canvasPath: string, nodeId: string) {
  if (!canvasPanelRef.value) throw new Error("画布尚未就绪");
  return canvasPanelRef.value.readDocumentNode(directory, canvasPath, nodeId);
}

function readDocumentNodes(directory: string, options?: DocumentNodeOptions) {
  if (!canvasPanelRef.value) throw new Error("画布尚未就绪");
  return canvasPanelRef.value.readDocumentNodes(directory, options);
}

async function focusDocumentNode(directory: string, canvasPath: string, nodeId: string) {
  if (!directory || project.value?.directory !== directory) throw new Error("工作目录已切换，请重新选择节点");
  if (!await switchPanel("canvas")) throw new Error("画布面板无法打开");
  if (!canvasPanelRef.value) throw new Error("画布尚未就绪");
  await canvasPanelRef.value.focusDocumentNode(directory, canvasPath, nodeId);
}

function mountDocumentNode(directory: string, canvasPath: string, nodeId: string, target: HTMLElement) {
  if (!canvasPanelRef.value) throw new Error("画布尚未就绪");
  return canvasPanelRef.value.mountDocumentNode(directory, canvasPath, nodeId, target);
}

function resolveDocumentNodeFile(directory: string, path: string) {
  if (!canvasPanelRef.value) throw new Error("画布尚未就绪");
  return canvasPanelRef.value.resolveDocumentNodeFile(directory, path);
}

function observeDocumentNode(directory: string, canvasPath: string, nodeId: string, onState: (state: { dirty: boolean; error: string; deleted: boolean }) => void) {
  if (!canvasPanelRef.value) throw new Error("画布尚未就绪");
  return canvasPanelRef.value.observeDocumentNode(directory, canvasPath, nodeId, onState);
}

async function flushDocumentNodes() {
  if (!canvasPanelRef.value) throw new Error("画布尚未就绪");
  await canvasPanelRef.value.flushSave();
}

function performFileAction(directory: string, action: "copy" | "rename" | "move" | "delete", path: string, target?: string, nodeId?: string) {
  if (!canvasPanelRef.value) throw new Error("画布尚未就绪");
  return canvasPanelRef.value.performFileAction(directory, action, path, target, nodeId);
}

function saveDocumentNode(directory: string, canvasPath: string, nodeId: string, handleId: string, text: string, expectedText?: string) {
  if (!canvasPanelRef.value) throw new Error("画布尚未就绪");
  return canvasPanelRef.value.saveDocumentNode(directory, canvasPath, nodeId, handleId, text, expectedText);
}
</script>

<style scoped lang="scss">
// 围绕原 background-position 缩放亮点，保留尺寸和位置同时变化时的轨迹。
@function shineTransform($x, $y, $width, $height) {
  @return translate($x - 50%, $y - 50%) scale($width, $height) translate(50% - $x, 50% - $y);
}

.reconnectDialog {
  inset: 0;
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: none;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--el-text-color-primary);
  touch-action: none;
  overscroll-behavior: contain;
  cursor: wait;

  &::backdrop { background: var(--el-mask-color); }
  &[open] { display: grid; place-items: center; }
  div {
    display: grid;
    justify-items: center;
    gap: 12px;
    font-size: 14px;
    svg {
      color: var(--el-color-primary);
      @media (prefers-reduced-motion: no-preference) { animation: reconnectSpin 1s linear infinite; }
    }
  }
}

@keyframes reconnectSpin {
  to { transform: rotate(1turn); }
}

.workspacePage {
  position: relative;
  width: 100%;
  height: var(--appContentHeight);
  background-color: var(--el-bg-color);

  :deep(.workspaceMenu > .el-card),
  :deep(.canvasMenu),
  :deep(.canvasControlsCard),
  :deep(.panelSwitcher),
  .cornerSearch,
  .toolMenu {
    background: color-mix(in srgb, var(--el-bg-color-overlay) 70%, transparent);
    backdrop-filter: blur(6px);
    border-color: var(--el-border-color-light);
    box-shadow: var(--el-box-shadow-light);
  }

  .canvasPanel {
    position: absolute;
    inset: 0;
    width: calc(100% - var(--agentWidth, 0px));
    height: calc(100% - var(--agentHeight, 0px));
    container: canvasWorkspace / inline-size;

    &.backgroundPanel {
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
    }
  }

  .workspaceMenu {
    position: absolute;
    zoom: calc(var(--controlZoom) / var(--uiZoom));
    top: 15px;
    left: 15px;
    z-index: 5;
  }

  &[data-canvas-layout="default"] .workspaceTools .bottomTools {
    width: max-content;
    .agentButton { position: relative; left: auto; }
  }

  &.sideToolbar {
    .workspaceTools .bottomTools {
      display: contents;

      .toolMenu {
        position: absolute;
        top: 50%;
        left: 15px;
        z-index: 5;
        transform: translateY(-50%);

        .toolMenuContent {
          flex-direction: column;
        }
      }

      .agentButton {
        right: 15px;
        bottom: 15px;
        left: auto;
        z-index: 5;
      }
    }

    :deep(.menuExtension) {
      left: 54px;
      .assetLibrary { max-width: calc(100cqw - 84px); }
    }
  }

  &[data-agent-position="topRight"] {
    .workspaceTools .bottomTools .agentButton {
      top: 15px;
      bottom: auto;
      .questionBadge { top: calc(100% + 6px); bottom: auto; }
    }
  }

  // 新结果紧邻右上角工具。顶部已被占用时，移到下一行，不遮住按钮或余额。
  &:has(.cornerSearch) :deep(.canvasResultPanel),
  &[data-agent-position="topRight"]:has(.agentButton) :deep(.canvasResultPanel) {
    right: 50px;
  }
  &:has(.bottomTools.topRow) :deep(.canvasResultPanel),
  &:has(.balanceMenuPanel .balanceItem) :deep(.canvasResultPanel) {
    top: 50px;
  }
  @container canvasWorkspace (max-width: 480px) {
    :deep(.canvasResultPanel) { top: 50px; }
  }
  @container canvasWorkspace (max-width: 1040px) {
    &:has(.balanceMenuPanel .balanceItem) :deep(.canvasResultPanel) { top: 86px; }
  }

  @container canvasWorkspace (min-width: 1041px) {
    &:has(.cornerSearch) :deep(.balanceMenuPanel),
    &[data-agent-position="topRight"]:has(.agentButton) :deep(.balanceMenuPanel) {
      right: 50px;
      max-width: calc(50% - 140px);
    }
  }

  @container workspaceTools (max-width: 390px) {
    &[data-agent-position="bottomRight"] .workspaceTools .bottomTools .agentButton { bottom: 65px; }
  }

  .workspaceTools {
    position: absolute;
    inset: 0 0 var(--agentHeight, 0px);
    width: calc(100% - var(--agentWidth, 0px));
    container: workspaceTools / inline-size;
    pointer-events: none;

    .cornerSearch {
      position: absolute;
      top: 15px;
      right: 15px;
      z-index: 5;
      pointer-events: auto;
    }

    .bottomTools {
      position: absolute;
      bottom: 15px;
      left: 50%;
      z-index: 5;
      display: flex;
      align-items: center;
      gap: 8px;
      transform: translateX(-50%);
      pointer-events: auto;
      &.topRow { top: 15px; bottom: auto; }

      .toolMenu {
        flex-shrink: 0;
        transition: none;

        .toolMenuContent {
          display: flex;
          align-items: center;
          gap: 2px;
        }
      }

      .agentButton {
        position: absolute;
        left: calc(100% + 8px);
        width: 30px;
        height: 30px;
        flex-shrink: 0;
        margin: 0;
        padding: 0;
        border: 1px solid color-mix(in srgb, #6edfdc 30%, var(--el-border-color-light));
        border-radius: 50%;
        background: linear-gradient(145deg, color-mix(in srgb, #96f9f0 15%, var(--el-bg-color-overlay)), var(--el-bg-color-overlay) 65%,
          color-mix(in srgb, #8588ff 18%, var(--el-bg-color-overlay)));
        box-shadow: inset 0 1px 0 #ffffff52;
        color: #f4fffe;
        overflow: visible;
        isolation: isolate;
        transition: transform 180ms ease, box-shadow 180ms ease, border-color 180ms ease;

        &.standalone {
          position: relative;
          left: auto;
        }

        &::before,
        .agentGlass {
          position: absolute;
          inset: 3px;
          border-radius: 50%;
          pointer-events: none;
        }

        &::before {
          content: "";
          z-index: -2;
          background: radial-gradient(ellipse at 22% 15%, #adfff0, transparent 50%), radial-gradient(ellipse at 85% 85%, #b29aff, transparent 55%),
            radial-gradient(ellipse at 85% 20%, #25dccc, transparent 50%), linear-gradient(150deg, #10aec1, #3765c6 60%, #765bd3);
          animation: agentFlow 5.4s linear infinite;
          filter: saturate(1.05);
          transition: filter 180ms ease;
        }

        .agentGlass {
          z-index: -1;
          overflow: hidden;
          background: radial-gradient(ellipse at 32% 18%, #ffffff99, transparent 42%), radial-gradient(ellipse at 65% 95%, #17246070, transparent 65%);

          &::before, &::after {
            content: "";
            position: absolute;
            inset: 0;
          }
          &::before {
            background: radial-gradient(ellipse 12% 18% at 50% 50%, #ffffffa6, #d3fff773 35%, transparent 80%);
            transform: shineTransform(75%, 85%, 1.6, 1.6);
            animation: agentShine 3.2s linear infinite;
          }
          &::after {
            border-radius: 50%;
            box-shadow: inset 0 0 0 1px #ffffff52, inset 0 2px 3px #ffffff80, inset 0 -3px 6px #16305b73;
          }
        }

        &:hover::before {
          filter: saturate(1.2);
        }

        &:hover {
          transform: translateY(-1px);
          border-color: #87f2eb99;
          box-shadow: inset 0 1px 0 #ffffff70;
        }

        &:active {
          transform: scale(0.95);
        }

        &:focus-visible {
          outline: 2px solid var(--el-color-primary);
          outline-offset: 3px;
        }

        .questionBadge {
          position: absolute;
          right: -3px;
          bottom: calc(100% + 6px);
          padding: 4px 7px;
          border-radius: var(--el-border-radius-base);
          color: var(--el-bg-color);
          background: var(--el-text-color-primary);
          box-shadow: var(--el-box-shadow-light);
          font-size: 12px;
          line-height: 16px;
          white-space: nowrap;
        }
        .replyDot {
          position: absolute;
          top: 0;
          right: 0;
          width: 8px;
          height: 8px;
          border-radius: 50%;
          background: var(--el-color-danger);
          box-shadow: 0 0 0 2px var(--el-bg-color);
        }

        .agentLogo {
          width: 24px;
          height: 24px;
          flex-shrink: 0;
          background: currentColor;
          mask-size: contain;
          mask-position: center;
          mask-repeat: no-repeat;
        }

        @media (prefers-reduced-motion: reduce) {
          transition: none;

          &::before,
          .agentGlass::before {
            animation: none;
          }
        }
      }
    }
  }
}

@keyframes agentFlow {
  from {
    transform: rotate(0deg) scale(1);
  }
  25% {
    transform: rotate(90deg) scale(1.06, 1.02);
  }
  50% {
    transform: rotate(180deg) scale(1.02, 1.06);
  }
  75% {
    transform: rotate(270deg) scale(1.05, 1.03);
  }
  to {
    transform: rotate(360deg) scale(1);
  }
}

@keyframes agentShine {
  0%, 100% { transform: shineTransform(75%, 85%, 1.6, 1.6); }
  12.5% { transform: shineTransform(40%, 98%, 1.7, 1.5); }
  25% { transform: shineTransform(10%, 75%, 1.8, 1.4); }
  37.5% { transform: shineTransform(2%, 40%, 1.7, 1.5); }
  50% { transform: shineTransform(25%, 10%, 1.6, 1.6); }
  62.5% { transform: shineTransform(60%, 2%, 1.5, 1.7); }
  75% { transform: shineTransform(95%, 25%, 1.4, 1.8); }
  87.5% { transform: shineTransform(98%, 60%, 1.5, 1.7); }
}
</style>
