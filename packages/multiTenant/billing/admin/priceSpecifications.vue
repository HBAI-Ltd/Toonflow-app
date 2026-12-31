<template>
  <div class="specifications">
    <div v-if="type === 'video'" class="videoOptions">
      <el-segmented v-model="price.unit" size="small" :options="unitOptions" :disabled="disabled" :ariaLabel="translate('计费单位')" />
      <el-select v-if="price.plans.length > 1" v-model="activeIndex" filterable :disabled="disabled" :aria-label="translate('选择要编辑的规格')">
        <el-option v-for="(label, index) in options" :key="index" :value="index" :label="label" />
      </el-select>
    </div>
    <div v-for="{ plan, index } in visiblePlans" :key="index" class="specification" :class="{ video: type === 'video' }">
      <videoDimensions v-if="type === 'video'" v-model="plan.conditions" :resolutions="choices" :specs="videoSpecs" :disabled="disabled" />
      <label v-else>
        <span>{{ dimension }}</span>
        <el-autocomplete v-if="choices?.length" :modelValue="String(plan.conditions[0]!.value)" :disabled="disabled"
          :fetchSuggestions="suggest" :maxlength="128" :aria-label="dimension" @update:modelValue="plan.conditions[0]!.value = String($event).trim()" />
        <el-input v-else :modelValue="String(plan.conditions[0]!.value)" :disabled="disabled" :maxlength="128"
          :aria-label="dimension" @update:modelValue="plan.conditions[0]!.value = $event.trim()" />
      </label>
      <label class="priceField">
        <span>{{ amountLabel }}</span>
        <priceInput v-model="plan.amount" :disabled="disabled" />
      </label>
      <el-button v-if="price.plans.length > 1" class="remove" text :icon="IconX" :disabled="disabled" :aria-label="t`移除第 ${index + 1} 项`"
        @click="remove(index)" />
    </div>
    <p v-if="issue" role="alert">{{ translate(issue) }}</p>
    <small v-else-if="overlaps">{{ translate("有多种价格适用时，按排在前面的价格收取。") }}</small>
    <div class="actions">
      <el-button link type="primary" :icon="IconPlus" :disabled="disabled || price.plans.length >= 30" @click="add">
        {{ type === "image" ? translate("添加尺寸") : translate("添加规格") }}
      </el-button>
    </div>
    <div class="otherPrices">
      <el-checkbox :modelValue="price.fallback !== null" :disabled="disabled" @change="toggleFallback(!!$event)">
        {{ type === "image" ? translate("允许其他尺寸") : translate("允许其他规格") }}
      </el-checkbox>
      <label v-if="price.fallback !== null">
        <span>{{ amountLabel }}</span>
        <priceInput v-model="price.fallback" :disabled="disabled" />
      </label>
      <small v-else>{{ translate("只开放已定价的规格。") }}</small>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { ElAutocomplete, ElButton, ElCheckbox, ElInput, ElOption, ElSegmented, ElSelect } from "element-plus";
import { IconPlus, IconX } from "@tabler/icons-vue";
import { t, translate } from "@toonflow/i18n/vue";
import { billingUnit } from "../unit";
import { modelAmountSchema, specificationIssue, type ModelPrice, type ProductType, type VideoSpec } from "../priceConfig";
import { videoSpecLabel } from "./priceRuleLabel";
import priceInput from "./priceInput.vue";
import videoDimensions from "./videoDimensions.vue";
import "element-plus/es/components/autocomplete/style/css";

