<template>
  <div class="priceEditor">
    <div class="modeBar">
      <span v-if="advanced" class="ruleHeading"><icon-adjustments-horizontal :size="18" aria-hidden="true" />{{ translate("多条件定价") }}</span>
      <template v-else-if="modes.length > 1">
        <el-segmented class="modeSwitch" :modelValue="editorMode" :options="modeOptions" :disabled="disabled" :ariaLabel="translate('计价方式')" @update:modelValue="setMode" />
        <el-select class="compactSwitch" :modelValue="editorMode" :disabled="disabled" :aria-label="translate('计价方式')" @change="setMode">
          <el-option v-for="option in modeOptions" :key="option.value" :value="option.value" :label="option.label" />
        </el-select>
      </template>
      <span v-else class="ruleHeading">{{ translate("按次定价") }}</span>
      <el-button v-if="type !== 'text'" class="advancedToggle" text :disabled="disabled" :icon="advanced ? IconArrowLeft : IconAdjustmentsHorizontal"
        :aria-pressed="advanced" @click="advanced ? setMode(lastBasic) : openAdvanced()">
        {{ advanced ? translate("返回基础定价") : translate("高级配置") }}
      </el-button>
    </div>
    <p v-if="!advanced && hasRuleDraft" class="modeHint" role="status">{{ translate("已保留高级配置草稿，保存时只使用当前计价方式。") }}</p>
    <template v-if="price.mode === 'perMillionTokens'">
      <div class="rateGrid">
        <label v-for="field in tokenFields.slice(0, 2)" :key="field.key" class="rateField">
          <span>{{ field.label }} · {{ translate("每百万 Token") }}</span>
          <priceInput :modelValue="price[field.key]" :disabled="disabled" @update:modelValue="setTokenPrice(field.key, $event)" />
        </label>
      </div>
      <el-checkbox :modelValue="sameCachePrice" :disabled="disabled" @change="linkCache(!!$event)">{{ translate("缓存读写按输入价收费") }}</el-checkbox>
      <div v-if="!sameCachePrice" class="rateGrid">
        <label v-for="field in tokenFields.slice(2)" :key="field.key" class="rateField">
          <span>{{ field.label }} · {{ translate("每百万 Token") }}</span>
          <priceInput v-model="price[field.key]" :disabled="disabled" />
        </label>
      </div>
    </template>

    <div v-else-if="price.mode === 'tieredTokens'" class="tierList">
      <p class="modeHint">{{ t`按输入量选档，含缓存读写。每档填写每百万 Token 的价格（${billingUnit}）。` }}</p>
      <div class="tierHead">
        <span>{{ translate("输入 Token") }}</span>
        <span v-for="field in tokenFields" :key="field.key">{{ field.label }}</span>
        <span />
      </div>
      <div v-for="(tier, index) in price.tiers" :key="index" class="tierRow">
        <div class="tierRange">
          <template v-if="tier.upTo !== null">
            <span>≤</span>
            <el-input-number v-model="tier.upTo" :min="1" :max="100000000" :precision="0" :disabled="disabled" controlsPosition="right" :aria-label="translate('输入 Token 上限')" />
          </template>
          <span v-else class="restTier">{{ translate("其余") }}</span>
        </div>
        <label v-for="field in tokenFields" :key="field.key" class="tierField">
          <span>{{ field.label }}</span>
          <priceInput v-model="tier[field.key]" :disabled="disabled" suffix="" :ariaLabel="field.label" />
        </label>
        <el-button text type="danger" :icon="IconTrash" :disabled="disabled || price.tiers.length <= 2 || tier.upTo === null" :aria-label="translate('删除这一档')" @click="price.tiers.splice(index, 1)" />
      </div>
      <el-button class="addRow" text :icon="IconPlus" :disabled="disabled || price.tiers.length >= 10" @click="addTier">{{ translate("添加一档") }}</el-button>
    </div>

    <template v-else-if="price.mode === 'perSecond' && price.reservation !== undefined">
      <div class="rateGrid">
        <label class="rateField">
          <span>{{ translate("每秒收取") }}</span>
          <priceInput v-model="price.amount" :disabled="disabled" />
        </label>
        <label class="rateField">
          <span>{{ translate("每次最多收取") }}</span>
          <priceInput v-model="price.reservation" :disabled="disabled" />
        </label>
      </div>
      <p class="modeHint">{{ translate("先预占单次上限，生成后按成品时长结算，剩余金额自动退回。") }}</p>
    </template>
    <label v-else-if="price.mode === 'perRequest' || price.mode === 'perSecond'" class="amountField">
      <span>{{ price.mode === "perRequest" ? translate("每次收取") : translate("每秒收取") }}</span>
      <priceInput v-model="price.amount" :disabled="disabled" inline />
    </label>

    <div v-else-if="editorMode === 'resolution'" class="resolutionRates">
      <label v-for="plan in price.plans" :key="String(plan.conditions[0]!.value)">
        <span>{{ plan.conditions[0]!.value }}</span>
        <priceInput v-model="plan.amount" :disabled="disabled" :suffix="billingUnit + '/' + translate('秒')"
          :ariaLabel="t`${plan.conditions[0]!.value} 每秒价格`" />
      </label>
    </div>
    <priceSpecifications v-else-if="!advanced" ref="specifications" :price="price" :type="type" :disabled="disabled"
      :choices="type === 'image' ? imageSizes : videoResolutions" :videoSpecs="videoSpecs" />
    <priceRules v-else ref="rules" v-model:planIndex="planIndex" :price="price" :type="type" :disabled="disabled"
      :imageSizes="imageSizes" :videoResolutions="videoResolutions" :videoSpecs="videoSpecs" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, toRaw, watch } from "vue";
