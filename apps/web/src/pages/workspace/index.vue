<template>
  <main class="workspacePage" :inert="workspaceStore.projectLoadingVisible" :style="{ '--agentWidth': `${agentVisible ? agentWidth : 0}px`, '--agentOverlayWidth': `${agentOverlayWidth}px` }">
    <canvasPanel
      :key="workspaceStore.project?.directory"
      v-model:selectedTool="selectedTool"
      ref="canvasPanelRef"
      class="canvasPanel"
      :class="{ backgroundPanel: activePanel !== 'canvas' }"
      :inert="activePanel !== 'canvas'"
      :aria-hidden="activePanel !== 'canvas'"
      :active="activePanel === 'canvas'"
      :settingsVisible="settingsVisible" />
    <keep-alive :key="workspaceStore.project?.directory" :max="1">
      <documentPanel
        v-if="activePanel === 'document'"
        :key="workspaceStore.project?.directory"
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
    <harnessPanel
      v-if="activePanel === 'harness'"
      class="harnessPanelRoot" />
    <pipelinePanel
      v-if="activePanel === 'pipeline'"
      class="pipelinePanelRoot" />
    <worldStatePanel
      v-if="activePanel === 'worldState'"
      class="wsPanelRoot" />
    <roleCenterPanel
      v-if="activePanel === 'roleCenter'"
      class="rcPanelRoot" />
    <assetLibraryPanel
      v-if="activePanel === 'assetLibrary'"
      class="alPanelRoot" />
    <revenuePanel
      v-if="activePanel === 'revenue'"
      class="rvPanelRoot" />
    <workbenchPanel
      v-if="activePanel === 'workbench'"
      class="wbPanelRoot" />
    <inspectPanel
      v-if="activePanel === 'inspect'"
      class="insPanelRoot" />
    <guidePanel
      v-if="activePanel === 'guide'"
      class="gdPanelRoot" />
    <storyboardPanel
      v-if="activePanel === 'storyboard'"
      class="sbPanelRoot" />
    <novelPanel
      v-if="activePanel === 'novel'"
      class="nvPanelRoot" />
    <promptPanel
      v-if="activePanel === 'prompt'"
      class="ptPanelRoot" />
    <complianceHubPanel
      v-if="activePanel === 'complianceHub'"
      class="chPanelRoot" />
    <growthHubPanel
      v-if="activePanel === 'growthHub'"
      class="ghPanelRoot" />
    <businessHubPanel
      v-if="activePanel === 'businessHub'"
      class="bhPanelRoot" />
    <ecoHubPanel
      v-if="activePanel === 'ecoHub'"
      class="ehPanelRoot" />
    <workspaceMenu class="workspaceMenu" @openSettings="settingsVisible = true" />
    <div class="workspaceTools">
      <el-segmented :modelValue="activePanel" class="panelSwitcher" :options="panelOptions" size="small" aria-label="切换面板" @change="switchPanel">
        <template #default="{ item }">
          <span class="panelOption">
            <component :is="item.icon" :size="15" aria-hidden="true" />
            {{ item.label }}
          </span>
        </template>
      </el-segmented>

      <!-- LibTV 风格模型选择胶囊条 -->
      <div class="modelSwitcher" role="radiogroup" aria-label="选择默认模型">
        <button
          v-for="m in topModelOptions"
          :key="m.id"
          class="modelPill"
          :class="{ active: selectedModel === m.id }"
          :title="m.desc"
          @click="selectModel(m.id)">
          <component :is="m.icon" :size="16" />
          <span class="modelPillLabel">{{ m.label }}</span>
          <span class="modelPillBadge" v-if="m.badge">{{ m.badge }}</span>
        </button>
      </div>

      <!-- LibTV 风格功能快速启动圆形图标组 -->
      <div class="quickActions" role="toolbar" aria-label="快速启动">
        <el-tooltip v-for="a in quickActionOptions" :key="a.key" :content="a.label" placement="top" :showArrow="false">
          <button class="quickActionBtn" @click="triggerQuickAction(a.key)" :aria-label="`快速启动 ${a.label}`">
            <component :is="a.icon" :size="22" />
          </button>
        </el-tooltip>
      </div>

      <div class="bottomTools">
        <el-card v-if="activePanel === 'canvas'" class="toolMenu" shadow="never" :bodyStyle="{ padding: '2px 4px' }">
          <div class="toolMenuContent" role="toolbar" aria-label="画布工具">
            <el-tooltip content="添加节点" placement="top" :showArrow="false" :hideAfter="0" :enterable="false" :triggerKeys="[]">
              <el-button class="toolButton addNodeButton" :disabled="!canvasPanelRef?.canvasReady || settingsVisible" aria-label="添加节点" aria-haspopup="menu" @click="canvasPanelRef?.addNodeAtPointer()">
                <icon-plus :size="18" aria-hidden="true" />
              </el-button>
            </el-tooltip>
            <el-tooltip :content="selectedTool === 'move' ? '移动工具，点击切换为抓手' : '抓手工具，点击切换为移动'" placement="top" :showArrow="false" :hideAfter="0" :enterable="false" :triggerKeys="[]">
              <el-button
                class="toolButton"
                text
                :type="selectedTool === 'hand' ? 'primary' : 'default'"
                :aria-pressed="selectedTool === 'hand'"
                aria-label="切换抓手/移动工具"
                @click="selectedTool = selectedTool === 'move' ? 'hand' : 'move'">
                <component :is="selectedTool === 'move' ? IconPointer : IconHandStop" :size="18" aria-hidden="true" />
              </el-button>
            </el-tooltip>
            <el-tooltip content="搜索节点" placement="top" :showArrow="false" :hideAfter="0" :enterable="false" :triggerKeys="[]">
              <el-button class="toolButton" text :disabled="!canvasPanelRef?.canvasReady || settingsVisible" aria-label="搜索节点" @click="canvasPanelRef?.openNodeSearch()">
                <icon-search :size="18" aria-hidden="true" />
              </el-button>
            </el-tooltip>
            <el-tooltip :showArrow="false" content="帮助" placement="top" :hideAfter="0" :enterable="false" :triggerKeys="[]" :disabled="helpVisible">
              <span class="toolTrigger">
                <el-popover v-model:visible="helpVisible" trigger="click" placement="top-end" :width="196">
                  <template #reference>
                    <el-button class="toolButton" text aria-label="帮助">
                      <icon-help :size="18" />
                    </el-button>
                  </template>
                  <div class="helpMenu">
                    <el-button
                      class="helpAction"
                      tag="a"
                      text
                      :icon="IconBook"
                      href="https://qcn7xdsqgc4z.feishu.cn/docx/RXFqdgR2Xo0dXZxGfd0cZCGgnwf"
                      target="_blank"
                      rel="noopener noreferrer"
                      @click="helpVisible = false">
                      使用教程
                    </el-button>
                    <el-button
                      class="helpAction"
                      tag="a"
                      text
                      :icon="IconBug"
                      href="https://docs.qq.com/smartsheet/form/EmvmQBrmlPmr%2Fss_vsqk2v%2FvhiGzE?tab=ss_vsqk2v"
                      target="_blank"
                      rel="noopener noreferrer"
                      title="名导漫剧创客AI 需求/BUG反馈表"
                      @click="helpVisible = false">
                      汇报 BUG
                    </el-button>
                    <el-button class="helpAction" text :icon="IconBrandWechat" @click="showContact('community')">加入交流群</el-button>
                    <el-button class="helpAction" text :icon="IconBriefcase" @click="showContact('business')">商务合作</el-button>
                  </div>
                </el-popover>
              </span>
            </el-tooltip>
          </div>
        </el-card>
        <el-tooltip v-if="!agentVisible" content="名导漫剧创客AI Agent" placement="top" :showArrow="false" :hideAfter="0">
          <el-button
            class="agentButton"
            :class="{ standalone: activePanel !== 'canvas' }"
            :aria-expanded="agentVisible"
            aria-label="名导漫剧创客AI Agent"
            aria-controls="agentPanel"
            @click="agentVisible = !agentVisible"></el-button>
        </el-tooltip>
      </div>
    </div>
    <floatingAgent
      v-model="agentVisible"
      :inert="workspaceStore.projectLoadingVisible"
      @resize="agentWidth = $event"
      @overlay="agentOverlayWidth = $event" />
    <settings ref="settingsDialog" v-model="settingsVisible" />
    <el-dialog v-model="contactVisible" :title="contactInfo.title" width="min(360px, calc(100vw - 32px))" alignCenter appendToBody>
      <div class="contactContent">
        <q-r-code
          :value="contactInfo.url"
          :size="192"
          type="svg"
          color="#000000"
          bgColor="#ffffff"
          borderless
          role="img"
          :aria-label="`${contactInfo.title}二维码`" />
        <p class="contactTip">{{ contactInfo.tip }}</p>
      </div>
    </el-dialog>
  </main>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { computed, defineAsyncComponent, nextTick, onMounted, onScopeDispose, provide, ref, shallowRef, watch, type ComponentPublicInstance } from "vue";
