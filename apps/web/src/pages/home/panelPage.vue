<template>
  <div v-if="component" v-show="active">
    <component :is="component" />
  </div>
  <teleport v-if="workspaceTarget" :to="workspaceTarget">
    <main v-for="tab in tabs" v-show="activePanelTab === tab" :key="tab.key" class="panelWorkspace" :aria-label="tab.title">
      <panelScope :workspace="tab.workspace">
        <component :is="tab.component" :ref="(instance: vue.ComponentPublicInstance | Element | null) => bindClose(tab, instance)" v-bind="tab.props"
          :active="activePanelTab === tab" @back="closePanelTab(tab)" />
      </panelScope>
    </main>
  </teleport>
  <workspacePicker ref="picker" hideTrigger />
</template>

<script setup lang="ts">
import * as vue from "vue";
import * as elementPlus from "element-plus";
import "element-plus/theme-chalk/index.css";
import { Zip, ZipPassThrough } from "fflate";
import { createBrowserFfmpeg } from "@toonflow/ffmpeg/browser";
import { analysisPath, analyzeVideoSamples, saveSceneAsset } from "@toonflow/node-frame-analysis/videoAnalysis";
import { composeVideo, maxComposeClips, validCompositionPaths } from "@toonflow/node-video/videoJobs";
import { runMediaJob } from "@toonflow/node-shared/mediaModelJob";
import { panelContextKey, type PanelDirectory, type PanelFiles, type PanelProjectCardProps } from "@toonflow/panel-scaffold/runtime";
import { findNodeModel, useNodeAi, type NodeMediaPrice } from "@toonflow/nodes-scaffold/nodeAi";
import type { ConfirmMediaCost } from "@toonflow/node-shared/useNodeGeneration";
import { getNodeProviderLabel } from "@toonflow/node-shared/groupNodeModels";
import { sumMediaPrices } from "@toonflow/node-shared/useMediaPrice";
import { getQuoteTotal, getVideoRatios } from "@toonflow/providers";
import { pcmToWav } from "@toonflow/node-shared/pcmPreview";
import { browserOnly, disabledReason } from "@toonflow2/webHook/features";
import { translate } from "@toonflow/i18n/vue";
import videoPlayer from "@/components/videoPlayer.vue";
import saveFile from "@/lib/saveFile";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { createProject, projectNameError, promptProjectName } from "@/lib/workspaceProjects";
import { createPluginDB } from "@/lib/pluginDB";
import { useTenantFeature } from "@/pages/multiTenant/tenantUi";
import { currentUser, publicWeb } from "@/stores/multiTenant";
import { usePanelWorkspaces, type PanelTab } from "@/stores/panelWorkspaces";
import { provideWorkspaceProject, useWorkspaceStore, type Project } from "@/stores/workspace";
import workspacePicker from "./workspacePicker.vue";
import panelModelPicker from "./panelModelPicker.vue";
import panelPromptInput from "./panelPromptInput.vue";
import projectCard from "./pages/projects/projectCard.vue";
import projectLaunchCard from "./pages/projects/projectLaunchCard.vue";
import type { HomePanel } from "./panels";

const props = defineProps<{ panel: HomePanel; active: boolean; workspaceTarget?: HTMLElement }>();
const emit = defineEmits<{ close: []; back: [] }>();
const { tabs, activePanelTab, openWorkspace, closePanelTab, disposeWorkspaces } = usePanelWorkspaces(props.panel.id, () => emit("back"), boundProject);
const component = vue.shallowRef<vue.Component>();
const { name, revision } = props.panel;
const host = window as typeof window & { toonflowPanels?: Record<string, vue.Component> };
const controller = new AbortController();
const script = document.createElement("script");

const picker = vue.ref<InstanceType<typeof workspacePicker>>();
const workspaceStore = useWorkspaceStore();
const owner = currentUser.value?.id;
const db = createPluginDB("panel", name, () => !controller.signal.aborted);
// 只接受本次面板实例签发的对象。插件传回的路径、复制的对象均不能替代已校验的项目。
const projects = new WeakMap<PanelDirectory, Project>();