import { t, translate } from "@toonflow/i18n/vue";
import { IconAdjustmentsHorizontal, IconArrowLeft, IconPlus, IconTrash } from "@tabler/icons-vue";
import { billingUnit } from "../unit";
import { videoConditions, type ModelPrice, type ProductType, type PriceRuleCondition, type VideoSpec } from "../priceConfig";
import { ElButton, ElCheckbox, ElInputNumber, ElOption, ElSegmented, ElSelect } from "element-plus";
import priceInput from "./priceInput.vue";
import priceRules from "./priceRules.vue";
import priceSpecifications from "./priceSpecifications.vue";
import { resolutionPrice } from "./setupRates";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/checkbox/style/css";
import "element-plus/es/components/input-number/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/segmented/style/css";
import "element-plus/es/components/select/style/css";


const props = defineProps<{ type: ProductType; disabled?: boolean; imageSizes?: string[]; videoResolutions?: string[]; videoSpecs?: VideoSpec[] }>();
const price = defineModel<ModelPrice>({ required: true });
const simpleRules = computed(() => {
  if (price.value.mode !== "rule" || (props.type !== "image" && props.type !== "video")) return false;
  return price.value.plans.every(({ conditions }) => {
    if (props.type === "video") return videoConditions(conditions);
    const entry = conditions[0];
    return conditions.length === 1 && entry?.field === "size" && entry.op === "eq" && typeof entry.value === "string";
  });
});
const rules = ref<InstanceType<typeof priceRules>>();
const specifications = ref<InstanceType<typeof priceSpecifications>>();
type EditorMode = ModelPrice["mode"] | "resolution" | "advanced";
const resolutionTemplate = computed(() => props.type === "video" ? resolutionPrice(props.videoSpecs) : undefined);
function matchesResolutions(price: ModelPrice) {
  const template = resolutionTemplate.value;
  if (!template || price.mode !== "rule" || price.unit !== "perSecond" || price.fallback !== null || price.plans.length !== template.plans.length) return false;
  return template.plans.every(row => price.plans.some(({ conditions }) => conditions.length === 1 && conditions[0]?.field === "resolution"
    && conditions[0].op === "eq" && conditions[0].value === row.conditions[0]!.value));
}
function currentMode(): EditorMode {
  if (price.value.mode !== "rule") return price.value.mode;
  if (matchesResolutions(price.value)) return "resolution";
  return simpleRules.value ? "rule" : "advanced";
}
const modes = computed<EditorMode[]>(() => {
  if (props.type === "text") return ["perMillionTokens", "tieredTokens"];
  if (props.type === "image") return ["perRequest", "rule"];
  if (props.type === "audio") return ["perRequest", "perSecond"];
  return resolutionTemplate.value ? ["resolution", "perSecond", "perRequest", "rule"] : ["perSecond", "perRequest", "rule"];
});
const editorMode = ref<EditorMode>(currentMode());
const advanced = computed(() => editorMode.value === "advanced");
const lastBasic = ref<EditorMode>(advanced.value ? modes.value[0]! : editorMode.value);
const hasRuleDraft = ref(false);
const planIndex = ref(0);
let initialRules: string | undefined;
const modeOptions = computed(() => {
  const labels = {
    perMillionTokens: "统一单价", tieredTokens: "按用量分档", perRequest: "按次",
    resolution: "按分辨率", perSecond: resolutionTemplate.value ? "统一按秒" : "按秒",
    rule: props.type === "video" ? "特殊规格" : "按尺寸", advanced: "高级配置",
  };
  return modes.value.map(mode => ({ value: mode, label: translate(labels[mode]) }));
});
const tokenFields = computed(() => [
  { key: "input" as const, label: translate("输入") },
  { key: "output" as const, label: translate("输出") },
  { key: "cacheRead" as const, label: translate("缓存读取") },
  { key: "cacheWrite" as const, label: translate("缓存写入") },
]);

