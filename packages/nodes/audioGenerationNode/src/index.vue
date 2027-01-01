<template>
  <nodeSkeleton
    v-bind="nodeProps"
    :processing="generationText || uploading"
    :topVisible="node.selected"
    :slotDisabled="busy"
    :bottomVisible="node.selected"
    :bottomWidth="660"
    topWidth="max-content"
    :downloadUrl="previewUrl"
    :downloadName="outputFile?.url.split(/[\\/]/).at(-1)"
    :fullscreenVisible="false"
    style="width: 360px">
    <template #processingMask="{ text }"><generationMask :text="text" :startedAt="startedAt" /></template>
    <template #statusMask>
      <generationFailure v-if="failureReason" :message="failureReason" @close="generationState.dismissFailure" />
    </template>
    <template #topActions>
      <mediaHistory mediaType="audio" :current="outputFile" :disabled="busy" @select="outputs.audio = { dataType: 'AUDIO', value: $event }" />
      <el-button :icon="IconTextRecognition" :loading="transcribing" :disabled="busy || !outputFile" text title="语音转文字" aria-label="语音转文字" @click.stop="transcribe">语音转文字</el-button>
      <el-button v-if="transcribing" :icon="IconPlayerStopFilled" text title="取消转文字" aria-label="取消转文字" @click.stop="cancelTranscription">取消</el-button>
      <el-button :icon="IconScissors" :disabled="busy || !previewUrl" text title="剪辑音频" aria-label="剪辑音频" @click.stop="actions?.open('audioClip', $event)">剪辑音频</el-button>
      <el-button :icon="IconGauge" :disabled="busy || !previewUrl" text title="调整播放速度" aria-label="调整播放速度" @click.stop="actions?.open('audioSpeed', $event)">调整播放速度</el-button>
      <el-button :icon="IconReplace" :loading="uploading" :disabled="busy" text title="替换音频" aria-label="替换音频" @click.stop="toolMenu?.replaceSource('替换音频')">替换音频</el-button>
      <mediaToolMenu ref="toolMenu" :tools="actions?.audioSourceTools ?? []" :source="outputFile" sourceKind="audio" :importSource="setAudioFile" :disabled="busy" @select="actions?.openTool($event)" />
    </template>
    <mediaNodePreview :src="previewUrl" :inert="running || !!failureReason" :retrieveDisabled="busy" class="audioContent nopan">
      <audioPlayer v-if="previewUrl" ref="player" v-model:pcmOptions="pcmOptions" class="audioPreview" :src="previewUrl" :mimeType="outputFile?.mimeType" @loadedmetadata="updateNodeInternals" />
      <div v-else class="audioEmpty" role="img" aria-label="暂无生成音频"><icon-music-bolt :size="48" stroke="1.25" aria-hidden="true" /></div>
    </mediaNodePreview>
    <template #bottom>
      <generationCard :editor="promptEditor">
        <template #header>
          <referenceItem v-if="refList.length" v-model="refList" @preview="setReferencePreview" @remove="removeReference" />
        </template>
        <promptInput ref="promptEditor" v-model="data.promptModel" v-model:text="data.prompt" :references="referenceMentions" :materials="materialMentions" :selectMaterial="selectMaterialReference" :selectAsset="selectAssetReference" placeholder="描述您想要的音频效果或输入待朗读文本" />
        <template #footer>
          <modelSelect
            modelType="audio"
            :empty="!models.length"
            :modelValue="selectedModel ? data.model : ''"
            :missing="!!data.model && !selectedModel && modelsLoaded"
            class="modelSelect"
            filterable
            :loading="modelsLoading"
            :disabled="busy"
            placeholder="选择模型"
            aria-label="音频生成模型"
            noDataText="请先在设置中添加音频模型"
            placement="top-start"
            @update:modelValue="selectModel"
            @visibleChange="(visible: boolean) => visible && loadModels().catch(error => showNodeError(error, '模型读取失败'))">
            <template v-if="!selectedModel" #prefix><icon-music-bolt :size="17" /></template>
            <template #label="{ label }"><modelLabel :label="label" :providerId="selectedModel?.providerId" :modelId="selectedModel?.modelId" :tags="selectedModel?.tags" :icon="selectedModel?.icon" /></template>
            <el-option-group v-for="provider in modelGroups" :key="provider.id" :label="provider.label">
              <el-option v-for="item in provider.models" :key="item.modelId" :label="item.label" :value="getNodeModelKey(item)">
                <modelLabel :label="item.label" :providerId="item.providerId" :modelId="item.modelId" :tags="item.tags" :icon="item.icon" />
              </el-option>
            </el-option-group>
          </modelSelect>
          <generationSettings v-model:language="data.language" v-model:sampleRate="data.sampleRate" v-model:format="data.format" v-model:other="data.other" :model="selectedModel" :disabled="busy || !selectedModel"
            @update:language="modelMemory.remember" @update:sampleRate="modelMemory.remember" @update:format="modelMemory.remember" @update:other="modelMemory.remember" />
          <div class="generationActions">
            <mediaPrice v-if="generationInput && !running && !pendingRecovery" :quote="mediaQuote" />
            <generationButton
              :running="running"
              :pendingRecovery="pendingRecovery"
              :promptChanged="promptChanged"
              :changedParameters="changedParameters"
              :disabledReason="generationDisabled"
              title="生成音频"
              @click="running ? generationState.requestStop() : requestGeneration()" />
          </div>
        </template>
      </generationCard>
    </template>
  </nodeSkeleton>
  <audioActions ref="actions" v-model:pcmOptions="pcmOptions" :file="outputFile" :src="previewUrl" :disabled="generating || deleting || uploading || transcribing" @pause="player?.pause()" />