import { onBeforeRouteLeave } from "vue-router";
import axios from "axios";
import { IconVector, IconFileText, IconPointer, IconHandStop, IconPlus, IconSearch, IconHelp, IconBook, IconBug, IconBrandWechat, IconBriefcase, IconCpu, IconAssembly, IconWorld, IconUsers, IconDatabase, IconSparkles, IconVideo, IconPhoto, IconMusic, IconFileText as IconFileTextAlt, IconCut, IconRobot, IconChartLine, IconLayoutDashboard, IconStethoscope, IconCompass, IconMovie, IconBook2, IconWand, IconShieldCheck, IconTrendingUp, IconBriefcase2, IconAffiliate } from "@tabler/icons-vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { QRCode } from "tdesign-vue-next";
import settings from "@/components/settings/index.vue";
import modelLoginGuide from "@/components/modelLoginGuide.vue";
import { multiTenantEnabled, toonflowAccountToken, saveSettings, settings as settingsData } from "@/stores/settings";
import { useWorkspaceStore } from "@/stores/workspace";
import { useWorldStateStore } from "@/stores/worldState";
import { registerWorkspaceControl, waitForControlValue } from "@/lib/mcpControl";
import anonymousData from "@/lib/anonymousData";
import { useProviderBalances } from "@/lib/providerBilling";
import canvasPanel from "./panels/canvas/canvasHost.vue";
import type { DocumentNodeOptions } from "./panels/canvas/canvasFiles";
import workspaceMenu from "./components/workspaceMenu.vue";
import floatingAgent from "./components/floatingAgent.vue";