function tokenRates() { return { input: "", output: "", cacheRead: "", cacheWrite: "" }; }
const sameCachePrice = ref(price.value.mode !== "perMillionTokens" ||
  (price.value.cacheRead === price.value.input && price.value.cacheWrite === price.value.input));
let cacheDraft: Pick<ReturnType<typeof tokenRates>, "cacheRead" | "cacheWrite"> | undefined;
function setTokenPrice(key: keyof ReturnType<typeof tokenRates>, value: string) {
  if (price.value.mode !== "perMillionTokens") return;
  price.value[key] = value;
  if (sameCachePrice.value && key === "input") price.value.cacheRead = price.value.cacheWrite = value;
}
function linkCache(link: boolean) {
  if (price.value.mode !== "perMillionTokens") return;
  sameCachePrice.value = link;
  if (link) {
    const { cacheRead, cacheWrite, input } = price.value;
    cacheDraft = { cacheRead, cacheWrite };
    price.value.cacheRead = price.value.cacheWrite = input;
  } else if (cacheDraft) Object.assign(price.value, cacheDraft);
}
function emptyCondition(): PriceRuleCondition {
  return { field: props.type === "video" ? "resolution" : props.type === "image" ? "size" : "other.quality", op: "eq", value: "" };
}
function emptyPrice(mode: EditorMode): ModelPrice {
  if (mode === "resolution") return resolutionPrice(props.videoSpecs, price.value.mode === "perSecond" ? price.value.amount : "")!;
  if (mode === "perSecond" && props.type === "audio") return { mode, amount: "", reservation: "" };
  if (mode === "perMillionTokens") return { mode, ...tokenRates() };
  if (mode === "tieredTokens") return { mode, tiers: [{ upTo: 32000, ...tokenRates() }, { upTo: null, ...tokenRates() }] };
  if (mode === "advanced" && price.value.mode === "rule") {
    // 编辑时沿用条件和顺序，但两种方式的草稿不能互相写入。
    return structuredClone(toRaw(price.value));
  }
  if (mode === "rule" || mode === "advanced") {
    const current = price.value;
    const bySecond = props.type === "video" && (current.mode === "perSecond" || current.mode === "rule" && current.unit === "perSecond");
    const fallback = mode === "advanced" && (current.mode === "perSecond" && bySecond || current.mode === "perRequest") && current.amount.trim()
      ? current.amount : null;
    const unit = bySecond ? "perSecond" : "perRequest";
    return { mode: "rule", unit, plans: [{ conditions: [emptyCondition()], amount: "" }], fallback };
  }
  return { mode, amount: "" };
}

