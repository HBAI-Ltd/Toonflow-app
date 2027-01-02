<template>
  <nodeSkeleton
    v-bind="nodeProps"
    @pointerenter="resultUpdated = false"
    @pointerdown.capture="resultUpdated = false"
    @focusin="resultUpdated = false"
    :titleDetail="resolution"
    :updateLabel="resultUpdated && previewUrl ? '图片已更新' : undefined"
    :processing="generationText || uploading"
    v-model:bottomVisible="node.selected"
    :topVisible="node.selected"
    :slotHidden="!!editor?.mode"
    :slotDisabled="toolsDisabled || toolDialog?.busy"
    topWidth="max-content"
    :downloadUrl="previewUrl"
    :downloadName="outputFile?.url.split(/[\\/]/).at(-1)"
    @fullscreen="previewVisible = true"
    :bottomWidth="660"
    :mediaAspect="displayFile ? imageAspect : 0">
    <template #processingMask="{ text }"><generationMask :text="text" :startedAt="startedAt" /></template>
    <template #statusMask>
      <generationFailure v-if="previewFailure" :message="previewFailure" @close="generationState.dismissFailure" />
    </template>
    <template v-if="editor?.mode" #top><div ref="paintToolbar" /></template>
    <template #titleActions>
      <mediaDetails v-if="outputFile?.url" mediaType="image" :file="outputFile" :src="previewUrl" :previewSourceVersion="editor?.previewSourceVersion" />
    </template>
    <template #topActions>
      <imageEditMenu :disabled="toolsDisabled || toolDialog?.busy || !outputFile || !previewUrl || editor?.preparingPreview || !!editor?.previewError" @select="startEditor" />
      <el-button class="panoramaButton" :icon="IconPanoramaHorizontal" :disabled="toolDialog?.busy || generating || deleting || uploading || editor?.busy || lighting?.generating || multiAngle?.generating || gridSplit?.splitting || panorama?.busy || !previewUrl" text title="全景图" aria-label="全景图" @click.stop="panorama?.open($event)">全景图<icon-chevron-down class="menuChevron" :size="14" /></el-button>
      <el-button :icon="IconBrush" :disabled="toolDialog?.busy || generating || deleting || uploading || lighting?.generating || multiAngle?.generating || panorama?.busy || !previewUrl || gridSplit?.splitting" text title="涂抹重画" aria-label="涂抹重画" @click.stop="startEditor('inpaint')">涂抹重画</el-button>
      <el-button :icon="IconSun" :disabled="toolDialog?.busy || generating || deleting || uploading || lighting?.generating || multiAngle?.generating || panorama?.busy || !previewUrl || gridSplit?.splitting" text title="调整光线" aria-label="调整光线" @click.stop="openLighting">调整光线</el-button>
      <el-button :icon="IconCameraRotate" :disabled="toolDialog?.busy || generating || deleting || uploading || lighting?.generating || multiAngle?.generating || panorama?.busy || !previewUrl || gridSplit?.splitting" text title="更换视角" aria-label="更换视角" @click.stop="openMultiAngle">更换视角</el-button>
      <el-button :icon="IconLayoutGrid" :disabled="toolDialog?.busy || generating || deleting || uploading || lighting?.generating || multiAngle?.generating || panorama?.busy || !previewUrl" :loading="gridSplit?.splitting" text title="分格切图" aria-label="分格切图" @click.stop="gridSplit?.open($event)">分格切图</el-button>
      <mediaHistory mediaType="image" :current="outputFile" :disabled="toolDialog?.busy || generating || deleting || uploading || lighting?.generating || multiAngle?.generating || panorama?.busy" @select="selectHistoryOutput" />
      <el-button :icon="IconReplace" :loading="uploading" :disabled="toolDialog?.busy || generating || deleting || lighting?.generating || multiAngle?.generating || panorama?.busy" text title="替换图片" aria-label="替换图片" @click.stop="toolMenu?.replaceSource('替换图片')">替换图片</el-button>
      <mediaToolMenu ref="toolMenu" :tools="imageTools" :source="outputFile" sourceKind="image" :importSource="setImageFile" :disabled="toolsDisabled || toolDialog?.busy" @select="openTool($event)" />
    </template>
    <template #topRightActions>
      <el-button :icon="IconPencil" :disabled="toolDialog?.busy || generating || deleting || uploading || lighting?.generating || multiAngle?.generating || panorama?.busy || !previewUrl || gridSplit?.splitting" text title="标记" aria-label="标记" @click.stop="startEditor('mark')" />
    </template>
    <mediaNodePreview :src="previewUrl || inpaintGuideUrl" :inert="running || !!previewFailure"
      :retrieveDisabled="toolsDisabled || toolDialog?.busy || !!editor?.mode || lightingVisible || multiAngleVisible || panorama?.visible"
      class="imageContent nopan" @size="rememberSize">
      <imageEditor
        v-if="previewUrl"
        ref="editor"
        :src="previewUrl"
        :file="outputFile"
        :thumbnailRevision="historyRevision"
        :toolbarTarget="paintToolbar"
        :disabled="generating || deleting || uploading || lighting?.generating || multiAngle?.generating || panorama?.busy"
        alt="生成图片"
        :eager="sizeUnknown"
        @error="showNodeError('无法预览该图片', '图片预览失败')" />
      <div v-else-if="inpaintGuideUrl" class="inpaintGuide">
        <img :src="inpaintGuideUrl" alt="局部重绘标注图" draggable="false" @error="showNodeError('无法读取重绘标注图', '重绘标注读取失败')" />
        <span>红色标注为重绘区域</span>
      </div>
      <div v-else class="imageEmpty" role="img" aria-label="暂无生成图片">
        <icon-photo-ai :size="48" stroke="1.25" aria-hidden="true" />
      </div>
    </mediaNodePreview>
    <template v-if="editor?.mode !== 'mark'" #bottom>
      <div v-if="lightingVisible" ref="lightingTarget" />
      <div v-else-if="multiAngleVisible" ref="multiAngleTarget" />
      <generationCard v-else :editor="promptEditor">
        <template #header>
          <el-button v-if="inpaintGuideUrl && editor?.mode !== 'inpaint'" class="inpaintInfo" text :icon="IconBrush" @click="inpaintPreviewVisible = true">查看重绘标注</el-button>
          <referenceItem
            v-if="refList.length"
            v-model="refList"
            @preview="setReferencePreview"
            @remove="removeReference" />
        </template>
        <promptInput v-if="editor?.mode === 'inpaint'" ref="promptEditor" v-model="data.inpaintPromptModel" v-model:text="data.inpaintPrompt" :references="referenceMentions" :materials="materialMentions" :selectMaterial="selectMaterialReference" :selectAsset="selectAssetReference" />
        <promptInput v-else ref="promptEditor" v-model="data.promptModel" v-model:text="data.prompt" :references="referenceMentions" :materials="materialMentions" :selectMaterial="selectMaterialReference" :selectAsset="selectAssetReference" />
        <template #footer>
          <modelSelect
            v-if="editor?.mode !== 'inpaint'"
            modelType="image"
            :empty="!models.length"
            :modelValue="selectedModel ? data.model : ''"
            :missing="!!data.model && !selectedModel && modelsLoaded"
            class="modelSelect"
            filterable
            :loading="modelsLoading"
            :disabled="generating || deleting"
            placeholder="选择模型"
            aria-label="生成模型"
            noDataText="请先在设置中添加图片模型"
            placement="top-start"
            @update:modelValue="selectModel"
            @visibleChange="(visible: boolean) => visible && loadModels().catch((error) => showNodeError(error, '模型读取失败'))">
            <template v-if="!selectedModel" #prefix><icon-sparkles :size="17" /></template>
            <template #label="{ label }"><modelLabel :label="label" :providerId="selectedModel?.providerId" :modelId="selectedModel?.modelId" :tags="selectedModel?.tags" :icon="selectedModel?.icon" /></template>
            <el-option-group v-for="provider in modelGroups" :key="provider.id" :label="provider.label">
              <el-option
                v-for="item in provider.models"
                :key="item.modelId"
                :label="item.label"
                :value="getNodeModelKey(item)">
                <modelLabel :label="item.label" :providerId="item.providerId" :modelId="item.modelId" :tags="item.tags" :icon="item.icon" />
              </el-option>
            </el-option-group>
          </modelSelect>
          <imageGenerationSettings
            v-if="editor?.mode !== 'inpaint'"
            v-model:size="data.size"
            v-model:ratio="data.ratio"
            v-model:other="data.other"
            :model="selectedModel"
            :sizes="sizeOptions"
            :ratios="ratioOptions"
            :adjustment="adjustment"
            :disabled="generating || deleting || !selectedModel"
            @update:size="rememberSettings"
            @update:ratio="rememberSettings"
            @update:other="modelMemory.remember" />
          <el-button v-if="editor?.mode === 'inpaint'" class="confirmButton" type="primary" :icon="IconCheck" :loading="editor.busy" :disabled="deleting || uploading || !generationPrompt" @click="confirmInpaint().catch(error => showNodeError(error, '重绘节点创建失败'))">确认</el-button>
          <div v-else class="generationActions">
            <mediaPrice v-if="priceInput && !running && !pendingRecovery" :quote="mediaQuote" />
            <generationButton
              :running="running"
              :pendingRecovery="pendingRecovery"
              :promptChanged="promptChanged"
              :changedParameters="changedParameters"
              :disabledReason="generationDisabled"
              title="生成图片"
              @click="running ? generationState.requestStop() : requestGeneration()" />
          </div>
        </template>
      </generationCard>
    </template>
  </nodeSkeleton>
  <mediaToolDialog v-if="toolsMounted" ref="toolDialog" :file="outputFile" :src="imagePreviewUrl" :disabled="toolsDisabled" :run="runImageTool" />
  <imageLighting v-if="lightingVisible" ref="lighting" :src="imagePreviewUrl" :source="outputFile" :target="lightingTarget" :disabled="generating || deleting || uploading || gridSplit?.splitting" @close="lightingVisible = false" />
  <imageMultiAngle v-if="multiAngleVisible" ref="multiAngle" :src="imagePreviewUrl" :source="outputFile" :target="multiAngleTarget" :disabled="generating || deleting || uploading || gridSplit?.splitting" @close="multiAngleVisible = false" />
  <imagePanorama v-if="toolsMounted" ref="panorama" :src="imagePreviewUrl" :source="outputFile" :disabled="generating || deleting || uploading || editor?.busy || lighting?.generating || multiAngle?.generating || gridSplit?.splitting" @open="openPanorama" />
  <imageGridSplit v-if="toolsMounted" ref="gridSplit" :src="imagePreviewUrl" :disabled="generating || deleting || uploading || lighting?.generating || multiAngle?.generating || panorama?.busy" :active="node.selected && !toolDialog?.visible" />
  <el-image-viewer v-if="inpaintPreviewVisible && inpaintGuideUrl" :urlList="[inpaintGuideUrl]" teleported @close="inpaintPreviewVisible = false" />
  <el-image-viewer
    v-if="previewVisible && previewUrl"
    :urlList="[imagePreviewUrl]"
    teleported
    @close="previewVisible = false" />
