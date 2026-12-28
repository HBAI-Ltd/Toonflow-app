<template>
  <div class="panelModelPicker" :class="{ hasParameters: media, isText: kind === 'text', isDisabled: disabled }"
    role="group" :aria-label="label">
    <modelSelect :modelType="kind" :empty="!models.length" :missing="missing"
      :modelValue="selected ? getNodeModelKey(selected) : ''" :aria-label="kind === 'text' ? label + '（文本模型）' : modelName"
      :title="selected?.label" :disabled="disabled" :loading="loading && !models.length"
      filterable :placeholder="failed ? '读取失败' : kind === 'text' ? '选择文本模型' : '选择模型'"
      :noDataText="emptyText" @visibleChange="refresh" @change="(key: string) => choose(findNodeModel(models, key))">
      <template #prefix><span class="purpose">{{ label }}</span></template>
      <template #label="{ label: name }">
        <modelLabel :label="name" :modelId="selected?.modelId" :icon="selected?.icon" />
      </template>
      <el-option-group v-for="provider in groups" :key="provider.id" :label="provider.label">
        <el-option v-for="item in provider.models" :key="getNodeModelKey(item)"
          :value="getNodeModelKey(item)" :label="item.label || item.modelId">
          <modelLabel :label="item.label || item.modelId" :modelId="item.modelId" :providerId="item.providerId"
            :icon="item.icon" :tags="item.tags" />
        </el-option>
      </el-option-group>
    </modelSelect>
    <mediaSizePicker v-if="media" below :label="label" :sizes="media.sizes" :ratios="media.ratios"
      :size="media.invalidSize ? '' : media.size ?? ''" :ratio="media.invalidRatio ? '' : media.ratio ?? ''"
      :invalid="media.invalidSize || media.invalidRatio" :disabled="disabled"
      @update:size="choose(selected, $event)" @update:ratio="choose(selected, media.size, $event)" />
    <el-popover v-else-if="kind === 'text'" v-model:visible="reasoningVisible" trigger="click" placement="bottom-start"
      width="min(272px, calc(100vw - 24px))" :disabled="reasoningDisabled" :showArrow="false"
      :popperStyle="{ padding: '14px' }" @afterEnter="focusReasoning">
      <template #reference>
        <el-button ref="reasoningTrigger" class="settingsButton" text size="small" :disabled="reasoningDisabled"
          :aria-expanded="reasoningVisible" :aria-label="label + '，' + reasoningHint"
          :title="reasoningHint" @keydown.esc="closeReasoning">
          <span v-if="invalidLevel" class="invalid">重选强度</span>
          <span v-else>思考<span class="strength">强度</span><template v-if="reasoningLevels.length"> · {{ reasoningLabels[level] }}</template></span>
        </el-button>
      </template>
      <div ref="reasoningPanel" @keydown.esc="closeReasoning">
        <div class="reasoningTitle">思考强度</div>
        <reasoningOptions :modelValue="level" :levels="reasoningLevels" :disabled="reasoningDisabled" @update:modelValue="chooseLevel" />
      </div>
    </el-popover>
  </div>
</template>

<script setup lang="ts">
import { computed, onScopeDispose, ref, shallowRef, watch } from "vue";
import { ElButton, ElOptionGroup, ElOption, ElPopover, type ButtonInstance } from "element-plus";
import type { ThinkingLevel } from "@toonflow/contracts/modelReasoning";
import modelSelect from "@toonflow/node-shared/modelSelect";
import modelLabel from "@toonflow/node-shared/modelLabel";
import mediaSizePicker from "@toonflow/node-shared/mediaSizePicker";
import { groupNodeModels } from "@toonflow/node-shared/groupNodeModels";
import {
  emptyModelHint, findNodeModel, getNodeModelIdentity, getNodeModelKey, subscribeNodeModels,
  type NodeAiModel, type NodeMediaModel,
} from "@toonflow/nodes-scaffold/nodeAi";
import { usePanel, type PanelModelChoice, type PanelModelPickerProps } from "@toonflow/panel-scaffold/runtime";
import reasoningOptions, { reasoningLabels } from "@/components/reasoningOptions.vue";
import { publicWeb } from "@/stores/multiTenant";

