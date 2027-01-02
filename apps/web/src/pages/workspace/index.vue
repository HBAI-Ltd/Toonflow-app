<template>
  <main
    class="workspacePage"
    :class="{ nonCanvas: activePanel !== 'canvas' }"
    :inert="workspaceStore.projectLoadingVisible"
    :style="{ '--agentWidth': `${agentVisible ? agentWidth : 0}px`, '--agentOverlayWidth': `${agentOverlayWidth}px` }">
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
    <storyboardScriptPanel
      v-if="activePanel === 'storyboardScript'"
      class="ssPanelRoot" />
    <novelPanel
      v-if="activePanel === 'novel'"
      class="nvPanelRoot" />
    <promptPanel
      v-if="activePanel === 'prompt'"
      class="ptPanelRoot" />
    <templateLibraryPanel
      v-if="activePanel === 'templateLibrary'"
      class="tlPanelRoot" />
    <dataVizPanel
      v-if="activePanel === 'dataViz'"
      class="dvPanelRoot" />
    <agentCommandPanel
      v-if="activePanel === 'agentCommand'"
      class="acPanelRoot" />
    <directorPanel
      v-if="activePanel === 'director'"
      class="drPanelRoot" />
    <audioPanel
      v-if="activePanel === 'audio'"
      class="auPanelRoot" />
    <editingPanel
      v-if="activePanel === 'editing'"
      class="edPanelRoot" />
    <aestheticPanel
      v-if="activePanel === 'aesthetic'"
      class="aePanelRoot" />
    <complianceHubPanel
      v-if="activePanel === 'complianceHub'"
      class="chPanelRoot"
      :initialTab="panelTabTargets.complianceHub"
      @vue:mounted="clearPanelTabTarget('complianceHub')" />
    <growthHubPanel
      v-if="activePanel === 'growthHub'"
      class="ghPanelRoot"
      :initialTab="panelTabTargets.growthHub"
      @vue:mounted="clearPanelTabTarget('growthHub')" />
    <businessHubPanel
      v-if="activePanel === 'businessHub'"
      class="bhPanelRoot"
      :initialTab="panelTabTargets.businessHub"
      @vue:mounted="clearPanelTabTarget('businessHub')" />
    <ecoHubPanel
      v-if="activePanel === 'ecoHub'"
      class="ehPanelRoot"
      :initialTab="panelTabTargets.ecoHub"
      @vue:mounted="clearPanelTabTarget('ecoHub')" />
    <workspaceMenu class="workspaceMenu" @openSettings="settingsVisible = true" />
    <div class="workspaceTools">
      <div class="panelSwitcherGroup">
        <el-segmented :modelValue="activePanel" class="panelSwitcher" :options="primaryPanelOptions" size="small" aria-label="切换面板" @change="switchPanel">
          <template #default="{ item }">
            <span class="panelOption">
              <component :is="item.icon" :size="15" aria-hidden="true" />
              {{ item.label }}
            </span>
          </template>
        </el-segmented>
        <el-dropdown trigger="click" placement="bottom" @command="onPanelCommand">
          <button ref="morePanelButtonRef" class="morePanelButton" :class="{ active: moreActiveOption }" type="button" aria-haspopup="menu" :aria-label="moreActiveOption ? `更多面板，当前${moreActiveOption.label}` : '更多面板'">
            <component :is="moreActiveOption?.icon ?? IconDots" :size="15" aria-hidden="true" />
            <span class="morePanelLabel">{{ moreActiveOption?.label ?? "更多" }}</span>
            <icon-chevron-down :size="12" aria-hidden="true" />
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="__commandPalette" :icon="IconCommand">命令面板</el-dropdown-item>
              <el-dropdown-item v-for="item in secondaryPanelOptions" :key="item.value" :command="item.value" :icon="item.icon">
                {{ item.label }}
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>

      <div class="modelSwitcher" :class="{ expanded: modelSwitcherExpanded }" :role="modelSwitcherExpanded ? 'radiogroup' : 'group'" aria-label="选择默认模型">
        <button v-if="mediaModelsLoading && !topModelOptions.length" class="modelPill" type="button" disabled>正在读取模型…</button>
        <button v-else-if="mediaModelError && !topModelOptions.length" class="modelPill" type="button" :title="mediaModelError" @click="loadMediaModels(true)">重试模型目录</button>
        <button v-else-if="!topModelOptions.length" class="modelPill" type="button" @click="openMediaModelSettings">配置媒体模型</button>
        <button
          v-else-if="!modelSwitcherExpanded"
          class="modelPill modelPillToggle"
          type="button"
          :title="activeModelOption?.desc ?? '选择默认模型'"
          aria-expanded="false"
          @click="modelSwitcherExpanded = true">
          <component :is="activeModelOption?.icon ?? IconPhoto" :size="16" aria-hidden="true" />
          <span class="modelPillLabel">{{ activeModelOption?.label ?? "选择模型" }}</span>
          <span v-if="activeModelOption" class="modelPillBadge">{{ activeModelOption.badge }}</span>
          <icon-chevron-down :size="12" aria-hidden="true" />
        </button>
        <template v-else>
          <button
            v-for="m in topModelOptions"
            :key="m.id"
            class="modelPill"
            :class="{ active: selectedModel === m.id }"
            :title="m.desc"
            role="radio"
            :aria-checked="selectedModel === m.id"
            @click="selectModel(m.id)">
            <component :is="m.icon" :size="16" aria-hidden="true" />
            <span class="modelPillLabel">{{ m.label }}</span>
            <span class="modelPillBadge">{{ m.badge }}</span>
          </button>
          <button class="modelPill modelPillToggle" type="button" aria-expanded="true" @click="modelSwitcherExpanded = false">
            <icon-chevron-up :size="12" aria-hidden="true" />
            <span class="modelPillLabel">收起</span>
          </button>
        </template>
      </div>

      <!-- LibTV 风格功能快速启动圆形图标组 -->
      <div class="quickActions" role="toolbar" aria-label="快速启动">
        <el-tooltip content="命令面板（Ctrl+K）" placement="top" :showArrow="false">
          <button class="quickActionBtn" type="button" aria-label="打开命令面板" @click="commandPaletteVisible = true">
            <icon-command :size="22" aria-hidden="true" />
          </button>
        </el-tooltip>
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
    <nextStepSuggestion />
    <settings ref="settingsDialog" v-model="settingsVisible" />
    <commandPalette v-model="commandPaletteVisible" :items="commandItems" />
    <component :is="rechargeDialog" v-if="rechargeVisible" v-model="rechargeVisible" :token="toonflowAccountToken" />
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
import { computed, defineAsyncComponent, nextTick, onMounted, onScopeDispose, provide, ref, shallowRef, watch, type Component, type ComponentPublicInstance } from "vue";
import { onBeforeRouteLeave, useRoute } from "vue-router";
import axios from "axios";
import { getNodeModelKey, findNodeModel, readNodeModels, subscribeNodeModels, useNodeModelSelection, type NodeMediaModel } from "@toonflow/nodes-scaffold/nodeAi";
import { IconVector, IconFileText, IconPointer, IconHandStop, IconPlus, IconSearch, IconHelp, IconBook, IconBug, IconBrandWechat, IconBriefcase, IconCpu, IconAssembly, IconWorld, IconUsers, IconDatabase, IconVideo, IconPhoto, IconMusic, IconFileText as IconFileTextAlt, IconChartLine, IconLayoutDashboard, IconStethoscope, IconCompass, IconMovie, IconBook2, IconWand, IconShieldCheck, IconTrendingUp, IconBriefcase2, IconAffiliate, IconDots, IconCommand } from "@tabler/icons-vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { QRCode } from "tdesign-vue-next";
import settings from "@/components/settings/index.vue";
import commandPalette from "@/components/commandPalette.vue";
import nextStepSuggestion from "@/components/nextStepSuggestion.vue";
import { isWorkspacePanel, type WorkspacePanelKey } from "./panelNavigation";
import modelLoginGuide from "@/components/modelLoginGuide.vue";
import { multiTenantEnabled, toonflowAccountToken } from "@/stores/settings";
import { useWorkspaceStore } from "@/stores/workspace";
import { useTaskCenterStore } from "@/stores/taskCenter";