</template>

<script setup lang="ts">
import mediaDetails from "@toonflow/node-shared/mediaDetails";
import generationMask from "@toonflow/node-shared/generationMask";
import generationFailure from "@toonflow/node-shared/generationFailure";
import mediaNodePreview from "@toonflow/node-shared/mediaNodePreview";
import { refreshedMediaUrl, useMediaSize } from "@toonflow/node-shared/mediaThumbnail";
import { computed, nextTick, onMounted, onScopeDispose, ref, shallowRef, watch } from "vue";
import { ElButton, ElOption, ElOptionGroup, ElImageViewer } from "element-plus";
import { IconCheck, IconPhotoAi, IconSparkles, IconReplace, IconLayoutGrid, IconBrush, IconPencil, IconSun, IconCameraRotate, IconPanoramaHorizontal, IconChevronDown } from "@tabler/icons-vue";
import { findNodeModel, getNodeModelIdentity, getNodeModelKey, nodeSkeleton, nodeTools, useNode, useNodeModelSelection, z, type NodeMediaValue, type NodeMediaModel, type NodeImageRequest, type NodeHandle } from "@toonflow/nodes-scaffold/runtime";
import { groupNodeModels } from "@toonflow/node-shared/groupNodeModels";
import { getMediaMimeType } from "@toonflow/node-shared/mediaTypes";
import mediaToolMenu from "@toonflow/node-shared/mediaToolMenu";
import mediaToolDialog from "@toonflow/node-shared/mediaToolDialog";
import type { MediaToolSelection } from "@toonflow/node-shared/mediaTools";
import { imageTools, runImageTool } from "@toonflow/node-image/imageTools";
import modelLabel from "@toonflow/node-shared/modelLabel";
import modelSelect from "@toonflow/node-shared/modelSelect";
import { showNodeError } from "@toonflow/node-shared/showNodeError";
import { useNodeGeneration } from "@toonflow/node-shared/useNodeGeneration";
import { useNodeReferences } from "@toonflow/node-shared/useNodeReferences";
import { getModelFormValues, useImageModelForm, useModelAdjustment, useModelMemory } from "@toonflow/node-shared/useModelForm";
import generationCard from "@toonflow/node-shared/generationCard";
import promptInput from "@toonflow/node-shared/promptInput";
import referenceItem from "@toonflow/node-shared/referenceItem";
import mediaHistory from "@toonflow/node-shared/mediaHistory";
import mediaPrice from "@toonflow/node-shared/mediaPrice";
import generationButton from "@toonflow/node-shared/generationButton";
import { useMediaPrice } from "@toonflow/node-shared/useMediaPrice";
import imageGridSplit from "@toonflow/node-image/imageGridSplit";
import imageEditor from "@toonflow/node-image/imageEditor";
import imageEditMenu, { type ImageEditMode } from "@toonflow/node-image/imageEditMenu";
import { buildInpaintRequest, useImageInpaint, type ImageInpaint } from "@toonflow/node-image/imageInpaint";
import imageLighting from "@toonflow/node-image/imageLighting";
import imagePanorama from "@toonflow/node-image/imagePanorama";
import imageMultiAngle from "@toonflow/node-image/imageMultiAngle";
import imageGenerationSettings from "@toonflow/node-shared/imageGenerationSettings";