const props = defineProps<Omit<PanelModelPickerProps, "onChange">>();
const emit = defineEmits<{ change: [choice: PanelModelChoice] }>();
const { ai } = usePanel();
const models = shallowRef<(NodeAiModel | NodeMediaModel)[]>([]);
const loading = ref(false);
const failed = ref(false);
const groups = computed(() => groupNodeModels(models.value));
const selected = computed(() => props.modelValue && findNodeModel(models.value, props.modelValue));
const missing = computed(() => !!props.modelValue && !selected.value && !loading.value && !failed.value);
const modelName = computed(() => ({ image: "图像模型", video: "视频模型", text: "文本模型" })[props.kind]);
const emptyText = computed(() => {
  if (failed.value) return "读取模型失败，请重新打开列表重试";
  return publicWeb.value ? emptyModelHint(props.kind) : "请先在设置中添加" + modelName.value;
});

const reasoningVisible = ref(false);
const reasoningTrigger = ref<ButtonInstance>();
const reasoningPanel = ref<HTMLElement>();
const level = computed(() => props.modelValue?.thinkingLevel ?? "");
const reasoningLevels = computed(() => {
  const model = selected.value;
  return model && !("type" in model) ? model.reasoningLevels ?? [] : [];
});
const invalidLevel = computed(() => !!selected.value && !!level.value && !reasoningLevels.value.includes(level.value));
const reasoningDisabled = computed(() => props.disabled || (!reasoningLevels.value.length && !invalidLevel.value));
const reasoningHint = computed(() => {
  if (!selected.value) return "请先选择文本模型，再设置思考强度";
  if (invalidLevel.value) return "已选思考强度不可用，请重新选择";
  if (!reasoningLevels.value.length) return "当前文本模型不支持设置思考强度";
  return "思考强度 · " + reasoningLabels[level.value];
});
watch(reasoningDisabled, disabled => { if (disabled) reasoningVisible.value = false; });

function focusReasoning() {
  const panel = reasoningPanel.value;
  if (!panel || !reasoningVisible.value) return;
  const radio = panel.querySelector<HTMLInputElement>("input:checked") ?? panel.querySelector("input");
  radio?.focus({ preventScroll: true });
}

function closeReasoning(event: KeyboardEvent) {
  if (!reasoningVisible.value) return;
  event.stopPropagation();
  reasoningVisible.value = false;
  reasoningTrigger.value?.ref?.focus();
}

function chooseLevel(thinkingLevel: ThinkingLevel | "") {
  if (!selected.value || reasoningDisabled.value) return;
  const identity = getNodeModelIdentity(selected.value);
  emit("change", thinkingLevel ? { ...identity, thinkingLevel } : identity);
}

let request: AbortController | undefined;
async function load() {
  request?.abort();
  request = new AbortController();
  const { signal } = request;
  loading.value = true;
  try {
    const list = props.kind === "text" ? await ai.getModels(signal)
      : (await ai.getMediaModels(signal)).filter(item => item.type === props.kind);
    if (signal.aborted) return;
    models.value = list;
    failed.value = false;
  } catch {
    if (signal.aborted) return;
    failed.value = true;
    models.value = [];
  } finally {
    if (!signal.aborted) loading.value = false;
  }
}

function refresh(visible: boolean) {
  if (visible && !loading.value) void load();
}

watch(() => props.kind, load, { immediate: true });
const unsubscribe = subscribeNodeModels(type => {
  if (type === (props.kind === "text" ? "language" : "media")) void load();
});
onScopeDispose(() => {
  request?.abort();
  unsubscribe();
});

function resolutionRank(value: string, image: boolean) {
  if (!props.resetSizeOnModelChange) return Number.parseFloat(value) || Infinity;
  const match = /^(\d+(?:\.\d+)?)\s*(?:([pk])|[x×*]\s*(\d+))?$/i.exec(value.trim());
  if (!match) return Infinity;
  const length = Number(match[1]);
  if (!length) return Infinity;
  if (match[3]) return length * Number(match[3]) || Infinity;
  // ACT: 混用分辨率单位时按像素数估算，图片 K 按方图，视频 K 和 p 按 16:9。未知名称排在已知规格后面。
  if (match[2]?.toLowerCase() === "k") return length ** 2 * (image ? 1024 ** 2 : 960 * 540);
  return length ** 2 * (image && !match[2] ? 1 : 16 / 9);
}

function parameters(model: NodeMediaModel, size: string | undefined, ratio = props.modelValue?.ratio) {
  const image = model.type === "image";
  const resolutions = image ? model.imageSizes?.length ? model.imageSizes : ["2K"]
    : model.durationResolutionMap?.flatMap(row => row.resolution);
  const sizes = [...new Set(resolutions)].sort((a, b) => resolutionRank(a, image) - resolutionRank(b, image));
  const invalidSize = size ? !sizes.includes(size) : sizes.length > 0;
  if (invalidSize) size = sizes[0];
  const ratios = image ? model.imageRatios?.length ? model.imageRatios : ["16:9"]
    : ai.getVideoRatios(model.durationResolutionMap, undefined, size);
  const preferred = image ? "16:9" : "9:16";
  const invalidRatio = !ratio || !ratios.includes(ratio);
  if (invalidRatio) ratio = ratios.includes(preferred) ? preferred : ratios[0];
  return { sizes, ratios, size, ratio, invalidSize, invalidRatio };
}