import { useWorldStateStore } from "@/stores/worldState";
import { registerWorkspaceControl, waitForControlValue } from "@/lib/mcpControl";
import anonymousData from "@/lib/anonymousData";
import { useProviderBalances } from "@/lib/providerBilling";
import canvasPanel from "./panels/canvas/canvasHost.vue";
import { createMediaModelMemory } from "./mediaModelMemory";
import type { DocumentNodeOptions } from "./panels/canvas/canvasFiles";
import workspaceMenu from "./components/workspaceMenu.vue";
import floatingAgent from "./components/floatingAgent.vue";
import panelFallback from "./components/panelFallback.vue";

function createAsyncPanel<T extends Component>(loader: () => Promise<{ default: T }>) {
  return defineAsyncComponent<T>({
    loader,
    loadingComponent: panelFallback,
    errorComponent: panelFallback,
    delay: 200,
    timeout: 30000,
  });
}

const documentPanel = createAsyncPanel(() => import("./panels/document/index.vue"));
const rechargeDialog = defineAsyncComponent(() => import("@/components/settings/panels/account/rechargeDialog.vue"));
const harnessPanel = createAsyncPanel(() => import("./panels/harness/index.vue"));
const pipelinePanel = createAsyncPanel(() => import("./panels/pipeline/index.vue"));
const worldStatePanel = createAsyncPanel(() => import("./panels/worldState/index.vue"));
const roleCenterPanel = createAsyncPanel(() => import("./panels/roleCenter/index.vue"));
const assetLibraryPanel = createAsyncPanel(() => import("./panels/assetLibrary/index.vue"));
const revenuePanel = createAsyncPanel(() => import("./panels/revenue/index.vue"));
const workbenchPanel = createAsyncPanel(() => import("./panels/workbench/index.vue"));
const inspectPanel = createAsyncPanel(() => import("./panels/inspect/index.vue"));
const guidePanel = createAsyncPanel(() => import("./panels/guide/index.vue"));
const storyboardPanel = createAsyncPanel(() => import("./panels/storyboard/index.vue"));
const storyboardScriptPanel = createAsyncPanel(() => import("./panels/storyboardScript/index.vue"));
const novelPanel = createAsyncPanel(() => import("./panels/novel/index.vue"));
const promptPanel = createAsyncPanel(() => import("./panels/prompt/index.vue"));
const templateLibraryPanel = createAsyncPanel(() => import("./panels/templateLibrary/index.vue"));
const dataVizPanel = createAsyncPanel(() => import("./panels/dataViz/index.vue"));
const agentCommandPanel = createAsyncPanel(() => import("./panels/agentCommand/index.vue"));
const directorPanel = createAsyncPanel(() => import("./panels/director/index.vue"));
const audioPanel = createAsyncPanel(() => import("./panels/audio/index.vue"));
const editingPanel = createAsyncPanel(() => import("./panels/editing/index.vue"));
const aestheticPanel = createAsyncPanel(() => import("./panels/aesthetic/index.vue"));
const complianceHubPanel = createAsyncPanel(() => import("./panels/complianceHub/index.vue"));
const growthHubPanel = createAsyncPanel(() => import("./panels/growthHub/index.vue"));
const businessHubPanel = createAsyncPanel(() => import("./panels/businessHub/index.vue"));
const ecoHubPanel = createAsyncPanel(() => import("./panels/ecoHub/index.vue"));