defineOptions({
  inheritAttrs: false,
  icon: IconPhotoAi,
  handles: [
    { id: "in", type: "target", dataType: ["IMAGE", "STRING"], label: "图片、文本输入" },
    { id: "image", type: "source", dataType: "IMAGE", label: "图片输出" },
  ] satisfies NodeHandle[],
});
const { id, node, nodeProps, nodeEvent, outputs, files, ai, updateNodeInternals } = useNode({
  label: "图片生成",
  onModelsChanged: () => void refreshProviderModels(),
});
type PromptModel = NonNullable<InstanceType<typeof promptInput>["$props"]["modelValue"]>;
const data = computed(() => node.data as { prompt: string; promptModel: PromptModel; inpaintPrompt: string; inpaintPromptModel: PromptModel; model: string; size: string; ratio: string; other: Record<string, unknown>; inpaint?: ImageInpaint });
data.value.prompt ??= "";
data.value.promptModel ??= [];
data.value.inpaintPrompt ??= "";
data.value.inpaintPromptModel ??= [];
data.value.model ??= "";
data.value.size ??= "";
data.value.ratio ??= "16:9";
data.value.other ??= {};
const { refList, referenceMentions, materialMentions, selectMaterialReference, selectAssetReference, setReferencePreview, removeReference } = useNodeReferences();
const models = shallowRef<NodeMediaModel[]>([]);
const modelsLoading = ref(false);
const modelsLoaded = ref(false);
const uploading = ref(false);
const toolMenu = ref<InstanceType<typeof mediaToolMenu>>();
// 下面这些工具只能从工具栏打开：工具栏第一次出现时再创建，之后一直保留，不打断进行中的处理。
const toolsMounted = ref(false);
watch(toolMenu, menu => { if (menu) toolsMounted.value = true; });
const toolDialog = ref<InstanceType<typeof mediaToolDialog>>();
const toolsDisabled = computed(() => !!(generating.value || deleting.value || uploading.value || editor.value?.busy || lighting.value?.generating || multiAngle.value?.generating || gridSplit.value?.splitting || panorama.value?.busy));
const gridSplit = ref<InstanceType<typeof imageGridSplit>>();
const editor = ref<InstanceType<typeof imageEditor>>();
const promptEditor = ref<InstanceType<typeof promptInput>>();
const generateInpaint = useImageInpaint((input, signal, recoveryData) => generationState.generate("image", input, signal, recoveryData));
const paintToolbar = ref<HTMLElement>();
const lighting = ref<InstanceType<typeof imageLighting>>();
const lightingTarget = ref<HTMLElement>();
const lightingVisible = ref(false);
const multiAngle = ref<InstanceType<typeof imageMultiAngle>>();
const multiAngleTarget = ref<HTMLElement>();
const multiAngleVisible = ref(false);
const panorama = ref<InstanceType<typeof imagePanorama>>();
let disposed = false;
const deleting = ref(false);
const previewVisible = ref(false);
const inpaintPreviewVisible = ref(false);
let generationController: AbortController | undefined;
let generation: Promise<void> | undefined;
let modelsRequest: Promise<void> | undefined;
let modelsRefreshPending = false;
const selectedModel = useNodeModelSelection(models, computed({ get: () => data.value.model, set: value => { data.value.model = value; } }));
const modelMemory = useModelMemory("image", data, ["size", "ratio"]);
const { adjustment, applySetting } = useModelAdjustment(() => ({ ratio: data.value.ratio, size: data.value.size }));
const { sizeOptions, ratioOptions } = useImageModelForm(data, selectedModel);
const modelGroups = computed(() => groupNodeModels(models.value));
const generationPrompt = computed(() =>
  [
    (editor.value?.mode === "inpaint" ? data.value.inpaintPrompt : data.value.prompt).trim(),
    ...refList.value.flatMap((item, index) => (item.dataType === "STRING" && item.value?.trim() ? [`参考 ${index + 1}：\n${item.value.trim()}`] : [])),
  ]
    .filter(Boolean)
    .join("\n\n")
);
const generationInput = computed<Omit<NodeImageRequest, "directory"> | undefined>(() => {
  const choice = selectedModel.value;
  if (!choice) return;
  const inpaint = data.value.inpaint;
  const references = refList.value.filter(item => !inpaint || item.dataType !== "IMAGE" || item.value?.url !== inpaint.source);
  const input = {
    ...getNodeModelIdentity(choice),
    prompt: generationPrompt.value,
    size: data.value.size,
    ratio: data.value.ratio,
    other: Object.keys(data.value.other).length ? { ...data.value.other } : undefined,
    outputDirectory: `assets/${id}`,
    images: references.flatMap(item => item.dataType === "IMAGE" && item.value ? [{ path: item.value.url, mimeType: item.value.mimeType }] : []),
  };
  if (inpaint) {
    let imageIndex = 3 + (inpaint.images?.length ?? 0);
    const mapping = refList.value.flatMap((item, index) => item.dataType === "IMAGE" && item.value
      ? [`参考 ${index + 1} / {{ref ${index + 1}}} 对应第 ${item.value.url === inpaint.source ? 1 : imageIndex++} 张图`] : []);
    if (mapping.length) input.prompt += `\n当前节点参考编号对应关系：${mapping.join("；")}。`;
  }
  return input;
});
const priceInput = computed(() => {
  const input = generationInput.value;
  const inpaint = data.value.inpaint;
  if (!input || inpaint && !Array.isArray(inpaint.images)) return;
  return inpaint ? buildInpaintRequest(input, inpaint) : input;
});
const mediaQuote = useMediaPrice(ai, "image", () => priceInput.value, selectedModel);
const generationState = useNodeGeneration(outputs, () => generationController?.abort(), {
  ai,
  models,
  quote: mediaQuote,
  modelsLoaded,
  inputs: () => ({
    prompt: data.value.prompt, references: refList.value,
    parameters: { 模型: data.value.model, 比例: data.value.ratio, 分辨率: data.value.size, 自定义配置: JSON.stringify(data.value.other) },
  }),
  async recover([results = []], [task], signal) {
    if (!task?.recoveryData) return results;
    const recovery = task.recoveryData as { input: NodeImageRequest; inpaint: ImageInpaint };
    if (!recovery.input || !recovery.inpaint) throw new Error("局部重绘任务缺少恢复素材");
    return generateInpaint(recovery.input, recovery.inpaint, signal, results.filter(result => result.mediaType === "image"));
  },
});
const { generating, running, resultUpdated, changedParameters, promptChanged, failureReason, reportError, generationText, startedAt, pendingRecovery, cancelling } = generationState;
// 涂抹或标记旧图时让出画布，退出编辑后仍可查看失败原因。
const previewFailure = computed(() => editor.value?.mode ? "" : failureReason.value);
const generationDisabled = computed(() => generationState.disabledReason(
  toolDialog.value?.busy || deleting.value || uploading.value || (!generating.value && editor.value?.busy), selectedModel.value, !!generationPrompt.value
));
watch(generating, value => {
  if (!value && (modelsRefreshPending || !models.value.length)) void refreshProviderModels();
});
const outputFile = computed(() => outputs.value.image?.dataType === "IMAGE" ? outputs.value.image.value : undefined);
const inpaintGuideUrl = files.useFileUrl(
  () => data.value.inpaint?.guide ? { url: data.value.inpaint.guide, mimeType: "image/png" } : undefined,
  error => showNodeError(error, "重绘标注读取失败")
);
const fileUrl = files.useFileUrl(
  outputFile,
  (error) => showNodeError(error, "图片读取失败")
);
const historyRevision = ref(0);
const previewUrl = computed(() => refreshedMediaUrl(fileUrl.value, historyRevision.value));
watch(() => outputFile.value?.url, () => { historyRevision.value = 0; });
function selectHistoryOutput(value: NodeMediaValue) {
  if (outputFile.value?.url === value.url) {
    invalidate();
    historyRevision.value = Date.now();
  }
  outputs.value.image = { dataType: "IMAGE", value: { ...value } };
}
const imagePreviewUrl = computed(() => editor.value?.previewSrc || previewUrl.value);
// 节点记住正在显示的图片（生成结果，或还没有结果时的重绘标注图）的像素尺寸：打开画布时不读原图就按最终大小排版，标题显示分辨率。
const displayFile = computed(() => outputFile.value ?? (data.value.inpaint?.guide ? { url: data.value.inpaint.guide, mimeType: "image/png" } : undefined));
const { resolution, aspect: imageAspect, unknown: sizeUnknown, remember: rememberSize, invalidate } = useMediaSize(displayFile);
watch(imageAspect, async () => {
  await nextTick();
  updateNodeInternals();
});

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
  if (disposed || deleting.value) return;
  // 协作成员发起的任务没有本地 generation，等节点空闲后再刷新。
  modelsRefreshPending = generating.value;
  if (modelsRefreshPending) return;
  try {
    await loadModels();
  } catch (error) {
    if (!disposed) showNodeError(error, "模型读取失败");
  }
}