</template>

<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref, shallowRef, watch } from "vue";
import { ElButton, ElOption, ElOptionGroup } from "element-plus";
import { IconGauge, IconMusicBolt, IconPlayerStopFilled, IconScissors, IconReplace, IconTextRecognition } from "@tabler/icons-vue";
import { findNodeModel, getNodeModelIdentity, getNodeModelKey, isTypeCompatible, nodeSkeleton, nodeTools, useNode, useNodeInputs, useNodeModelSelection, z, type NodeAudioRequest, type NodeHandle, type NodeInputValue, type NodeMediaModel } from "@toonflow/nodes-scaffold/runtime";
import { groupNodeModels } from "@toonflow/node-shared/groupNodeModels";
import modelLabel from "@toonflow/node-shared/modelLabel";
import modelSelect from "@toonflow/node-shared/modelSelect";
import { showNodeError } from "@toonflow/node-shared/showNodeError";
import { useNodeGeneration } from "@toonflow/node-shared/useNodeGeneration";
import { useAudioTranscription } from "@toonflow/node-shared/useAudioTranscription";
import { getMediaMimeType } from "@toonflow/node-shared/mediaTypes";
import type { PcmOptions } from "@toonflow/node-shared/pcmPreview";
import { useNodeReferences } from "@toonflow/node-shared/useNodeReferences";
import { getModelFormValues, useModelForm, useModelMemory } from "@toonflow/node-shared/useModelForm";
import audioPlayer from "@toonflow/node-audio/audioPlayer";
import audioActions from "@toonflow/node-audio/audioActions";
import mediaToolMenu from "@toonflow/node-shared/mediaToolMenu";
import generationCard from "@toonflow/node-shared/generationCard";
import generationMask from "@toonflow/node-shared/generationMask";
import generationFailure from "@toonflow/node-shared/generationFailure";
import promptInput from "@toonflow/node-shared/promptInput";
import referenceItem from "@toonflow/node-shared/referenceItem";
import mediaPrice from "@toonflow/node-shared/mediaPrice";
import generationButton from "@toonflow/node-shared/generationButton";
import mediaNodePreview from "@toonflow/node-shared/mediaNodePreview";
import mediaHistory from "@toonflow/node-shared/mediaHistory";
import { useMediaPrice } from "@toonflow/node-shared/useMediaPrice";
import generationSettings from "./components/generationSettings.vue";
import { formatOptions, languageOptions, sampleRateOptions } from "./audioSettings";