function checkActive() {
  controller.signal.throwIfAborted();
  if (owner !== currentUser.value?.id) throw new Error("当前账号已变更，请重新打开面板");
}

function boundProject(workspace: PanelDirectory) {
  checkActive();
  const project = projects.get(workspace);
  if (!project) throw new Error("工作目录绑定无效，请在当前面板中重新绑定");
  return project;
}

function exportName(name: string) {
  if (typeof name !== "string" || !name.trim() || /[\\/:*?"<>|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]|[. ]$/.test(name)
    || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) || new TextEncoder().encode(name).length > 255) {
    throw new Error("请提供有效的导出文件名");
  }
  return name;
}

async function bindDirectory(path: string): Promise<PanelDirectory> {
  checkActive();
  if (typeof path !== "string" || !path.trim()) throw new Error("请提供工作目录");
  const checked = await workspaceStore.checkProject(path, controller.signal);
  checkActive();
  const { directory } = checked;
  const directoryLabel = checked.name || (browserOnly && directory.split("/").at(-1)) || directory;
  const { list, read, readText, readJson, readTextSnapshot, write, writeJson, writeTextSnapshot, mkdir, remove, acquireUrl } = useWorkspaceFiles(() => {
    checkActive();
    return directory;
  });
  async function readExport(path: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const bytes = await read(path);
    checkActive();
    signal?.throwIfAborted();
    return bytes;
  }
  const files = Object.freeze<PanelFiles>({
    list, read, readText, readJson, readTextSnapshot, write, writeJson, writeTextSnapshot, mkdir, remove, acquireUrl,
    saveAs(path, fileName, signal) {
      checkActive();
      signal?.throwIfAborted();
      return saveFile(async () => new Blob([await readExport(path, signal)]), exportName(fileName));
    },
    saveZip(entries, fileName, signal) {
      checkActive();
      signal?.throwIfAborted();
      if (!Array.isArray(entries) || !entries.length || entries.length > 65535) throw new Error("单个 ZIP 需要包含 1 至 65535 个文件");
      const items = entries.map(({ path, name }) => ({ path, name: exportName(name) }));
      if (new Set(items.map(item => item.name.normalize().toLowerCase())).size !== items.length) throw new Error("ZIP 中的文件名不能重复");
      return saveFile(async () => {
        // ACT: 保存接口接收完整 Blob，逐个读取并原样打包，超过 512 MB 需改为流式保存。
        const chunks: Blob[] = [];
        let size = 0;
        const archive = new Zip((error, bytes) => {
          if (error) throw error;
          size += bytes.byteLength;
          if (size > 512 * 1024 * 1024) throw new Error("打包文件超过 512 MB，请分批下载");
          chunks.push(new Blob([bytes]));
        });
        for (const item of items) {
          const bytes = await readExport(item.path, signal);
          const entry = new ZipPassThrough(item.name);
          archive.add(entry);
          entry.push(new Uint8Array(bytes), true);
        }
        archive.end();
        return new Blob(chunks, { type: "application/zip" });
      }, exportName(fileName));
    },
    async writeWav(path, audio, frameCount) {
      checkActive();
      if (!Number.isSafeInteger(frameCount) || frameCount < 1 || frameCount > audio.length) throw new Error("音频截取范围无效");
      const channels = audio.numberOfChannels;
      const samples = new Float32Array(frameCount * channels);
      for (let channel = 0; channel < channels; channel++) {
        const data = audio.getChannelData(channel);
        for (let i = 0; i < frameCount; i++) samples[i * channels + channel] = data[i]!;
      }
      await write(path, pcmToWav(samples.buffer, { sampleRate: audio.sampleRate, channels, format: "f32le" }), true);
    },
  });
  const workspace = Object.freeze({ directory, directoryLabel, files });
  projects.set(workspace, { ...checked, name: directoryLabel, lastOpenedAt: Date.now() });
  return workspace;
}