async function setImageFile(file: File, canCommit?: () => boolean): Promise<string | void> {
  if (canCommit && !canCommit()) return;
  if (toolDialog.value?.busy || generating.value || deleting.value || uploading.value || lighting.value?.generating || multiAngle.value?.generating || panorama.value?.busy || disposed) return;
  const mimeType = getMediaMimeType(file);
  if (!mimeType.startsWith("image/")) return void showNodeError("请选择图片文件", "图片替换失败");
  if (!file.size || file.size > 100 * 1024 * 1024) return void showNodeError("图片不能为空且不能超过 100 MB", "图片替换失败");
  uploading.value = true;
  try {
    const workspace = files.getWorkspaceFiles();
    const url = await files.uploadFile(file);
    if (canCommit && (disposed || !canCommit())) return;
    if (disposed) {
      await workspace.remove(url);
      return;
    }
    // ACT: 保留历史输出文件，避免破坏撤销记录和复制节点的引用。
    outputs.value.image = { dataType: "IMAGE", value: { url, mimeType } };
    return url;
  } catch (error) {
    showNodeError(error, "图片替换失败");
  } finally {
    uploading.value = false;
  }
}

function loadModels() {
  if (modelsRequest) return modelsRequest;
  modelsLoading.value = true;
  modelsRequest = ai.getMediaModels().then((items) => {
    if (disposed || deleting.value) return;
    if (generating.value) {
      modelsRefreshPending = true;
      return;
    }
    models.value = items.filter((item) => item.type === "image");
    modelsLoaded.value = true;
    // ACT: 只给空配置选默认模型（优先上次手动选择的模型和参数），保留暂时不可用的旧选择及其参数。
    if (!data.value.model) modelMemory.apply(models.value, modelGroups.value[0]?.models[0]);
  }).finally(() => {
    modelsLoading.value = false;
    modelsRequest = undefined;
  });
  return modelsRequest;
}