defineOptions({
  inheritAttrs: false,
  icon: IconMusicBolt,
  handles: [
    { id: "in", type: "target", dataType: ["IMAGE", "AUDIO", "STRING"], label: "图片或音频限1个，文本不限" },
    { id: "audio", type: "source", dataType: "AUDIO", label: "音频输出" },
  ] satisfies NodeHandle[],
});
const { id, node, nodeProps, nodeEvent, outputs, files, ai, updateNodeInternals } = useNode({ label: "音频生成", onModelsChanged: () => void refreshProviderModels() });
type PromptModel = NonNullable<InstanceType<typeof promptInput>["$props"]["modelValue"]>;
const data = computed(() => node.data as { prompt: string; promptModel: PromptModel; model: string; language: string; sampleRate: number; format: string; other: Record<string, unknown> });
data.value.prompt ??= "";
data.value.promptModel ??= [];
data.value.model ??= "";
data.value.language ??= "zh-CN";
data.value.sampleRate ??= 24000;
data.value.format ??= "wav";
data.value.other ??= {};
const { refList, referenceMentions, materialMentions, selectMaterialReference, selectAssetReference, setReferencePreview, removeReference } = useNodeReferences();
const models = shallowRef<NodeMediaModel[]>([]);
const modelsLoading = ref(false);
const modelsLoaded = ref(false);
const uploading = ref(false);
const deleting = ref(false);
const toolMenu = ref<InstanceType<typeof mediaToolMenu>>();
const player = ref<InstanceType<typeof audioPlayer>>();
const actions = ref<InstanceType<typeof audioActions>>();
const promptEditor = ref<InstanceType<typeof promptInput>>();
const outputFile = computed(() => outputs.value.audio?.dataType === "AUDIO" ? outputs.value.audio.value : undefined);
const pcmOptions = ref<Partial<PcmOptions>>({});
watch(() => outputFile.value?.url, () => { pcmOptions.value = {}; }, { flush: "sync" });
const { processing: transcribing, transcribe, cancel: cancelTranscription, cancelAndWait: cancelTranscriptionAndWait } = useAudioTranscription(outputFile);
let disposed = false;
let generationController: AbortController | undefined;
let generation: Promise<void> | undefined;
let modelsRequest: Promise<void> | undefined;
let modelsRefreshPending = false;
const selectedModel = useNodeModelSelection(models, computed({ get: () => data.value.model, set: value => { data.value.model = value; } }));
const modelMemory = useModelMemory("audio", data, ["language", "sampleRate", "format"]);
useModelForm(data, selectedModel);
const modelGroups = computed(() => groupNodeModels(models.value));
const generationPrompt = computed(() => [data.value.prompt.trim(), ...refList.value.flatMap((item, index) =>
  item.dataType === "STRING" && item.value?.trim() ? [`参考 ${index + 1}：\n${item.value.trim()}`] : [])].filter(Boolean).join("\n\n"));
