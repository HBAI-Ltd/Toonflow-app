<template>
  <div class="conditionRow" :class="{ custom: field === 'other' }">
    <el-select :modelValue="field" :disabled="disabled" :ariaLabel="translate('参数')" @update:modelValue="setField">
      <el-option v-if="field === 'imageCount'" value="imageCount" :label="translate('旧图片数条件')" disabled />
      <el-option v-if="type === 'video'" value="resolution" :label="translate('分辨率')" />
      <el-option v-if="type === 'image' || type === 'video'" value="ratio" :label="translate('画幅比例')" />
      <el-option v-if="type === 'image'" value="size" :label="translate('图片尺寸')" />
      <el-option v-if="type === 'video'" value="duration" :label="translate('时长（秒）')" />
      <el-option v-if="type === 'video'" value="generateAudio" :label="translate('生成音频')" />
      <el-option value="other" :label="translate('自定义参数')" />
    </el-select>
    <el-input v-if="field === 'other'" :modelValue="condition.field.slice(6)" :disabled="disabled" :maxlength="64"
      :placeholder="translate('参数名')" :ariaLabel="translate('参数名')" @update:modelValue="condition = { ...condition, field: 'other.' + $event }" />
    <el-select :modelValue="condition.op" :disabled="disabled" :ariaLabel="translate('比较方式')" @update:modelValue="setOperator">
      <el-option value="eq" :label="translate('等于')" />
      <el-option value="neq" :label="translate('不等于')" />
      <template v-if="field === 'duration' || field === 'imageCount' || field === 'other'">
        <el-option value="gt" :label="translate('大于')" />
        <el-option value="gte" :label="translate('大于等于')" />
        <el-option value="lt" :label="translate('小于')" />
        <el-option value="lte" :label="translate('小于等于')" />
      </template>
      <el-option v-if="field !== 'generateAudio'" value="in" :label="translate('属于')" />
    </el-select>
    <el-select v-if="field === 'generateAudio'" class="conditionValue" :modelValue="condition.value" :disabled="disabled"
      :ariaLabel="translate('是否生成音频')" @update:modelValue="condition = { ...condition, value: !!$event }">
      <el-option :value="true" :label="translate('是')" />
      <el-option :value="false" :label="translate('否')" />
    </el-select>
    <el-autocomplete v-else-if="choices.length" :key="field" class="conditionValue" :modelValue="text" :disabled="disabled"
      :fetchSuggestions="suggest" :debounce="0" :maxlength="128" :placeholder="translate('选择或输入')" :ariaLabel="translate('条件值')"
      @update:modelValue="setInput(String($event))" />
    <el-input v-else class="conditionValue" :modelValue="text" :disabled="disabled" :ariaLabel="translate('条件值')"
      :placeholder="condition.op === 'in' ? translate('多个值用逗号分隔') : translate('值')" @update:modelValue="setInput" />
    <el-button class="remove" text type="danger" :icon="IconX" :disabled="disabled" :aria-label="translate('删除条件')" @click="emit('remove')" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, toRaw, watch } from "vue";
import { ElAutocomplete, ElButton, ElInput, ElOption, ElSelect } from "element-plus";
import { IconX } from "@tabler/icons-vue";
import { translate } from "@toonflow/i18n/vue";
import type { PriceRuleCondition, ProductType, VideoSpec } from "../priceConfig";
import "element-plus/es/components/autocomplete/style/css";