function selectModel(value: string) {
  applySetting(() => { data.value.model = value; });
  modelMemory.remember();
}

function rememberSettings() {
  adjustment.value = "";
  modelMemory.remember();
}

async function confirmInpaint() {
  const inpaintEditor = editor.value;
  if (!inpaintEditor || inpaintEditor.mode !== "inpaint") throw new Error("请先进入局部重绘");
  if (inpaintEditor.busy || generating.value || deleting.value || uploading.value) return;
  if (!generationPrompt.value) throw new Error("请输入重绘提示词");
  if (refList.value.some(item => item.value === undefined)) throw new Error("引用节点暂无内容，请先补充引用内容");
  let prompt = generationPrompt.value.replace(/\{\{ref (\d+)\}\}/g, "重绘参考 $1").replace(/^参考 (\d+)：/gm, "重绘参考 $1：");
  const images = refList.value.flatMap(item => item.dataType === "IMAGE" && item.value ? [{ path: item.value.url, mimeType: item.value.mimeType }] : []);
  const imageReferences = refList.value.flatMap((item, index) => item.dataType === "IMAGE" && item.value ? [index + 1] : []);
  if (imageReferences.length) prompt += `\n重绘参考编号对应关系（前两张为原图和区域引导图）：${imageReferences.map((reference, index) => `重绘参考 ${reference} 对应第 ${index + 3} 张图`).join("；")}。`;
  await inpaintEditor.createInpaint({ prompt, images }, new AbortController().signal);
}