const media = computed(() => {
  const model = selected.value;
  if (model && "type" in model) return parameters(model, props.modelValue?.size);
});

function choose(model: NodeAiModel | NodeMediaModel | undefined, nextSize = props.modelValue?.size, nextRatio?: string) {
  if (!model) return;
  if (!("type" in model)) return emit("change", getNodeModelIdentity(model));
  if (props.resetSizeOnModelChange && (!selected.value || getNodeModelKey(model) !== getNodeModelKey(selected.value))) {
    nextSize = undefined;
  }
  const { size, ratio } = parameters(model, nextSize, nextRatio);
  emit("change", { ...getNodeModelIdentity(model), size, ratio });
}
</script>

<style scoped lang="scss">
.panelModelPicker {
  container-type: inline-size;
  display: flex;
  align-items: center;
  flex: 1 1 0;
  min-width: 0;
  height: 34px;
  border-radius: var(--ui-radius);
  background: var(--el-fill-color-lighter);
  box-shadow: inset 0 0 0 1px var(--el-border-color-light);
  color: var(--el-text-color-primary);
  &.isText { flex-basis: 112px; min-width: min(236px, 100%); }
  &.hasParameters { flex-basis: 106px; }
  @container (min-width: 820px) {
    &.isText { flex-basis: 158px; }
  }
  &:not(.isDisabled):hover { box-shadow: inset 0 0 0 1px var(--el-border-color-hover); }
  &:not(.isDisabled):focus-within { box-shadow: inset 0 0 0 1px var(--el-color-primary); }
  &.isDisabled { color: var(--el-disabled-text-color); }
  .purpose {
    width: var(--purposeWidth, auto);
    text-align: start;
    font-size: 13px;
    font-weight: 500;
    white-space: nowrap;
    color: var(--el-text-color-regular);
  }
  &.isDisabled .purpose { color: inherit; }
  :deep(.el-select) {
    flex: 1;
    min-width: 0;
    .el-select__wrapper {
      min-height: 34px;
      padding: 0 10px;
      gap: 8px;
      box-shadow: none;
      background: transparent;
      font-size: 13px;
      color: inherit;
    }
    .el-select__prefix { color: inherit; }
    .el-select__placeholder.is-transparent { color: var(--el-text-color-secondary); }
    .el-select__caret { color: var(--el-text-color-secondary); }
  }
  &.hasParameters :deep(.el-select), &.isText :deep(.el-select) {
    .el-select__wrapper { padding-inline-end: 7px; gap: 6px; }
  }
  :deep(.settingsButton) {
    flex: none;
    height: 30px;
    padding-inline: 9px;
    margin-inline-end: 2px;
    border: none;
    border-radius: max(0px, calc(var(--ui-radius) - 2px));
    color: var(--el-text-color-regular);
    font-variant-numeric: tabular-nums;
    &::before {
      content: "";
      height: 16px;
      border-inline-start: 1px solid var(--el-border-color-light);
      margin-inline: -9px 8px;
    }
    &:not(:disabled):hover, &[aria-expanded="true"] { color: var(--el-color-primary-dark-2); background: var(--el-color-primary-light-9); }
    &:disabled { color: var(--el-text-color-secondary); }
    .invalid { color: var(--el-color-warning); }
  }
  @container (max-width: 350px) {
    .strength { display: none; }
    &.isText :deep(.el-select .modelIcon) { display: none; }
  }
  @container (max-width: 300px) {
    :deep(.settingsButton .ratioShape) { display: none; }
    :deep(.el-select .el-select__wrapper) { gap: 6px; padding-inline: 8px; }
    :deep(.el-select .modelIcon) { display: none; }
  }
  @container (max-width: 195px) {
    :deep(.el-select .el-select__wrapper) { gap: 4px; padding-inline: 6px 4px; }
    :deep(.settingsButton) {
      padding-inline: 6px;
      &::before { margin-inline: -6px 5px; }
    }
  }
  @container (max-width: 550px) { --purposeWidth: 5.4em; }
}

.reasoningTitle {
  margin-bottom: 8px;
  color: var(--el-text-color-secondary);
  font-size: 12px;
  font-weight: 500;
}
</style>