const documentPanel = defineAsyncComponent(() => import("./panels/document/index.vue"));
const harnessPanel = defineAsyncComponent(() => import("./panels/harness/index.vue"));
const pipelinePanel = defineAsyncComponent(() => import("./panels/pipeline/index.vue"));
const worldStatePanel = defineAsyncComponent(() => import("./panels/worldState/index.vue"));
const roleCenterPanel = defineAsyncComponent(() => import("./panels/roleCenter/index.vue"));
const assetLibraryPanel = defineAsyncComponent(() => import("./panels/assetLibrary/index.vue"));
const revenuePanel = defineAsyncComponent(() => import("./panels/revenue/index.vue"));
const workbenchPanel = defineAsyncComponent(() => import("./panels/workbench/index.vue"));
const inspectPanel = defineAsyncComponent(() => import("./panels/inspect/index.vue"));
const guidePanel = defineAsyncComponent(() => import("./panels/guide/index.vue"));
const storyboardPanel = defineAsyncComponent(() => import("./panels/storyboard/index.vue"));
const novelPanel = defineAsyncComponent(() => import("./panels/novel/index.vue"));
const promptPanel = defineAsyncComponent(() => import("./panels/prompt/index.vue"));
const complianceHubPanel = defineAsyncComponent(() => import("./panels/complianceHub/index.vue"));
const growthHubPanel = defineAsyncComponent(() => import("./panels/growthHub/index.vue"));
const businessHubPanel = defineAsyncComponent(() => import("./panels/businessHub/index.vue"));
const ecoHubPanel = defineAsyncComponent(() => import("./panels/ecoHub/index.vue"));

const activePanel = ref<
  | "canvas" | "document" | "harness" | "pipeline" | "worldState" | "roleCenter" | "assetLibrary" | "revenue"
  | "workbench" | "inspect" | "guide" | "storyboard" | "novel" | "prompt" | "complianceHub" | "growthHub" | "businessHub" | "ecoHub"