const activePanel = ref<WorkspacePanelKey>("canvas");
const panelTabTargets = ref<Record<string, string | undefined>>({});
const selectedTool = ref<"move" | "hand">("move");
const sideButtonEvents = ["mousedown", "mouseup", "auxclick"] as const;
// 鼠标侧键会直接触发原生历史导航，需在 DOM 事件阶段拦截，避免生成中的工作区被误关闭。
function preventSideButtonNavigation(event: MouseEvent) {
  if (event.button === 3 || event.button === 4) event.preventDefault();
}
onMounted(() => {
  anonymousData.track("workspace.canvas");
  for (const eventName of sideButtonEvents) window.addEventListener(eventName, preventSideButtonNavigation, true);
  // ACT: 深链只读一次，优先于首次进入向导；不写回地址，避免影响离开守卫。
  const panel = route.query.panel;
  const tab = typeof route.query.tab === "string" ? route.query.tab : undefined;
  if (typeof panel === "string" && isWorkspacePanel(panel)) {
    void switchPanel(panel, tab);
    return;
  }
  // ACT: 新用户首次进入工作区直接落在向导面板，避免面对空画布无从下手；只提示一次。
  if (!localStorage.getItem("md_guide_intro_v1")) {
    localStorage.setItem("md_guide_intro_v1", "1");
    void switchPanel("guide");
  }
});
onScopeDispose(() => {
  for (const eventName of sideButtonEvents) window.removeEventListener(eventName, preventSideButtonNavigation, true);
});
const route = useRoute();
const workspaceStore = useWorkspaceStore();
const worldStateStore = useWorldStateStore();
const taskCenterStore = useTaskCenterStore();