const props = defineProps<{ type: ProductType; disabled?: boolean; imageSizes?: string[]; videoResolutions?: string[]; videoSpecs?: VideoSpec[] }>();
const condition = defineModel<PriceRuleCondition>({ required: true });
const emit = defineEmits<{ remove: [] }>();
const field = computed(() => condition.value.field.startsWith("other.") ? "other" : condition.value.field);
const choices = computed(() => {
  if (condition.value.op !== "eq" && condition.value.op !== "neq") return [];
  if (field.value === "duration") return [...new Set(props.videoSpecs?.flatMap(spec => spec.duration))].sort((a, b) => a - b).map(String);
  const values = field.value === "size" ? props.imageSizes : field.value === "resolution"
    ? [...props.videoResolutions ?? [], ...props.videoSpecs?.flatMap(spec => spec.resolution) ?? []] : undefined;
  return [...new Set(values?.map(item => item.trim()).filter(Boolean))];
});
function suggest(query: string, show: (values: { value: string }[]) => void) {
  const filter = choices.value.includes(query) ? "" : query.trim().toLowerCase();
  show(choices.value.filter(item => item.toLowerCase().includes(filter)).map(value => ({ value })));
}

// 输入时保留末尾的逗号和小数点。切换方案或删行复用组件时，重新读取对应条件。
const text = ref("");
let editing: PriceRuleCondition | undefined;
let original: PriceRuleCondition["value"];
watch(condition, row => {
  if (toRaw(row) === editing) return;
  editing = undefined;
  original = row.value;
  text.value = Array.isArray(original) ? original.join(", ") : String(original);
}, { immediate: true });

function setField(next: string) {
  if (next === field.value) return;
  condition.value = { field: next === "other" ? "other." : next, op: "eq", value: next === "generateAudio" ? true : "" };
}
function setOperator(op: PriceRuleCondition["op"]) {
  if (op === condition.value.op) return;
  if (field.value === "generateAudio") {
    condition.value = { ...condition.value, op };
    return;
  }
  if (typeof condition.value.value === "number") original = condition.value.value;
  setInput(text.value, op);
}
function setInput(input: string, op = condition.value.op) {
  text.value = input;
  const numeric = field.value === "duration" || field.value === "imageCount" || ["gt", "gte", "lt", "lte"].includes(op);
  function scalar(raw: string, index: number) {
    const value = raw.trim();
    if (!value) return "";
    const previous = Array.isArray(original) ? original[index] ?? original[0] : original;
    if (numeric || typeof previous === "number") return Number.isFinite(Number(value)) ? Number(value) : value;
    if (typeof previous === "boolean" && (value === "true" || value === "false")) return value === "true";
    return value;
  }
  const value = op === "in" ? input.split(/[,，]/).map(scalar).filter(item => item !== "") : scalar(input, 0);
  editing = { field: condition.value.field, op, value };
  condition.value = editing;
}
</script>

<style scoped lang="scss">
.conditionRow {
  display: grid;
  grid-template-columns: minmax(128px, 1fr) minmax(112px, 0.85fr) minmax(0, 2fr) 36px;
  gap: 8px;
  min-width: 0;
  align-items: center;
  > * { min-width: 0; }
  &.custom { grid-template-columns: minmax(128px, 1fr) minmax(0, 1fr) minmax(112px, 0.85fr) minmax(0, 1.4fr) 36px; }
  .conditionValue { width: 100%; }
  .remove { margin: 0; width: 36px; height: 36px; padding: 0; }
  @container planCard (max-width: 560px) {
    &.custom { grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) 36px; }
    &.custom .remove { grid-column: 3; grid-row: 1 / 3; }
  }
  @container planCard (max-width: 430px) {
    &, &.custom { grid-template-columns: repeat(2, minmax(0, 1fr)) 36px; }
    &:not(.custom) .conditionValue { grid-column: 1 / 3; }
    .remove { grid-column: 3; grid-row: 1 / 3; }
  }
  @container planCard (max-width: 284px) {
    &, &.custom { grid-template-columns: minmax(0, 1fr) 36px; }
    > *, &:not(.custom) .conditionValue { grid-column: 1; }
    .remove, &.custom .remove { grid-column: 2; grid-row: 1; }
  }
  @media (pointer: coarse) {
    .remove { height: 42px; }
    :deep(.el-input__wrapper), :deep(.el-select__wrapper) { min-height: 42px; }
  }
}
</style>