function requestGeneration() {
  return startGeneration().catch(error => reportError(error, "图片生成失败"));
}

async function startGeneration() {
  if (toolDialog.value?.busy) throw new Error("图片处理中，请稍后重试");
  if (cancelling.value) throw new Error("任务正在取消，请稍后重试");
  if (generating.value) throw new Error("图片正在生成，请等待完成");
  if (panorama.value?.visible) throw new Error("请先关闭全景图，再启动图片生成");
  if (uploading.value) throw new Error("图片正在替换，请等待完成");
  if (deleting.value) throw new Error("节点正在删除");
  if (lightingVisible.value) throw new Error("请先退出打光，再启动图片生成");
  if (multiAngleVisible.value) throw new Error("请先退出多角度，再启动图片生成");
  if (editor.value?.busy || editor.value?.mode === "mark") throw new Error("请先完成图片标记");
  if (editor.value?.mode === "inpaint") throw new Error("请先确认局部重绘，再到子节点生成");
  if (pendingRecovery.value) {
    generation = generationState.resume().catch(error => reportError(error, "图片任务复查失败"));
    return { status: "generating" };
  }
  const input = generationInput.value;
  if (!generationPrompt.value) throw new Error("请输入生成提示词");
  const references = refList.value.filter(item => !data.value.inpaint || item.dataType !== "IMAGE" || item.value?.url !== data.value.inpaint.source);
  if (references.some(item => item.value === undefined)) throw new Error("引用节点暂无内容，请先补充引用内容");
  if (!input) throw new Error("请先选择图片模型");
  const controller = new AbortController();
  const inpaintData: ImageInpaint | undefined = data.value.inpaint && JSON.parse(JSON.stringify(data.value.inpaint));
  generationController = controller;
  // ACT: 工具立即返回；任务身份先保存，卸载只停止等待，重新打开后复查。
  generation = generationState.run(async directory => {
    const [result] = inpaintData
      ? await generateInpaint({ ...JSON.parse(JSON.stringify(input)), directory }, inpaintData, controller.signal)
      : await generationState.generate("image", { ...input, directory }, controller.signal);
    controller.signal.throwIfAborted();
    if (!result) throw new Error("供应商未返回图片");
    return result;
  })
    .catch(error => reportError(error, "图片生成失败"))
    .finally(() => {
      generationController = undefined;
    });
  return { status: "generating" };
}