useProviderBalances();
// ACT: 任务中心的“查看”依赖工作台已挂载；离开工作台后清空，避免跨页面误跳。
async function navigateFromTaskCenter(panel: string, tab?: string) {
  if (panel === "agent") {
    agentVisible.value = true;
    return true;
  }
  return switchPanel(panel, tab);
}
onMounted(() => { taskCenterStore.setPanelNavigator(navigateFromTaskCenter); });
onScopeDispose(() => { taskCenterStore.setPanelNavigator(null); });
const primaryPanelOptions = [
  { label: "画布", value: "canvas", icon: IconVector },
  { label: "文档", value: "document", icon: IconFileText },
  { label: "世界状态", value: "worldState", icon: IconWorld },
  { label: "角色中心", value: "roleCenter", icon: IconUsers },
  { label: "资产库", value: "assetLibrary", icon: IconDatabase },
  { label: translate("一句话成片"), value: "pipeline", icon: IconAssembly },
  { label: "工作台", value: "workbench", icon: IconLayoutDashboard },
  { label: "收益", value: "revenue", icon: IconChartLine },
];
// ACT: 其余面板收进「更多」，避免 18 项切换条在窄屏横向溢出、新手无从选择。
const secondaryPanelOptions = [
  { label: "向导", value: "guide", icon: IconCompass },
  { label: "体检", value: "inspect", icon: IconStethoscope },
  { label: "分镜", value: "storyboard", icon: IconMovie },
  { label: "分镜剧本", value: "storyboardScript", icon: IconMovie },
  { label: "小说改剧", value: "novel", icon: IconBook2 },
  { label: "提示词", value: "prompt", icon: IconWand },
  { label: "模板库", value: "templateLibrary", icon: IconBook },
  { label: "数据可视化", value: "dataViz", icon: IconChartLine },
  { label: "Agent 指挥", value: "agentCommand", icon: IconCommand },
  { label: "导演中枢", value: "director", icon: IconMovie },
  { label: "音频合成", value: "audio", icon: IconMusic },
  { label: "剪辑审查", value: "editing", icon: IconVideo },
  { label: "美学评审", value: "aesthetic", icon: IconPhoto },
  { label: "Harness", value: "harness", icon: IconCpu },
  { label: "审查合规", value: "complianceHub", icon: IconShieldCheck },
  { label: "运营增长", value: "growthHub", icon: IconTrendingUp },
  { label: "经营管理", value: "businessHub", icon: IconBriefcase2 },
  { label: "生态协同", value: "ecoHub", icon: IconAffiliate },
];
const moreActiveOption = computed(() => secondaryPanelOptions.find(item => item.value === activePanel.value));