>("canvas");
const selectedTool = ref<"move" | "hand">("move");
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
const worldStateStore = useWorldStateStore();
useProviderBalances();
const panelOptions = [
  { label: "画布", value: "canvas", icon: IconVector },
  { label: "文档", value: "document", icon: IconFileText },
  { label: "世界状态", value: "worldState", icon: IconWorld },
  { label: "角色中心", value: "roleCenter", icon: IconUsers },
  { label: "资产库", value: "assetLibrary", icon: IconDatabase },
  { label: "Harness", value: "harness", icon: IconCpu },
  { label: "流水线", value: "pipeline", icon: IconAssembly },
  { label: "工作台", value: "workbench", icon: IconLayoutDashboard },
  { label: "体检", value: "inspect", icon: IconStethoscope },
  { label: "分镜", value: "storyboard", icon: IconMovie },
  { label: "小说改剧", value: "novel", icon: IconBook2 },
  { label: "提示词", value: "prompt", icon: IconWand },
  { label: "审查合规", value: "complianceHub", icon: IconShieldCheck },
  { label: "运营增长", value: "growthHub", icon: IconTrendingUp },
  { label: "经营管理", value: "businessHub", icon: IconBriefcase2 },
  { label: "生态协同", value: "ecoHub", icon: IconAffiliate },
  { label: "向导", value: "guide", icon: IconCompass },
  { label: "收益", value: "revenue", icon: IconChartLine },
];

// ============ LibTV 风格模型选择（国内顶级视频/图像模型） ============
// ACT: 模型选择只影响 Toonflow 提供节点时的默认模型偏好，实际可用性取决于用户 settings 里的 provider 配置。
// 5 个旗舰视频 + 5 个图像/性价比，按用户需求新增 MiniMax / 即梦 / 海螺 / PixVerse / Vidu。
const topModelOptions = [
  // —— 旗舰视频 ——
  { id: "wan-3.0",     label: "Wan 3.0",       icon: IconVideo,    badge: "阿里",   desc: "通义万相 3.0 — 阿里旗舰视频模型" },
  { id: "kling-4.0",   label: "Kling 4.0",     icon: IconSparkles, badge: "快手",   desc: "可灵 4.0 — 快手旗舰视频模型" },
  { id: "seedance-2",  label: "Seedance 2.5",  icon: IconVideo,    badge: "豆包",   desc: "字节豆包 Seedance 2.5 — 旗舰视频" },
  { id: "jimeng-4",    label: "即梦 4.0",      icon: IconRobot,    badge: "字节",   desc: "即梦 Jimeng 4.0 — 字节跳动视频模型" },
  { id: "hailuo-6",    label: "海螺 6.0",      icon: IconVideo,    badge: "MiniMax",desc: "MiniMax-Hailuo 6 — 海螺视频模型" },
  { id: "vidu-2",      label: "Vidu 2.0",      icon: IconVideo,    badge: "生数",   desc: "Vidu 2.0 — 生数科技视频模型" },
  // —— 图像 / 性价比 ——
  { id: "sd-2.5f",     label: "SD 2.5 Flash",  icon: IconPhoto,    badge: null,     desc: "SD 2.5 Flash — 秒级性价比图像" },
  { id: "seedream-5",  label: "Seedream 5.5",  icon: IconPhoto,    badge: "豆包",   desc: "字节豆包 Seedream 5.5 — 旗舰图像" },
  { id: "pixverse-3",  label: "PixVerse v3",   icon: IconPhoto,    badge: null,     desc: "PixVerse v3 — 可灵系图像视频模型" },
  { id: "minimax-abab",label: "MiniMax ABAB",  icon: IconPhoto,    badge: "MiniMax",desc: "MiniMax ABAB — 文本/图像/语音多模态" },
];
const selectedModel = ref<string>((settingsData.value.defaultModel as string) || "wan-3.0");

function selectModel(id: string) {
  selectedModel.value = id;
  void saveSettings(() => ({ defaultModel: id }));
  anonymousData.track(`model.select.${id}` as Parameters<typeof anonymousData.track>[0]);
}