nodeEvent.on("save", (reason) => {
  if (reason === "reload" && (generating.value || uploading.value || deleting.value || editor.value?.busy || lighting.value?.generating || multiAngle.value?.generating || panorama.value?.busy)) throw new Error("图片处理中，请完成后再刷新节点");
});
nodeEvent.on("delete", async () => {
  if (uploading.value || lighting.value?.generating || multiAngle.value?.generating || panorama.value?.busy || (editor.value?.busy && !generating.value)) throw new Error("图片处理中，请稍后删除节点");
  deleting.value = true;
  try {
    await generationState.cancel(false);
    await generation;
    await files.removeNodeFiles();
  } finally {
    deleting.value = false;
  }
});

function openTool(choice: MediaToolSelection) {
  if (toolsDisabled.value || toolDialog.value?.busy || !outputFile.value) return;
  editor.value?.cancel();
  lightingVisible.value = false;
  multiAngleVisible.value = false;
  toolDialog.value?.open(choice);
}

function openPanorama() {
  editor.value?.cancel();
  lightingVisible.value = false;
  multiAngleVisible.value = false;
}

function openLighting() {
  if (generating.value || deleting.value || uploading.value || editor.value?.busy || lighting.value?.generating || multiAngle.value?.generating || panorama.value?.busy || gridSplit.value?.splitting || !previewUrl.value) return;
  editor.value?.cancel();
  multiAngleVisible.value = false;
  lightingVisible.value = true;
}

function openMultiAngle() {
  if (generating.value || deleting.value || uploading.value || editor.value?.busy || lighting.value?.generating || multiAngle.value?.generating || panorama.value?.busy || gridSplit.value?.splitting || !previewUrl.value) return;
  editor.value?.cancel();
  lightingVisible.value = false;
  multiAngleVisible.value = true;
}

function startEditor(mode: "inpaint" | "mark" | ImageEditMode) {
  if (toolsDisabled.value || toolDialog.value?.busy || !outputFile.value) return;
  lightingVisible.value = false;
  multiAngleVisible.value = false;
  editor.value?.start(mode);
}

function getConfig() {
  return {
    config: {
      providerId: selectedModel.value?.providerId ?? "",
      modelId: selectedModel.value?.modelId ?? "",
      size: data.value.size,
      ratio: data.value.ratio,
      other: { ...data.value.other },
    },
    models: models.value,
  };
}