const props = defineProps<{
  price: Extract<ModelPrice, { mode: "rule" }>; type: ProductType; choices?: string[]; videoSpecs?: VideoSpec[]; disabled?: boolean;
}>();
const dimension = computed(() => translate("图片尺寸"));
const amountLabel = computed(() => props.price.unit === "perSecond" ? translate("每秒收取") : translate("每次收取"));
const unitOptions = computed(() => [{ value: "perRequest", label: translate("按次") }, { value: "perSecond", label: translate("按秒") }]);
const filled = computed(() => props.price.plans.every(plan => plan.conditions[0]!.value !== "" || plan.amount));
const issue = computed(() => filled.value ? specificationIssue(props.price, true) : undefined);
const overlaps = computed(() => filled.value && !issue.value && !!specificationIssue(props.price));
const fallbackDraft = ref("");
const activeIndex = ref(0);
function showPlan(index: number) {
  if (props.price.plans[index]) activeIndex.value = index;
}
defineExpose({ showPlan });
watch(() => props.price.plans, () => { activeIndex.value = 0; });
// 保留原始下标和草稿引用，切换时不重新创建规则。
const visiblePlans = computed(() => props.price.plans.map((plan, index) => ({ plan, index }))
  .filter(({ index }) => props.type !== "video" || index === activeIndex.value));
const options = computed(() => props.price.plans.map(({ conditions, amount }, index) => {
  const spec = videoSpecLabel(conditions) || translate("未选规格");
  const suffix = props.price.unit === "perSecond" ? translate("秒") : translate("次");
  const rate = modelAmountSchema.safeParse(amount.trim()).success
    ? `${amount} ${billingUnit.value}/${suffix}` : amount.trim() ? translate("价格有误") : translate("待填价格");
  return `${index + 1}. ${spec} · ${rate}`;
}));

function suggest(query: string, show: (values: { value: string }[]) => void) {
  const choices = new Set(props.choices?.map(value => value.trim()).filter(Boolean));
  for (const plan of props.price.plans) choices.delete(String(plan.conditions[0]!.value));
  show([...choices].filter(value => value.toLowerCase().includes(query.trim().toLowerCase())).map(value => ({ value })));
}
function add() {
  const field = props.type === "image" ? "size" : "resolution";
  props.price.plans.push({ conditions: [{ field, op: "eq", value: "" }], amount: "" });
  if (props.type === "video") activeIndex.value = props.price.plans.length - 1;
}
function remove(index: number) {
  if (props.disabled || props.price.plans.length <= 1) return;
  props.price.plans.splice(index, 1);
  activeIndex.value = Math.min(index, props.price.plans.length - 1);
}
function toggleFallback(enabled: boolean) {
  if (enabled) props.price.fallback = fallbackDraft.value;
  else {
    fallbackDraft.value = props.price.fallback ?? "";
    props.price.fallback = null;
  }
}
</script>

<style scoped lang="scss">
.specifications {
  display: grid;
  gap: 12px;
  min-width: 0;
  .videoOptions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px 16px;
    .el-select { flex: 1 1 240px; min-width: 0; }
  }
  .specification {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
    align-items: start;
    gap: 10px;
    label {
      display: grid;
      min-width: 0;
      gap: 5px;
      font-size: 13px;
      :deep(.el-autocomplete) { width: 100%; }
    }
    .remove { margin: 24px 0 0; width: 32px; padding: 0; }
    &.video { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) auto; }
  }
  p { margin: 0; color: var(--el-color-danger); font-size: 13px; }
  .actions, .otherPrices {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px 14px;
    .el-button { min-height: 32px; margin: 0; }
  }
  .actions { justify-content: space-between; }
  .otherPrices {
    align-items: start;
    .el-checkbox { margin: 0; }
    small { color: var(--el-text-color-secondary); font-size: 12px; }
    label {
      display: flex;
      align-items: start;
      flex-wrap: wrap;
      gap: 8px;
      font-size: 13px;
      > span:first-child { line-height: 32px; }
      .priceInput { width: min(100%, 150px); }
    }
  }
  @container priceEditor (max-width: 570px) {
    .specification.video {
      grid-template-columns: minmax(0, 1fr) auto;
      .priceField { grid-column: 1; }
      .remove { grid-area: 2 / 2; }
    }
  }
  @container priceEditor (max-width: 420px) {
    .specification {
      grid-template-columns: minmax(0, 1fr) auto;
      label { grid-column: 1; }
      .remove { grid-area: 1 / 2; }
    }
  }
}
</style>