// ============ LibTV 风格功能快速启动组 ============
type QuickActionKey = "videoGen" | "imageGen" | "audioGen" | "scriptGen" | "edit";
const quickActionOptions: { key: QuickActionKey; label: string; icon: typeof IconVector }[] = [
  { key: "videoGen",  label: "视频生成", icon: IconVideo },
  { key: "imageGen",  label: "图片生成", icon: IconPhoto },
  { key: "audioGen",  label: "音频生成", icon: IconMusic },
  { key: "scriptGen", label: "剧本生成", icon: IconFileTextAlt },
  { key: "edit",      label: "智能剪辑", icon: IconCut },
];

function triggerQuickAction(key: QuickActionKey) {
  switch (key) {
    case "videoGen":
      switchPanel("canvas");
      canvasPanelRef.value?.addNodeAtPointer();
      ElMessage.info("在画布上添加 videoGenerationNode 节点，然后用节点配置面板选择模型。");
      break;
    case "imageGen":
      switchPanel("canvas");
      canvasPanelRef.value?.addNodeAtPointer();
      ElMessage.info("在画布上添加 imageGenerationNode 节点。");
      break;
    case "audioGen":
      switchPanel("canvas");
      canvasPanelRef.value?.addNodeAtPointer();
      ElMessage.info("在画布上添加 audioGenerationNode 节点。");
      break;
    case "scriptGen":
      switchPanel("pipeline");
      ElMessage.info("请先在世界状态面板中完善叙事层（故事圣经 + 伏笔），然后在 Harness 面板执行 parseScript 任务。");
      break;
    case "edit":
      ElMessage.info("智能剪辑节点（videoNode）— 从画布添加并选择已生成的视频素材。");
      break;
  }
}
const agentVisible = ref(true);
const agentWidth = ref(0);
const agentOverlayWidth = ref(0);
const settingsVisible = ref(false);
const settingsDialog = ref<InstanceType<typeof settings>>();
provide("openSettingsPanel", (id: string) => settingsDialog.value?.openPanel(id));
provide("modelLoginGuide", computed(() => !multiTenantEnabled.value && !toonflowAccountToken.value ? modelLoginGuide : undefined));
const helpVisible = ref(false);
const contactVisible = ref(false);
const contactType = ref<"community" | "business">("community");
const contacts = {
  community: {
    title: "加入交流群",
    url: "https://work.weixin.qq.com/u/vc66e4c7f8432af0d8?v=5.0.13.84802&bb=c03c3ad130",
    tip: "名导漫剧创客AI 是为爱发电的开源项目。欢迎文明交流、友善反馈；回复可能需要一些时间，请避免责问或命令式沟通，感谢你的理解与尊重。",
  },
  business: {
    title: "商务合作",
    url: "https://work.weixin.qq.com/u/vc66e4c7f8432af0d8?v=5.0.13.84802&bb=c03c3ad130",
    tip: "此联系方式仅用于商务合作接洽，不提供问题答疑。使用问题欢迎在交流群交流，需求与 BUG 可通过反馈表提交。感谢理解。",
  },
};
const contactInfo = computed(() => contacts[contactType.value]);

function showContact(type: "community" | "business") {
  contactType.value = type;
  helpVisible.value = false;
  contactVisible.value = true;
}
const canvasPanelRef = ref<InstanceType<typeof canvasPanel>>();
watch(() => canvasPanelRef.value?.canvasListReady, ready => {
  workspaceStore.projectLoading = !ready;
}, { immediate: true });
onScopeDispose(() => { workspaceStore.projectLoading = false; });
const documentPanelCache = shallowRef<{ directory: string; instance: InstanceType<typeof documentPanel> }>();
const documentPanelRef = computed(() => documentPanelCache.value?.directory === workspaceStore.project?.directory ? documentPanelCache.value?.instance : undefined);
watch(() => workspaceStore.project?.directory, () => {
  documentPanelCache.value?.instance.cancelSave();
  documentPanelCache.value = undefined;
  // ACT: 项目切换时加载 World State；无项目时清空
  void worldStateStore.load();
}, { flush: "sync" });
function setDocumentPanel(value: Element | ComponentPublicInstance | null) {
  const directory = workspaceStore.project?.directory;
  // KeepAlive 失活会清空模板 ref，保留同一工作区实例以协调后台文档保存和文件操作。
  if (value && directory) documentPanelCache.value = { directory, instance: value as InstanceType<typeof documentPanel> };
}
provide("canvas", () => canvasPanelRef.value?.getCanvasContext());
provide("mentionCanvas", () => canvasPanelRef.value?.mentionSource);
provide("activateCanvasPanel", () => switchPanel("canvas"));
provide("switchWorkspacePanel", (panel: string) => switchPanel(panel));
provide("performWorkspaceFileAction", (directory: string, action: "copy" | "rename" | "move" | "delete", path: string, target?: string, entryType: "canvas" | "directory" = "canvas") =>
  documentPanelRef.value ? documentPanelRef.value.performFileAction(directory, action, path, target, entryType) : performFileAction(directory, action, path, target));