const drafts = new Map<EditorMode, ModelPrice>();
function setMode(mode: string | number | boolean) {
  const next = mode as EditorMode;
  if (props.disabled || editorMode.value === next || (next !== "advanced" && !modes.value.includes(next))) return;
  // 只查看高级配置再返回时，下次从最新的基础价打开。改过的规则则保留独立草稿。
  if (advanced.value && initialRules !== undefined && JSON.stringify(price.value) === initialRules) {
    drafts.delete("advanced");
    planIndex.value = 0;
    hasRuleDraft.value = false;
  } else {
    drafts.set(editorMode.value, toRaw(price.value));
    if (advanced.value) hasRuleDraft.value = true;
  }
  if (next === "advanced") lastBasic.value = editorMode.value;
  const nextPrice = drafts.get(next) ?? emptyPrice(next);
  if (next === "advanced" && !drafts.has(next)) initialRules = JSON.stringify(nextPrice);
  editorMode.value = next;
  price.value = nextPrice;
}
function openAdvanced() {
  if (props.type !== "text") setMode("advanced");
}
function showPlan(index: number) {
  rules.value?.showPlan(index);
  specifications.value?.showPlan(index);
}
defineExpose({ openAdvanced, showPlan });

function addTier() {
  if (price.value.mode !== "tieredTokens") return;
  const tiers = price.value.tiers;
  const previous = tiers.at(-2)?.upTo ?? 0;
  tiers.splice(tiers.length - 1, 0, { upTo: previous + 32000, ...tokenRates() });
}
watch(() => props.type, () => {
  drafts.clear();
  planIndex.value = 0;
  initialRules = undefined;
  hasRuleDraft.value = false;
  if (price.value.mode !== "rule" && !modes.value.includes(price.value.mode)) price.value = emptyPrice(modes.value[0]!);
  editorMode.value = currentMode();
  lastBasic.value = advanced.value ? modes.value[0]! : editorMode.value;
});
</script>

<style lang="scss" scoped>
.priceEditor {
  display: grid;
  gap: 12px;
  min-width: 0;
  container: priceEditor / inline-size;

  .modeBar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
    .modeSwitch { max-width: 100%; min-height: 36px; }
    .compactSwitch { display: none; }
    .ruleHeading { display: flex; align-items: center; gap: 7px; font-weight: 600; }
    .advancedToggle { margin: 0; min-height: 36px; padding-inline: 10px; color: var(--el-color-primary); }
  }
  .resolutionRates {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 176px), 1fr));
    align-items: start;
    gap: 16px;
    label {
      display: grid;
      gap: 8px;
      :deep(.el-input) { min-height: 40px; }
      min-width: 0;
      > span:first-child { font-size: 14px; font-weight: 550; }
    }
  }
  .modeHint { margin: -4px 0 0; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.6; }
  .rateGrid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
    gap: 12px;

    .rateField { display: grid; min-width: 0; gap: 6px; > span:first-child { color: var(--el-text-color-regular); font-size: 12px; } }
  }
  .amountField { display: grid; min-width: 0; gap: 6px; > span:first-child { color: var(--el-text-color-regular); font-size: 12px; } }
  .tierList {
    display: grid;
    gap: 8px;

    .tierHead, .tierRow { display: grid; grid-template-columns: 150px repeat(4, minmax(0, 1fr)) 32px; align-items: start; gap: 8px; }
    .tierHead span { color: var(--el-text-color-secondary); font-size: 12px; }
    .tierField { min-width: 0; > span:first-child { display: none; } }
    .tierRange {
      display: flex;
      align-items: center;
      gap: 6px;

      .el-input-number { width: 100%; }
      .restTier { color: var(--el-text-color-regular); font-size: 13px; line-height: 32px; }
    }
    .el-button { margin: 0; }
  }
  .addRow { justify-self: start; margin: 0; }
  @container priceEditor (max-width: 510px) {
    .modeBar {
      .modeSwitch { display: none; }
      .compactSwitch { display: block; flex: 1 1 120px; min-width: 0; max-width: 240px; }
      .advancedToggle { padding-inline: 4px; }
    }
  }
  @container priceEditor (max-width: 600px) {
    .tierList {
      .tierHead { display: none; }
      .tierRow {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        border-block-end: 1px solid var(--el-border-color-lighter);
        padding-block: 8px;
        > button { grid-area: 1 / 2; justify-self: end; }
      }
      .tierField > span:first-child { display: block; margin-bottom: 5px; font-size: 12px; }
    }
  }
  @container priceEditor (max-width: 420px) {
    .rateGrid { grid-template-columns: minmax(0, 1fr); }
  }
}
</style>