const agent = vue.defineAsyncComponent(() => import("@/components/agent/index.vue"));
const agentPanel = useTenantFeature("agent.panel");
const modelCatalog = useTenantFeature("models.catalog");

// 仅转发面板卡片的公开属性，隔离普通项目的重命名、列表更新和回收站操作。
const panelProjectCard: vue.FunctionalComponent<PanelProjectCardProps> = card => vue.h(projectCard, {
  project: card.project, disabled: card.disabled, icon: card.icon, panelActions: true,
  beforeExport: card.beforeExport, onSelect: card.onSelect, onRemove: card.onRemove,
});
panelProjectCard.inheritAttrs = false;

function bindClose(tab: PanelTab, instance: vue.ComponentPublicInstance | Element | null) {
  const guard = (instance as Pick<PanelTab, "beforeClose"> | null)?.beforeClose;
  tab.beforeClose = typeof guard === "function" ? guard : undefined;
}

async function closeWorkspace(id: string) {
  checkActive();
  const tab = tabs.value.find(item => item.id === id);
  if (tab && !await closePanelTab(tab)) throw new Error("项目未关闭，已保留在列表中");
}

function mediaTotal(prices: readonly (NodeMediaPrice | null)[]) {
  const units = new Set<string>();
  for (const item of prices) {
    if (!item) return;
    const amount = item.totalAmount ?? getQuoteTotal(item.price, item.tips);
    // 供应商可能展示单价或区间，不能把其中第一个数字替换成批次总额。
    if (amount === undefined || getQuoteTotal(item.price) !== amount) return;
    // ACT: 共享合计按十进制小数位数取整，科学计数法的金额只展示明细，避免被舍入为零。
    if (prices.length > 1 && String(amount).includes("e-")) return;
    units.add(item.price.replace(/\d[\d,]*(?:\.\d+)?/, "").trim());
  }
  if (units.size !== 1) return;
  const total = sumMediaPrices(prices);
  if (total && getQuoteTotal(total.price) !== undefined) return total;
}