const generationInput = computed<Omit<NodeAudioRequest, "directory"> | undefined>(() => {
  const choice = selectedModel.value;
  if (!choice) return;
  return {
    ...getNodeModelIdentity(choice),
    prompt: generationPrompt.value,
    language: data.value.language,
    sampleRate: data.value.sampleRate,
    format: data.value.format,
    other: Object.keys(data.value.other).length ? { ...data.value.other } : undefined,
    outputDirectory: `assets/${id}`,
    images: refList.value.flatMap(item => item.dataType === "IMAGE" && item.value ? [{ path: item.value.url, mimeType: item.value.mimeType }] : []),
    audios: refList.value.flatMap(item => item.dataType === "AUDIO" && item.value ? [{ path: item.value.url, mimeType: item.value.mimeType }] : []),
  };
});
const mediaQuote = useMediaPrice(ai, "audio", () => generationInput.value, selectedModel);
const generationState = useNodeGeneration(outputs, () => generationController?.abort(), {
  ai, models, modelsLoaded, quote: mediaQuote,
  inputs: () => ({
    prompt: data.value.prompt, references: refList.value,
    parameters: {
      模型: data.value.model, 语种: data.value.language, 采样率: data.value.sampleRate,
      输出格式: data.value.format, 自定义配置: JSON.stringify(data.value.other),
    },
  }),
});
const { generating, running, changedParameters, promptChanged, failureReason, reportError, generationText, startedAt, pendingRecovery, cancelling } = generationState;
const generationDisabled = computed(() => generationState.disabledReason(
  deleting.value || uploading.value || transcribing.value || actions.value?.processing, selectedModel.value, !!generationPrompt.value
));
watch(running, active => { if (active) player.value?.pause(); });
const busy = computed(() => generating.value || uploading.value || deleting.value || transcribing.value || !!actions.value?.processing);
watch(busy, value => { if (!value && modelsRefreshPending) void refreshProviderModels(); });
const previewUrl = files.useFileUrl(outputFile, error => showNodeError(error, "音频读取失败"));

function referencesAllowed(values: NodeInputValue[]) {
  return values.filter(item => isTypeCompatible(item.dataType, ["IMAGE", "AUDIO"])).length <= 1;
}

const inputs = useNodeInputs();
nodeEvent.on("canConnect", (connection, context) => referencesAllowed(inputs.getConnectionValues("in", connection, context)));

onMounted(() => {
  window.addEventListener("toonflow:plugin-installed", refreshProviderModels);
  window.addEventListener("toonflow:provider-config-changed", refreshProviderModels);
  void refreshProviderModels();
});
onScopeDispose(() => {
  disposed = true;
  window.removeEventListener("toonflow:plugin-installed", refreshProviderModels);
  window.removeEventListener("toonflow:provider-config-changed", refreshProviderModels);
  generationController?.abort();
});

async function refreshProviderModels(event?: Event) {
  if (event?.type === "toonflow:plugin-installed" && (event as CustomEvent<{ type?: string }>).detail?.type !== "provider") return;
  if (disposed) return;
  modelsRefreshPending = busy.value;
  if (modelsRefreshPending) return;
  try {
    await loadModels();
  } catch (error) {
    if (!disposed) showNodeError(error, "模型读取失败");
  }
}

function loadModels() {
  if (modelsRequest) return modelsRequest;
  modelsLoading.value = true;
  modelsRequest = ai.getMediaModels().then(items => {
    if (disposed) return;
    if (busy.value) {
      modelsRefreshPending = true;
      return;
    }
    models.value = items.filter(item => item.type === "audio");
    modelsLoaded.value = true;
    // ACT: 仅空配置选择默认模型（优先上次手动选择的模型和参数），临时不可用的模型保持原选择，避免静默换供应商。
    if (!data.value.model) modelMemory.apply(models.value, modelGroups.value[0]?.models[0]);
  }).finally(() => {
    modelsLoading.value = false;
    modelsRequest = undefined;
  });
  return modelsRequest;
}

function selectModel(value: string) {
  data.value.model = value;
  modelMemory.remember();
}

function requestGeneration() {
  return startGeneration().catch(error => reportError(error, "音频生成失败"));
}