const controlLifetime = new AbortController();
onScopeDispose(() => {
  controlLifetime.abort(new Error("工作区已关闭"));
  // 离开守卫已完成保存，先释放文档观察者，避免画布卸载被当成节点删除。
  documentPanelRef.value?.cancelSave();
});
registerWorkspaceControl({
  getState: () => ({
    directory: workspaceStore.project?.directory ?? null,
    canvasId: canvasPanelRef.value?.canvasId || null,
    panel: activePanel.value,
    tools: canvasPanelRef.value?.canvasReady ? canvasPanelRef.value.getCanvasContext()?.tools ?? [] : [],
    document: documentPanelRef.value?.getDocument(false),
  }),
  flushSave,
  async call(request, signal) {
    const directory = workspaceStore.project?.directory;
    if (!directory) throw new Error("请先打开工作区");
    const callSignal = AbortSignal.any([signal, controlLifetime.signal]);
    const checkDirectory = () => {
      callSignal.throwIfAborted();
      if (directory !== workspaceStore.project?.directory) throw new Error("工作区已切换，本次调用已停止");
    };
    checkDirectory();
    if (request.name === "switchPanel") {
      const panel = request.args.panel as string;
      if (!["canvas", "document", "harness"].includes(panel)) throw new Error("未知面板");
      if (!(await switchPanel(panel))) throw new Error("面板切换失败");
      if (panel === "document") await waitForControlValue(() => documentPanelRef.value?.ready ? documentPanelRef.value : undefined, callSignal);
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
    if (!(await switchPanel("canvas"))) throw new Error("画布面板无法打开");
    const context = await waitForControlValue(
      () => (canvasPanelRef.value?.canvasReady || (!canvasPanelRef.value?.canvasId && canvasPanelRef.value?.canvasListReady) ? canvasPanelRef.value.getCanvasContext() : undefined),
      callSignal
    );
    checkDirectory();
    return context.call({ name: request.name, args: request.args }, callSignal);
  },
});

async function flushSave() {
  await documentPanelRef.value?.flushSave();
  await canvasPanelRef.value?.flushSave();
  // ACT: World State 是 debounce 保存，离开前强制刷一次
  if (worldStateStore.hasState) await worldStateStore.saveNow().catch(() => {});
}

onBeforeRouteLeave(async () => {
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
    const leave = await ElMessageBox.confirm(`无法保存项目：${message}。文件或目录可能已被移动或删除。仍然退出将丢弃尚未保存的修改。`, "项目未保存", {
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
    }
    return leave;
  }
});

async function switchPanel(value: string | number | boolean) {
  const validPanels = ["canvas", "document", "harness", "pipeline", "worldState", "roleCenter", "assetLibrary", "revenue", "workbench", "inspect", "guide", "storyboard", "novel", "prompt", "complianceHub", "growthHub", "businessHub", "ecoHub"] as const;
  if (typeof value !== "string" || !validPanels.includes(value as typeof validPanels[number])) return false;
  try {
    if (activePanel.value === "document") await documentPanelRef.value?.flushSave();
    const changed = activePanel.value !== value;
    activePanel.value = value as typeof activePanel.value;
    await nextTick();
    if (changed) anonymousData.track(`workspace.${value}` as Parameters<typeof anonymousData.track>[0]);
    return true;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "面板切换失败");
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
  if (!directory || workspaceStore.project?.directory !== directory) throw new Error("工作目录已切换，请重新选择节点");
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
.workspacePage {
  position: relative;
  width: 100%;
  height: 100dvh;
  background-color: var(--el-bg-color);

  :deep(.workspaceMenu > .el-card),
  :deep(.canvasMenu),
  :deep(.balanceCard),
  :deep(.canvasControlsCard),
  .panelSwitcher,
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
    container: canvasWorkspace / inline-size;

    &.backgroundPanel {
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
    }
  }

  .workspaceMenu {
    position: absolute;
    top: 15px;
    left: 15px;
    z-index: 5;
  }

  // 流水线内容区避开右侧悬浮对话；顶部切换栏仍保持居中，不受影响
  > :deep(.pipelinePanelRoot) {
    box-sizing: border-box;
    width: calc(100% - var(--agentOverlayWidth, 0px));
  }

  // 窄屏对话接近全宽，保留内容宽度会把面板压成一条，此时仍按浮层处理，由用户自行关闭
  @media (max-width: 900px) {
    > :deep(.pipelinePanelRoot) {
      width: 100%;
    }
  }

  .workspaceTools {
    position: absolute;
    inset: 0;
    width: calc(100% - var(--agentWidth, 0px));
    container: workspaceTools / inline-size;
    pointer-events: none;

    .panelSwitcher {
      --el-border-radius-base: var(--ui-radius-large);
      --el-segmented-color: var(--el-text-color-secondary);
      --el-segmented-item-selected-color: var(--el-color-white);
      --el-segmented-item-selected-bg-color: var(--el-color-primary);
      --el-segmented-item-hover-bg-color: color-mix(in srgb, var(--el-color-primary) 10%, transparent);
      position: absolute;
      top: 15px;
      left: 50%;
      z-index: 5;
      min-height: 28px;
      max-width: calc(100% - 32px);
      overflow-x: auto;
      padding: 2px;
      border: 1px solid var(--el-border-color-light);
      font-size: 12px;
      transform: translateX(-50%);
      pointer-events: auto;

      .panelOption {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        padding: 0 2px;
        line-height: 22px;
        font-weight: 500;
      }
    }

    // LibTV 风格模型选择胶囊条（panelSwitcher 下方）
    .modelSwitcher {
      position: absolute;
      top: 52px;
      left: 50%;
      z-index: 5;
      display: flex;
      gap: 6px;
      transform: translateX(-50%);
      pointer-events: auto;
      flex-wrap: wrap;
      justify-content: center;
      max-width: calc(100% - 32px);
    }

    .modelPill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 5px 12px;
      border-radius: 20px;
      border: 1px solid var(--el-border-color);
      background: var(--el-bg-color);
      color: var(--el-text-color-regular);
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      transition: all 0.18s ease;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04);

      &:hover {
        border-color: var(--el-color-primary-light-5);
        color: var(--el-color-primary);
      }

      &.active {
        border-color: var(--el-color-primary);
        background: var(--el-color-primary);
        color: var(--el-color-white);
        box-shadow: 0 2px 8px color-mix(in srgb, var(--el-color-primary) 30%, transparent);

        .modelPillBadge {
          background: rgba(255, 255, 255, 0.22);
          color: var(--el-color-white);
        }
      }
    }

    .modelPillLabel {
      line-height: 1;
    }

    .modelPillBadge {
      font-size: 10px;
      padding: 1px 5px;
      border-radius: 10px;
      background: var(--el-fill-color);
      color: var(--el-text-color-secondary);
      line-height: 1.4;
    }

    // LibTV 风格功能快速启动圆形图标组（模型条下方）
    .quickActions {
      position: absolute;
      top: 92px;
      left: 50%;
      z-index: 5;
      display: flex;
      gap: 10px;
      transform: translateX(-50%);
      pointer-events: auto;
      flex-wrap: wrap;
      justify-content: center;
      max-width: calc(100% - 32px);
    }

    .quickActionBtn {
      width: 42px;
      height: 42px;
      border-radius: 50%;
      border: 1px solid var(--el-border-color);
      background: var(--el-bg-color);
      color: var(--el-text-color-regular);
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: all 0.18s ease;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04);

      &:hover {
        border-color: var(--el-color-primary);
        color: var(--el-color-primary);
        transform: translateY(-1px);
        box-shadow: 0 3px 10px color-mix(in srgb, var(--el-color-primary) 20%, transparent);
      }

      &:active {
        transform: translateY(0);
      }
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

      .toolMenu {
        flex-shrink: 0;
        transition: none;

        .toolMenuContent {
          display: flex;
          align-items: center;
          gap: 2px;

          .toolButton {
            width: 28px;
            height: 28px;
            margin: 0;
            padding: 0;

            &.addNodeButton {
              margin-right: 6px;
              color: var(--el-bg-color);
              background: var(--el-text-color-primary);
              border-color: transparent;

              &:hover { opacity: 0.85; }
              &.is-disabled { opacity: 0.45; }
            }
          }

          .toolTrigger { display: inline-flex; }

          .el-divider { margin: 0; }
        }
      }

      .agentButton {
        position: absolute;
        left: calc(100% + 8px);
        width: 34px;
        height: 34px;
        flex-shrink: 0;
        margin: 0;
        padding: 0;
        border: 1px solid color-mix(in srgb, #6edfdc 30%, var(--el-border-color-light));
        border-radius: 50%;
        background: linear-gradient(145deg, color-mix(in srgb, #96f9f0 15%, var(--el-bg-color-overlay)), var(--el-bg-color-overlay) 65%,
          color-mix(in srgb, #8588ff 18%, var(--el-bg-color-overlay)));
        box-shadow: inset 0 1px 0 #ffffff52;
        color: #f4fffe;
        overflow: hidden;
        isolation: isolate;
        transition: transform 180ms ease, box-shadow 180ms ease, border-color 180ms ease;

        &.standalone {
          position: relative;
          left: auto;
        }

        &::before,
        &::after {
          content: "";
          position: absolute;
          inset: 4px;
          border-radius: 50%;
          pointer-events: none;
        }

        &::before {
          z-index: -2;
          background: radial-gradient(ellipse at 22% 15%, #adfff0, transparent 50%), radial-gradient(ellipse at 85% 85%, #b29aff, transparent 55%),
            radial-gradient(ellipse at 85% 20%, #25dccc, transparent 50%), linear-gradient(150deg, #10aec1, #3765c6 60%, #765bd3);
          animation: agentFlow 5.4s linear infinite;
          filter: saturate(1.05);
          transition: filter 180ms ease;
        }

        &::after {
          z-index: -1;
          background: radial-gradient(ellipse 12% 18% at 50% 50%, #ffffffa6, #d3fff773 35%, transparent 80%),
            radial-gradient(ellipse at 32% 18%, #ffffff99, transparent 42%), radial-gradient(ellipse at 65% 95%, #17246070, transparent 65%);
          background-size: 160% 160%, 100% 100%, 100% 100%;
          background-position: 75% 85%, 0 0, 0 0;
          background-repeat: no-repeat;
          box-shadow: inset 0 0 0 1px #ffffff52, inset 0 2px 3px #ffffff80, inset 0 -3px 6px #16305b73;
          animation: agentShine 3.2s linear infinite;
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
          &::after {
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
  0%,
  100% {
    background-size: 160% 160%, 100% 100%, 100% 100%;
    background-position: 75% 85%, 0 0, 0 0;
  }
  12.5% {
    background-position: 40% 98%, 0 0, 0 0;
  }
  25% {
    background-size: 180% 140%, 100% 100%, 100% 100%;
    background-position: 10% 75%, 0 0, 0 0;
  }
  37.5% {
    background-position: 2% 40%, 0 0, 0 0;
  }
  50% {
    background-size: 160% 160%, 100% 100%, 100% 100%;
    background-position: 25% 10%, 0 0, 0 0;
  }
  62.5% {
    background-position: 60% 2%, 0 0, 0 0;
  }
  75% {
    background-size: 140% 180%, 100% 100%, 100% 100%;
    background-position: 95% 25%, 0 0, 0 0;
  }
  87.5% {
    background-position: 98% 60%, 0 0, 0 0;
  }
}
.helpMenu {
  display: flex;
  flex-direction: column;
  gap: 4px;

  .helpAction {
    justify-content: flex-start;
    margin-left: 0;
  }
}

.contactContent {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;

  .contactTip {
    margin: 0;
    color: var(--el-text-color-secondary);
    font-size: 12px;
    line-height: 1.7;
  }
}
</style>