function providePanel(fixed?: PanelDirectory) {
  const workspace = vue.shallowRef(fixed);
  const ai = useNodeAi();
  const lifetime = new AbortController();
  vue.onScopeDispose(() => lifetime.abort());
  const confirmCost = vue.inject<ConfirmMediaCost | undefined>("confirmMediaCost", undefined);
  const directory = vue.computed(() => workspace.value?.directory);
  const directoryLabel = vue.computed(() => workspace.value?.directoryLabel);
  provideWorkspaceProject(vue.computed(() => workspace.value ? boundProject(workspace.value) : null));
  let selecting = false;

  async function createDirectory(name?: string) {
    checkActive();
    if (fixed || !publicWeb.value || selecting) throw new Error("当前面板不能新建项目");
    selecting = true;
    try {
      const requested = name ?? await promptProjectName(translate("新建项目"), translate("创建项目"));
      checkActive();
      const message = projectNameError(requested);
      if (message) throw new Error(message);
      const project = await createProject(requested.trim());
      checkActive();
      return { directory: project.id, directoryLabel: project.name };
    } finally { selecting = false; }
  }

  async function chooseDirectory(onCreate?: () => void) {
    if (fixed) throw new Error("当前标签已绑定工作目录，请返回面板选择其他目录");
    if (selecting || controller.signal.aborted) return null;
    selecting = true;
    try {
      const selected = await picker.value?.chooseDirectory(onCreate);
      if (!selected || controller.signal.aborted) return null;
      workspace.value = await bindDirectory(selected);
      return workspace.value.directory;
    } finally {
      selecting = false;
    }
  }

  function getWorkspaceFiles() {
    checkActive();
    if (!workspace.value) throw new Error("请先选择工作目录");
    return workspace.value.files;
  }

  async function prepareVideo(signal: AbortSignal, folder?: "clips" | "exports") {
    if (!workspace.value) throw new Error("请先选择工作目录");
    const { directory } = boundProject(workspace.value);
    const active = AbortSignal.any([signal, lifetime.signal, controller.signal]);
    active.throwIfAborted();
    const ffmpeg = browserOnly ? await createBrowserFfmpeg(directory, active) : { directory };
    const files = useWorkspaceFiles(directory);
    if (browserOnly && folder) {
      for (const path of ["assets", "assets/" + folder]) {
        active.throwIfAborted();
        await files.mkdir(path).catch(error => { if (error?.response?.data?.data?.code !== "EEXIST") throw error; });
      }
    }
    return { ffmpeg, workspace: files, signal: active };
  }

  const conversation = vue.computed(() => {
    if (!directory.value || disabledReason("agent")) return;
    if (publicWeb.value && (!agentPanel.value || !modelCatalog.value)) return;
    return agent;
  });
  vue.provide(panelContextKey, {
    db, openWorkspace, closeWorkspace,
    files: { directory, directoryLabel, chooseDirectory, bindDirectory, getWorkspaceFiles,
      createDirectory: publicWeb.value && !fixed ? createDirectory : undefined },
    media: {
      maxSourceBytes: 100 * 1024 * 1024,
      maxComposeClips,
      async analyzeVideo({ source, signal, onProgress }) {
        const job = await prepareVideo(signal);
        const result = await analyzeVideoSamples({
          ...job, source,
          onProgress: (percent, label) => onProgress?.(percent, label),
        });
        job.signal.throwIfAborted();
        checkActive();
        onProgress?.(100, "拆镜完成");
        return result;
      },
      async clipVideo({ source, start, end, signal }) {
        const input = analysisPath(source);
        const path = `assets/clips/${crypto.randomUUID()}.mp4`;
        const job = await prepareVideo(signal, "clips");
        await saveSceneAsset(job.ffmpeg, input, path, { action: "sceneReference", start, end }, job.signal);
        job.signal.throwIfAborted();
        checkActive();
        return { path, mimeType: "video/mp4" };
      },
      async composeVideo({ clips, signal, onProgress }) {
        if (!Array.isArray(clips) || !clips.length || clips.length > maxComposeClips) throw new Error(`每次可合成 1 至 ${maxComposeClips} 段视频`);
        const paths = Array.from(clips, clip => clip?.path);
        const path = `assets/exports/${crypto.randomUUID()}.mp4`;
        if (!validCompositionPaths(paths, path)) throw new Error("请选择当前项目生成的视频片段");
        const job = await prepareVideo(signal, "exports");
        const progress = (done: number, total: number) => {
          const percent = Math.floor(done * 100 / total);
          onProgress?.(percent, percent < 10 ? "检查片段" : percent < 99 ? "合成视频" : "保存成片");
        };
        progress(0, 100);
        if (typeof job.ffmpeg === "function") {
          await composeVideo(job.ffmpeg, paths, path, job.signal, progress);
        } else {
          await runMediaJob("/api/workspaces/processMedia", {
            directory: job.ffmpeg.directory, source: paths[0], output: path,
            options: { action: "compose", attachments: paths.slice(1) },
          }, job.signal, progress);
        }
        job.signal.throwIfAborted();
        checkActive();
        onProgress?.(100, "合成完成");
        return { path, mimeType: "video/mp4" };
      },
    },
    ai: {
      ...ai, getVideoRatios,
      getMediaPriceTotal: prices => mediaTotal(prices)?.price,
      async confirmMediaCost(request, signal, reviewed) {
        checkActive();
        if (!confirmCost) throw new Error("费用提醒尚未就绪，请重新加载页面后再生成");
        const batch = Array.isArray(request) ? request : [request];
        const input = batch[0];
        if (!input || (reviewed && reviewed.length !== batch.length)) throw new Error("生成数量已变更，请重新确认");
        if (batch.some(item => item.directory !== directory.value)) throw new Error("工作目录已变更，请重新确认");
        if (batch.some(item => item.providerId !== input.providerId || item.modelId !== input.modelId ||
          item.mediaType !== input.mediaType)) throw new Error("请分别确认不同模型的生成费用");
        const model = findNodeModel(await ai.getMediaModels(signal), input);
        if (!model || model.type !== input.mediaType) throw new Error("所选模型不可用，请重新选择");
        async function quote(quoteSignal: AbortSignal) {
          const prices: (NodeMediaPrice | null)[] = [];
          for (const [index, item] of batch.entries()) {
            quoteSignal.throwIfAborted();
            const price = model?.supportsPrice ? await ai.getMediaPrice(item, quoteSignal, true) : null;
            const previous = reviewed?.[index];
            if (reviewed && (price?.price !== previous?.price || price?.tips !== previous?.tips ||
              price?.totalAmount !== previous?.totalAmount)) throw new Error("模型报价已变化，请重新询价并确认");
            prices.push(price);
          }
          return prices.length === 1 ? prices[0]! : mediaTotal(prices) ?? null;
        }
        // 用户关闭高额提醒后，仍要核对面板中已确认的报价。整批合并为一次宿主提醒。
        const checked = reviewed ? await quote(signal) : undefined;
        const confirmed = await confirmCost(
          { providerId: input.providerId, providerLabel: getNodeProviderLabel(model) || input.providerId, mediaType: input.mediaType },
          checked === undefined ? quote : () => Promise.resolve(checked),
          signal,
        );
        checkActive();
        return confirmed && !signal.aborted && input.directory === directory.value;
      },
    },
    components: {
      conversation, projectLaunchCard, projectCard: panelProjectCard, videoPlayer,
      modelPicker: panelModelPicker, promptInput: panelPromptInput,
    },
  });
}