// 媒体模型与生成节点共用目录和按类型记忆，新建节点会使用这里选择的真实模型。
const mediaModels = ref<NodeMediaModel[]>([]);
const mediaModelsLoading = ref(true);
const mediaModelError = ref("");
const selectedModel = ref("");
useNodeModelSelection(mediaModels, selectedModel);
const topModelOptions = computed(() => mediaModels.value.map(model => ({
  id: getNodeModelKey(model),
  label: model.label,
  icon: model.type === "video" ? IconVideo : model.type === "audio" ? IconMusic : IconPhoto,
  badge: model.providerLabel,
  desc: `${model.providerLabel} · ${model.label}`,
})));
// ACT: 模型较多时平铺会遮挡画布，默认只显示当前模型，展开后再选择。
const modelSwitcherExpanded = ref(false);
const activeModelOption = computed(() => topModelOptions.value.find(model => model.id === selectedModel.value));
const mediaModelLifetime = new AbortController();
let mediaModelRequest = 0;

async function loadMediaModels(fresh = false) {
  const request = ++mediaModelRequest;
  mediaModelsLoading.value = true;
  try {
    const models = await readNodeModels<NodeMediaModel>("media", mediaModelLifetime.signal, fresh);
    if (request !== mediaModelRequest) return;
    mediaModels.value = models;
    mediaModelError.value = "";
    if (!findNodeModel(models, selectedModel.value)) {
      const remembered = models.find(model => {
        const key = canvasPanelRef.value?.getDefaultModel(model.type);
        return key ? findNodeModel([model], key) : undefined;
      });
      selectedModel.value = remembered ? getNodeModelKey(remembered) : "";
    }
  } catch (error) {
    if (request === mediaModelRequest && !mediaModelLifetime.signal.aborted) mediaModelError.value = error instanceof Error ? error.message : "读取媒体模型失败";
  } finally {
    if (request === mediaModelRequest) mediaModelsLoading.value = false;
  }
}

const unsubscribeMediaModels = subscribeNodeModels(type => {
  if (type === "media") void loadMediaModels();
});
onMounted(() => { void loadMediaModels(); });
onScopeDispose(() => {
  mediaModelRequest++;
  mediaModelLifetime.abort();
  unsubscribeMediaModels();
});

function selectModel(id: string) {
  const model = findNodeModel(mediaModels.value, id);
  if (!model) return;
  const key = getNodeModelKey(model);
  selectedModel.value = key;
  modelSwitcherExpanded.value = false;
  canvasPanelRef.value?.setDefaultModel(model.type, key);
  anonymousData.track("model.select");
}

function openMediaModelSettings() {
  if (!settingsDialog.value?.openPanel("mediaModel")) settingsDialog.value?.openPanel("account");
}

type QuickActionKey = "videoGen" | "imageGen" | "audioGen" | "scriptGen";
const quickActionOptions: { key: QuickActionKey; label: string; icon: typeof IconVector }[] = [
  { key: "videoGen", label: "视频生成", icon: IconVideo },
  { key: "imageGen", label: "图片生成", icon: IconPhoto },
  { key: "audioGen", label: "音频生成", icon: IconMusic },
  { key: "scriptGen", label: "剧本生成", icon: IconFileTextAlt },
];