async function startGeneration() {
  if (cancelling.value) throw new Error("任务正在取消，请稍后重试");
  if (busy.value || disposed) throw new Error("音频正在处理或节点已关闭，请稍后重试");
  if (pendingRecovery.value) {
    generation = generationState.resume().catch(error => reportError(error, "音频任务复查失败"));
    return { status: "generating" };
  }
  const input = generationInput.value;
  if (!input) throw new Error("请先选择音频模型");
  if (!generationPrompt.value) throw new Error("请输入生成提示词或待朗读文本");
  if (!referencesAllowed(refList.value)) throw new Error("图片和音频不能同时引用，且合计最多引用一个；文本数量不限");
  if (refList.value.some(item => item.value === undefined)) throw new Error("引用节点暂无内容，请先补充引用内容");
  if (!languageOptions.some(item => item.value === data.value.language) || !sampleRateOptions.includes(data.value.sampleRate) || !formatOptions.includes(data.value.format)) throw new Error("请重新选择有效的语种、采样率和输出格式");
  const controller = new AbortController();
  generationController = controller;
  generation = generationState.run(async directory => {
    const [result] = await generationState.generate("audio", { ...input, directory }, controller.signal);
    controller.signal.throwIfAborted();
    if (!result) throw new Error("供应商未返回音频");
    return result;
  }).catch(error => reportError(error, "音频生成失败")).finally(() => {
    generationController = undefined;
  });
  return { status: "generating" };
}

async function setAudioFile(file: File, canCommit?: () => boolean): Promise<string | void> {
  if (canCommit && !canCommit()) return;
  if (busy.value || disposed) return;
  const mimeType = getMediaMimeType(file);
  if (!mimeType.startsWith("audio/")) return void showNodeError("请选择音频文件", "音频替换失败");
  if (!file.size || file.size > 100 * 1024 * 1024) return void showNodeError("音频不能为空且不能超过 100 MB", "音频替换失败");
  uploading.value = true;
  try {
    const workspace = files.getWorkspaceFiles();
    const url = await files.uploadFile(file);
    if (canCommit && (disposed || !canCommit())) return;
    if (disposed) {
      await workspace.remove(url);
      return;
    }
    // ACT: 替换不删除旧音频，保留复制节点与撤销记录的文件引用。
    outputs.value.audio = { dataType: "AUDIO", value: { url, mimeType } };
    return url;
  } catch (error) {
    showNodeError(error, "音频替换失败");
  } finally {
    uploading.value = false;
  }
}

nodeEvent.on("save", reason => {
  if (uploading.value || (reason === "reload" && busy.value)) throw new Error("音频处理中，请完成或取消后再刷新节点");
});
nodeEvent.on("delete", async () => {
  if (uploading.value) throw new Error("音频正在替换，请稍后删除节点");
  deleting.value = true;
  try {
    await generationState.cancel(false);
    await Promise.all([generation, actions.value?.cancelAndWait(), cancelTranscriptionAndWait()]);
    await files.removeNodeFiles();
  } finally {
    deleting.value = false;
  }
});

function getConfig() {
  return {
    config: { providerId: selectedModel.value?.providerId ?? "", modelId: selectedModel.value?.modelId ?? "", language: data.value.language, sampleRate: data.value.sampleRate, format: data.value.format, other: { ...data.value.other } },
    models: models.value,
    languages: languageOptions,
    sampleRates: sampleRateOptions,
    formats: formatOptions,
    inputLimits: { text: "unlimited", imageOrAudio: 1 },
  };
}