providePanel();
// 有绑定的标签各自提供文件、对话和模型生命周期，其他标签继续继承面板入口。
const panelScope = vue.defineComponent({
  props: { workspace: Object as vue.PropType<PanelDirectory> },
  setup(props, { slots }) {
    if (props.workspace) providePanel(props.workspace);
    return () => slots.default?.();
  },
});

function fail(error: unknown) {
  if (controller.signal.aborted) return;
  disposeWorkspaces();
  elementPlus.ElMessage.error(error instanceof Error ? error.message : "无法打开面板");
  emit("close");
}

vue.onErrorCaptured(error => {
  fail(error);
  return false;
});

vue.onMounted(async () => {
  try {
    const response = await fetch(`/api/panels/files?name=${name}&revision=${revision}`, { signal: controller.signal, redirect: "error" });
    if (!response.ok) throw new Error("面板已更新或不可用，请重新打开");
    const bytes = await response.arrayBuffer();
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    if (Array.from(digest, value => value.toString(16).padStart(2, "0")).join("") !== revision) throw new Error("面板脚本完整性校验失败");
    if (controller.signal.aborted) return;
    Object.assign(host, { toonflowPanelHost: { vue, elementPlus } });
    // 使用刚刚校验过的字节，避免再次请求时版本改变，也适用于单文件网页。
    script.src = URL.createObjectURL(new Blob([bytes], { type: "text/javascript" }));
    script.onload = () => {
      if (controller.signal.aborted) return;
      const panel = host.toonflowPanels?.[name];
      if (!panel || !Object.hasOwn(host.toonflowPanels!, name) || !["object", "function"].includes(typeof panel)) {
        return fail(new Error("面板脚本未导出对应的组件"));
      }
      component.value = panel;
    };
    script.onerror = () => fail(new Error("面板脚本加载失败"));
    document.head.append(script);
  } catch (error) { fail(error); }
});

vue.onUnmounted(() => {
  controller.abort();
  script.remove();
  if (script.src) URL.revokeObjectURL(script.src);
  document.getElementById("toonflowPanel-" + name)?.remove();
  delete host.toonflowPanels?.[name];
});
</script>

<style scoped lang="scss">
.panelWorkspace {
  position: relative;
  height: var(--appContentHeight);
  overflow: auto;
  background: var(--el-bg-color);
  color: var(--el-text-color-primary);
}
</style>