async function triggerQuickAction(key: QuickActionKey) {
  try {
    if (key === "scriptGen") {
      const directory = workspaceStore.project?.directory;
      if (!directory) return ElMessage.warning("请先打开项目");
      agentVisible.value = true;
      workspaceStore.pendingAgentMessage = {
        directory,
        prompt: "请帮我创作漫剧剧本，先与我确认题材、风格、集数和每集时长。",
        autoSubmit: false,
      };
      await nextTick();
      return;
    }
    const type = ({ videoGen: "remote-videoGenerationNode", imageGen: "remote-imageGenerationNode", audioGen: "remote-audioGenerationNode" } as const)[key];
    if (!await switchPanel("canvas")) return;
    if (!canvasPanelRef.value?.canvasReady) throw new Error("画布尚未就绪");
    await canvasPanelRef.value.addNodeOfType(type);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "快速启动失败");
  }
}
// 窄屏默认收起对话，避免近全宽浮层挡住面板标签；用户仍可手动打开。
const agentVisible = ref(window.innerWidth > 900);
const agentWidth = ref(0);
const agentOverlayWidth = ref(0);
const settingsVisible = ref(false);
const commandPaletteVisible = ref(false);
const morePanelButtonRef = ref<HTMLButtonElement>();
const commandItems = computed(() => {
  const panels = [...primaryPanelOptions, ...secondaryPanelOptions].map(item => ({
    key: `panel:${item.value}`,
    label: `打开${item.label}`,
    hint: "面板",
    icon: item.icon,
    run: () => { void switchPanel(item.value); },
  }));
  return [
    ...panels,
    { key: "action:assistant", label: "打开 AI 助手", hint: "动作", icon: IconCpu, run: () => { agentVisible.value = true; } },
    { key: "action:settings", label: "打开设置", hint: "动作", icon: IconWand, skipFocusRestore: true, run: () => { settingsVisible.value = true; } },
    { key: "action:models", label: "刷新模型目录", hint: "动作", icon: IconPhoto, run: () => { void loadMediaModels(true); } },
  ];
});

function onPanelCommand(command: string | number | boolean | object) {
  if (command === "__commandPalette") {
    morePanelButtonRef.value?.focus();
    commandPaletteVisible.value = true;
    return;
  }
  void switchPanel(command);
}

function handleCommandShortcut(event: KeyboardEvent) {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "k") return;
  if ((event.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable="true"]')) return;
  event.preventDefault();
  commandPaletteVisible.value = !commandPaletteVisible.value;
}
onMounted(() => { window.addEventListener("keydown", handleCommandShortcut); });
onScopeDispose(() => { window.removeEventListener("keydown", handleCommandShortcut); });
const settingsDialog = ref<InstanceType<typeof settings>>();
const rechargeVisible = ref(false);
provide("openRecharge", () => { rechargeVisible.value = true; });
provide("openSettingsPanel", (id: string) => settingsDialog.value?.openPanel(id));
provide("openWorkspaceAssistant", () => { agentVisible.value = true; });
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
  // ACT: 首次进入和项目切换都必须加载 World State；旧请求由 Store 校验。
  void worldStateStore.load().catch(() => {
    // 错误由 Store 保留并在世界状态面板持续展示；流水线另有加载失败提示。
  });
}, { flush: "sync", immediate: true });
function setDocumentPanel(value: Element | ComponentPublicInstance | null) {
  const directory = workspaceStore.project?.directory;
  // KeepAlive 失活会清空模板 ref，保留同一工作区实例以协调后台文档保存和文件操作。
  if (value && directory) documentPanelCache.value = { directory, instance: value as InstanceType<typeof documentPanel> };
}
const mediaModelMemory = createMediaModelMemory(() => canvasPanelRef.value);
provide("mediaModelMemory", mediaModelMemory);
provide("canvas", () => canvasPanelRef.value?.getCanvasContext());
provide("mentionCanvas", () => canvasPanelRef.value?.mentionSource);
provide("activateCanvasPanel", () => switchPanel("canvas"));
provide("switchWorkspacePanel", (panel: string, tab?: string) => switchPanel(panel, tab));
  provide("activeWorkspacePanel", computed(() => activePanel.value));
provide("flushWorkspaceSave", flushSave);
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
  // ACT: World State 是 debounce 保存，离开前强制刷一次；失败不能静默放行。
  if (worldStateStore.hasState) await worldStateStore.saveNow();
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

function clearPanelTabTarget(panel: string) {
  if (!panelTabTargets.value[panel]) return;
  const next = { ...panelTabTargets.value };
  delete next[panel];
  panelTabTargets.value = next;
}