nodeTools.register({
  name: "getConfig",
  description: "读取此音频生成节点的配置、自定义配置 other、可选音频模型、语种、采样率、输出格式与输入数量限制，models 中的 rules 声明自定义字段，不含密钥；文本不限，图片与音频互斥且合计最多一个，具体模型能力由供应商校验",
  parameters: z.strictObject({}),
  async execute(_args, { signal }) {
    signal?.throwIfAborted();
    await loadModels();
    signal?.throwIfAborted();
    return getConfig();
  },
});
nodeTools.register({
  name: "setConfig",
  description: "修改音频生成模型、语种、采样率、格式或自定义配置 other；先用 getConfig 查询选项，providerId 与 modelId 必须同时提供；other 按目标模型 rules 的 field 和值要求填写，仅更新传入字段，其余保留，切换模型时使用新模型默认值；不修改提示词、不启动生成",
  parameters: z.strictObject({
    providerId: z.string().min(1).optional(),
    modelId: z.string().min(1).optional(),
    language: z.string().optional(),
    sampleRate: z.number().int().positive().optional(),
    format: z.string().optional(),
    other: z.record(z.string(), z.json()).optional(),
  }).refine(args => (args.providerId === undefined) === (args.modelId === undefined), "providerId 与 modelId 必须同时提供"),
  async execute(args, { signal }) {
    signal?.throwIfAborted();
    if (busy.value || disposed) throw new Error("音频正在处理或节点已关闭，请稍后修改配置");
    await loadModels();
    signal?.throwIfAborted();
    if (busy.value || disposed) throw new Error("音频正在处理或节点已关闭，请稍后修改配置");
    const choice = args.modelId === undefined ? selectedModel.value : findNodeModel(models.value, { providerId: args.providerId ?? "", modelId: args.modelId });
    if (!choice) throw new Error("请选择 getConfig 返回的有效音频模型");
    if (args.language !== undefined && !languageOptions.some(item => item.value === args.language)) throw new Error("请选择 getConfig 返回的有效语种");
    if (args.sampleRate !== undefined && !sampleRateOptions.includes(args.sampleRate)) throw new Error("请选择 getConfig 返回的有效采样率");
    if (args.format !== undefined && !formatOptions.includes(args.format)) throw new Error("请选择 getConfig 返回的有效输出格式");
    const other = getModelFormValues(choice, choice === selectedModel.value ? data.value.other : {}, args.other);
    data.value.model = getNodeModelKey(choice);
    if (args.language !== undefined) data.value.language = args.language;
    if (args.sampleRate !== undefined) data.value.sampleRate = args.sampleRate;
    if (args.format !== undefined) data.value.format = args.format;
    data.value.other = other;
    return getConfig();
  },
});
nodeTools.register({
  name: "setPrompt",
  description: "修改此节点的音频生成提示词或待朗读文本，仅接收 prompt，支持 {{ref 1}} 等参考标记；语种 language、采样率 sampleRate、格式 format 等配置须先用 node:getConfig 查询能力，再单独调用 node:setConfig；不启动生成",
  parameters: z.strictObject({ prompt: z.string() }),
  execute({ prompt }) {
    if (deleting.value || disposed) throw new Error("节点正在删除或已关闭，请稍后修改");
    data.value.prompt = prompt;
    data.value.promptModel = prompt.split("\n").map(text => [{ type: "Write", text }]);
    return { prompt };
  },
});
nodeTools.register({
  name: "generateAudio",
  description: "使用当前提示词、模型、语种、采样率、格式和可选参考图片或音频启动后台生成；图片与音频互斥且合计最多一个，文本不限；立即返回已开始，用 getGenerationStatus 查询结果，cancelGeneration 停止等待，已提交的任务仍可能继续生成并扣费",
  parameters: z.strictObject({}),
  execute(_args, { signal }) {
    signal?.throwIfAborted();
    return startGeneration();
  },
});
</script>

<style scoped lang="scss">


.audioContent {
  position: relative;
  min-height: 144px;
  display: flex;
  align-items: center;

  .nodeSkeleton.resized & {
    height: 100%;
    min-height: 0;
    align-items: flex-start;

    .audioEmpty { height: 100%; min-height: 0; }
  }

  .audioPreview { display: block; width: 100%; border-radius: var(--el-border-radius-base); }
  .audioEmpty { display: grid; place-items: center; width: 100%; min-height: 144px; color: var(--el-text-color-placeholder); }
}
</style>