nodeTools.register({
  name: "getConfig",
  description: "读取此图片生成节点的当前模型、分辨率、比例、自定义配置 other 及可选图片模型能力，models 中的 rules 声明自定义字段，不含密钥；未声明分辨率或比例时分别使用 2K、16:9",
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
  description: "修改此图片生成节点的模型、分辨率、比例或自定义配置 other；先用 getConfig 查询可选能力，providerId 与 modelId 必须同时提供；other 按目标模型 rules 的 field 和值要求填写，仅更新传入字段，其余保留，切换模型时使用新模型默认值；不修改提示词、不启动生成",
  parameters: z.strictObject({
    providerId: z.string().min(1).optional(),
    modelId: z.string().min(1).optional(),
    size: z.string().min(1).optional(),
    ratio: z.string().min(1).optional(),
    other: z.record(z.string(), z.json()).optional(),
  }).refine((args) => (args.providerId === undefined) === (args.modelId === undefined), "providerId 与 modelId 必须同时提供"),
  async execute(args, { signal }) {
    signal?.throwIfAborted();
    if (generating.value || deleting.value) throw new Error("节点正在生成或删除，请稍后修改配置");
    await loadModels();
    signal?.throwIfAborted();
    if (generating.value || deleting.value) throw new Error("节点正在生成或删除，请稍后修改配置");
    const choice = args.modelId === undefined ? selectedModel.value
      : findNodeModel(models.value, { providerId: args.providerId ?? "", modelId: args.modelId });
    if (!choice) throw new Error("请选择 getConfig 返回的有效图片模型");
    const sizes = choice.imageSizes?.length ? choice.imageSizes : ["2K"];
    const ratios = choice.imageRatios?.length ? choice.imageRatios : ["16:9"];
    if (args.size !== undefined && !sizes.includes(args.size)) throw new Error(`当前模型不支持分辨率 ${args.size}，可选：${sizes.join("、")}`);
    if (args.ratio !== undefined && !ratios.includes(args.ratio)) throw new Error(`当前模型不支持比例 ${args.ratio}，可选：${ratios.join("、")}`);
    const other = getModelFormValues(choice, choice === selectedModel.value ? data.value.other : {}, args.other);
    data.value.model = getNodeModelKey(choice);
    if (args.size !== undefined) data.value.size = args.size;
    if (args.ratio !== undefined) data.value.ratio = args.ratio;
    data.value.other = other;
    return getConfig();
  },
});

nodeTools.register({
  name: "setPrompt",
  description: "修改此节点的普通图片生成提示词，仅接收 prompt，支持 {{ref 1}} 等参考标记；分辨率 size、比例 ratio 等配置须先用 node:getConfig 查询能力，再单独调用 node:setConfig；不修改局部重绘提示词，不启动生成",
  parameters: z.strictObject({ prompt: z.string() }),
  execute({ prompt: value }) {
    if (deleting.value) throw new Error("节点正在删除，请稍后修改");
    data.value.prompt = value;
    data.value.promptModel = value.split("\n").map((text) => [{ type: "Write", text }]);
    return { prompt: value };
  },
});

nodeTools.register({
  name: "generateImage",
  description: "启动此节点的后台普通图片生成，使用普通生成提示词、模型、分辨率、比例和参考图片；局部重绘模式下须先退出；立即返回已开始，用 getGenerationStatus 查询完成结果，cancelGeneration 停止等待，已提交的任务仍可能继续生成并扣费",
  parameters: z.strictObject({}),
  execute(_args, { signal }) {
    signal?.throwIfAborted();
    return startGeneration();
  },
});
</script>

<style scoped lang="scss">


.panoramaButton {
  &[aria-expanded="true"] .menuChevron { transform: rotate(180deg); }
}

.imageContent {
  .nodeSkeleton.resized & {
    height: 100%;
    min-height: 0;
    grid-template: minmax(0, 1fr) / minmax(0, 1fr);

    .inpaintGuide,
    .imageEmpty {
      height: 100%;
      min-height: 0;
    }

    .inpaintGuide img { height: 100%; object-fit: contain; }
  }

  position: relative;
  display: grid;
  place-items: center;
  min-height: 144px;
  overflow: hidden;
  border-radius: var(--el-border-radius-base);

  .inpaintGuide {
    position: relative;
    width: 100%;
    img { display: block; width: 100%; }
    span { position: absolute; bottom: 8px; left: 8px; padding: 4px 8px; border-radius: 4px; background: #0009; color: #fff; font-size: 12px; }
  }

  .imageEmpty {
    display: grid;
    place-items: center;
    min-height: 144px;
    color: var(--el-text-color-placeholder);
  }

}

.inpaintInfo { margin-bottom: 8px; }
.confirmButton { margin-inline-start: auto; }
</style>