async function switchPanel(value: string | number | boolean | object, tab?: string) {
  if (!isWorkspacePanel(value)) return false;
  try {
    if (activePanel.value === "document") await documentPanelRef.value?.flushSave();
    const changed = activePanel.value !== value;
    if (tab && panelTabTargets.value[value] !== tab) {
      panelTabTargets.value = { ...panelTabTargets.value, [value]: tab };
    }
    activePanel.value = value;
    await nextTick();
    // ACT: 新挂载的异步 Hub 要等 import 完成才能收到 initialTab，交由 @vue:mounted 清理；
    // 已挂载的 Hub 由内部 watch 在本轮 nextTick 处理，可立即清理，避免旧 Tab 影响下次切换。
    if (tab && !changed) clearPanelTabTarget(value);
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
  .morePanelButton,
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
  &.nonCanvas > :deep([class*="PanelRoot"]) {
    box-sizing: border-box;
    width: calc(100% - var(--agentOverlayWidth, 0px));
  }

  // 窄屏对话接近全宽，保留内容宽度会把面板压成一条，此时仍按浮层处理，由用户自行关闭
  @media (max-width: 900px) {
    &.nonCanvas > :deep([class*="PanelRoot"]) {
      width: 100%;
    }
  }

  // 内容面板顶部统一避开悬浮的面板切换栏；画布作为背景不参与。
  &.nonCanvas > :deep([class*="PanelRoot"]) {
    box-sizing: border-box;
    padding-top: 56px;
  }

  // 模型胶囊与快速启动圆钮属于画布 HUD，内容面板下会遮挡标题和操作区。
  &.nonCanvas .workspaceTools {
    .modelSwitcher,
    .quickActions { display: none; }
  }

  .workspaceTools {
    position: absolute;
    inset: 0;
    width: calc(100% - var(--agentWidth, 0px));
    container: workspaceTools / inline-size;
    pointer-events: none;

    .panelSwitcherGroup {
      position: absolute;
      top: 15px;
      left: 50%;
      z-index: 5;
      display: flex;
      align-items: center;
      gap: 6px;
      max-width: calc(100% - 32px);
      transform: translateX(-50%);
      pointer-events: auto;
    }

    .panelSwitcher {
      --el-border-radius-base: var(--ui-radius-large);
      --el-segmented-color: var(--el-text-color-secondary);
      --el-segmented-item-selected-color: var(--el-color-white);
      --el-segmented-item-selected-bg-color: var(--el-color-primary);
      --el-segmented-item-hover-bg-color: color-mix(in srgb, var(--el-color-primary) 10%, transparent);
      min-height: 28px;
      overflow-x: auto;
      padding: 2px;
      border: 1px solid var(--el-border-color-light);
      font-size: 12px;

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

    .morePanelButton {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      min-height: 28px;
      padding: 0 10px;
      border: 1px solid var(--el-border-color-light);
      border-radius: var(--ui-radius-large);
      color: var(--el-text-color-secondary);
      font-size: 12px;
      font-weight: 500;
      line-height: 22px;
      cursor: pointer;
      white-space: nowrap;

      &:hover { color: var(--el-color-primary); }

      &.active {
        border-color: var(--el-color-primary);
        color: var(--el-color-primary);
        background: color-mix(in srgb, var(--el-color-primary) 10%, transparent);
      }
    }

    .morePanelLabel { max-width: 72px; overflow: hidden; text-overflow: ellipsis; }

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

      &.expanded {
        max-height: min(50vh, 420px);
        overflow-y: auto;
        padding: 8px;
        border: 1px solid var(--el-border-color);
        border-radius: 16px;
        background: var(--el-bg-color);
        box-shadow: var(--el-box-shadow);
      }
    }

    .modelPillToggle {
      .modelPillLabel { max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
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

  @media (max-width: 1100px) {
    .workspaceTools .panelSwitcherGroup {
      left: 64px;
      right: 12px;
      max-width: none;
      transform: none;

      .panelSwitcher { flex: 1; min-width: 0; }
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
