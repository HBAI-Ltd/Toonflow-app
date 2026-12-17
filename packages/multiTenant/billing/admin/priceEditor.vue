<template>
  <div class="priceEditor">
    <el-segmented class="modeSwitch" :modelValue="price.mode" :options="modeOptions" :disabled="disabled" :ariaLabel="translate('计价方式')" @update:modelValue="setMode" />
    <p class="modeHint">{{ modeHint }}</p>

    <div v-if="price.mode === 'perMillionTokens'" class="rateGrid">
      <label v-for="field in tokenFields" :key="field.key" class="rateField">
        <span>{{ field.label }}</span>
        <el-input v-model="price[field.key]" :disabled="disabled" inputmode="decimal" :maxlength="18" placeholder="0">
          <template #suffix>{{ billingUnit }}</template>
        </el-input>
      </label>
    </div>

    <div v-else-if="price.mode === 'tieredTokens'" class="tierList">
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
        <el-input v-for="field in tokenFields" :key="field.key" v-model="tier[field.key]" :disabled="disabled" inputmode="decimal" :maxlength="18" placeholder="0" :aria-label="field.label" />
        <el-button text type="danger" :icon="IconTrash" :disabled="disabled || price.tiers.length <= 2 || tier.upTo === null" :aria-label="translate('删除这一档')" @click="price.tiers.splice(index, 1)" />
      </div>
      <el-button class="addRow" text :icon="IconPlus" :disabled="disabled || price.tiers.length >= 10" @click="addTier">{{ translate("添加一档") }}</el-button>
    </div>

    <label v-else-if="price.mode === 'perRequest' || price.mode === 'perSecond'" class="amountField">
      <span>{{ price.mode === "perRequest" ? translate("每次请求") : translate("每秒") }}</span>
      <el-input v-model="price.amount" :disabled="disabled" inputmode="decimal" :maxlength="18" placeholder="0">
        <template #suffix>{{ billingUnit }}</template>
      </el-input>
    </label>

    <div v-else class="ruleEditor">
      <div v-if="type === 'video'" class="ruleUnit">
        <span>{{ translate("计费单位") }}</span>
        <el-segmented v-model="price.unit" :options="unitOptions" :disabled="disabled" size="small" :ariaLabel="translate('计费单位')" />
      </div>
      <section v-for="(plan, planIndex) in price.plans" :key="planIndex" class="planCard">
        <header class="planHeader">
          <strong>{{ t`方案 ${planIndex + 1}` }}</strong>
          <span class="planHint">{{ plan.conditions.length ? translate("以下条件全部满足时") : translate("没有条件，任何参数都匹配") }}</span>
          <div class="planActions">
            <el-button text size="small" :icon="IconArrowUp" :disabled="disabled || planIndex === 0" :aria-label="translate('上移')" @click="movePlan(planIndex, -1)" />
            <el-button text size="small" :icon="IconArrowDown" :disabled="disabled || planIndex === price.plans.length - 1" :aria-label="translate('下移')" @click="movePlan(planIndex, 1)" />
            <el-button text size="small" type="danger" :icon="IconTrash" :disabled="disabled || price.plans.length <= 1" :aria-label="translate('删除方案')" @click="price.plans.splice(planIndex, 1)" />
          </div>
        </header>
        <div v-for="(condition, conditionIndex) in plan.conditions" :key="conditionIndex" class="conditionRow">
          <el-select :modelValue="fieldKind(condition.field)" :disabled="disabled" :aria-label="translate('参数')" @update:modelValue="setField(condition, $event)">
            <el-option v-for="option in fieldOptions" :key="option.value" :value="option.value" :label="option.label" />
          </el-select>
          <el-input v-if="fieldKind(condition.field) === 'other'" :modelValue="condition.field.slice(6)" :disabled="disabled" :placeholder="translate('参数名')" :aria-label="translate('参数名')" @update:modelValue="condition.field = `other.${$event}`" />
          <el-select v-model="condition.op" :disabled="disabled" :aria-label="translate('比较方式')" @change="normalizeValue(condition)">
            <el-option v-for="option in operatorsFor(condition.field)" :key="option.value" :value="option.value" :label="option.label" />
          </el-select>
          <el-select v-if="condition.field === 'generateAudio'" :modelValue="condition.value" :disabled="disabled" :aria-label="translate('值')" @update:modelValue="condition.value = $event">
            <el-option :value="true" :label="translate('是')" />
            <el-option :value="false" :label="translate('否')" />
          </el-select>
          <el-input v-else :modelValue="valueText(condition)" :disabled="disabled" :placeholder="condition.op === 'in' ? translate('多个值用逗号分隔') : translate('值')" :aria-label="translate('值')" @update:modelValue="setValue(condition, $event)" />
          <el-button text type="danger" :icon="IconX" :disabled="disabled" :aria-label="translate('删除条件')" @click="plan.conditions.splice(conditionIndex, 1)" />
        </div>
        <footer class="planFooter">
          <el-button text size="small" :icon="IconPlus" :disabled="disabled || plan.conditions.length >= 10" @click="plan.conditions.push(emptyCondition())">{{ translate("添加条件") }}</el-button>
          <label class="planAmount">
            <span>{{ translate("价格") }}</span>
            <el-input v-model="plan.amount" :disabled="disabled" inputmode="decimal" :maxlength="18" placeholder="0">
              <template #suffix>{{ unitSuffix }}</template>
            </el-input>
          </label>
        </footer>
      </section>
      <el-button class="addRow" text :icon="IconPlus" :disabled="disabled || price.plans.length >= 30" @click="price.plans.push({ conditions: [emptyCondition()], amount: '' })">{{ translate("添加方案") }}</el-button>
      <div class="fallbackRow">
        <el-switch :modelValue="price.fallback !== null" :disabled="disabled" :aria-label="translate('都不匹配时使用兜底价')" @update:modelValue="price.fallback = $event ? '' : null" />
        <span>{{ translate("都不匹配时使用兜底价") }}</span>
        <el-input v-if="price.fallback !== null" v-model="price.fallback" class="fallbackInput" :disabled="disabled" inputmode="decimal" :maxlength="18" placeholder="0">
          <template #suffix>{{ unitSuffix }}</template>
        </el-input>
        <span v-else class="planHint">{{ translate("关闭时，参数不匹配任何方案的请求会被拒绝") }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, watch } from "vue";
import { t, translate } from "@toonflow/i18n/vue";
import { IconArrowDown, IconArrowUp, IconPlus, IconTrash, IconX } from "@tabler/icons-vue";
import { billingUnit } from "../config";
import type { ModelPrice, ProductType, PriceRuleCondition } from "../priceConfig";
import { ElButton, ElInput, ElInputNumber, ElOption, ElSegmented, ElSelect, ElSwitch } from "element-plus";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/input-number/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/segmented/style/css";
import "element-plus/es/components/select/style/css";
import "element-plus/es/components/switch/style/css";

const props = defineProps<{ type: ProductType; disabled?: boolean }>();
const price = defineModel<ModelPrice>({ required: true });
// 计价方式参考 TF-Router；文本按 Token，图片与音频按次，视频还可按秒，媒体都可按参数匹配。
const modeLabels: Record<ModelPrice["mode"], string> = {
  perMillionTokens: "按量计价", tieredTokens: "阶梯计价", perRequest: "按次计价", perSecond: "按秒计价", rule: "规则匹配",
};
const modes = computed<ModelPrice["mode"][]>(() => props.type === "text" ? ["perMillionTokens", "tieredTokens"]
  : props.type === "video" ? ["perRequest", "perSecond", "rule"] : ["perRequest", "rule"]);
const modeOptions = computed(() => modes.value.map(mode => ({ value: mode, label: translate(modeLabels[mode]) })));
const modeHint = computed(() => translate({
  perMillionTokens: "按输入、输出与缓存读写的 Token 数计价，单价是每百万 Token。",
  tieredTokens: "按这次请求的输入 Token 数（含缓存）分档，落在哪一档就用哪一档的单价。",
  perRequest: "每次请求一个价格。",
  perSecond: "按生成的时长计价，单价是每秒。",
  rule: "按请求参数（分辨率、时长等）匹配价格，从上到下取第一个条件全部满足的方案。",
}[price.value.mode]));
const tokenFields = computed(() => [
  { key: "input" as const, label: translate("输入") },
  { key: "output" as const, label: translate("输出") },
  { key: "cacheRead" as const, label: translate("缓存读取") },
  { key: "cacheWrite" as const, label: translate("缓存写入") },
]);
const unitOptions = computed(() => [{ value: "perRequest", label: translate("按次") }, { value: "perSecond", label: translate("按秒") }]);
const unitSuffix = computed(() => price.value.mode === "rule" && price.value.unit === "perSecond" ? `${billingUnit}/${translate("秒")}` : `${billingUnit}/${translate("次")}`);
// 规则可用的请求参数；供应商自定义参数填参数名，对应请求里的 other 字段。
const fieldOptions = computed(() => [
  ...props.type === "video" ? [{ value: "resolution", label: translate("分辨率") }] : [],
  ...props.type === "image" || props.type === "video" ? [{ value: "ratio", label: translate("比例") }] : [],
  ...props.type === "image" ? [{ value: "size", label: translate("尺寸") }] : [],
  ...props.type === "video" ? [{ value: "duration", label: translate("时长（秒）") }, { value: "generateAudio", label: translate("生成音频") }] : [],
  { value: "other", label: translate("自定义参数") },
]);
const opOptions = computed(() => [
  { value: "eq", label: translate("等于") }, { value: "neq", label: translate("不等于") },
  { value: "gt", label: translate("大于") }, { value: "gte", label: translate("大于等于") },
  { value: "lt", label: translate("小于") }, { value: "lte", label: translate("小于等于") },
  { value: "in", label: translate("属于") },
]);

function tokenRates() { return { input: "", output: "", cacheRead: "", cacheWrite: "" }; }
function emptyCondition(): PriceRuleCondition {
  return { field: props.type === "video" ? "duration" : props.type === "image" ? "size" : "other.quality", op: "eq", value: "" };
}
function emptyPrice(mode: ModelPrice["mode"]): ModelPrice {
  if (mode === "perMillionTokens") return { mode, ...tokenRates() };
  if (mode === "tieredTokens") return { mode, tiers: [{ upTo: 32000, ...tokenRates() }, { upTo: null, ...tokenRates() }] };
  if (mode === "rule") return { mode, unit: "perRequest", plans: [{ conditions: [emptyCondition()], amount: "" }], fallback: null };
  return { mode, amount: "" };
}
// 在当前定价弹窗内保留各计价方式的输入，只提交选中的方案。
const drafts = new Map<ModelPrice["mode"], ModelPrice>();
function setMode(mode: string | number | boolean) {
  const next = mode as ModelPrice["mode"];
  if (props.disabled || price.value.mode === next || !modes.value.includes(next)) return;
  drafts.set(price.value.mode, price.value);
  price.value = drafts.get(next) ?? emptyPrice(next);
}
function addTier() {
  if (price.value.mode !== "tieredTokens") return;
  const tiers = price.value.tiers;
  const previous = tiers.at(-2)?.upTo ?? 0;
  tiers.splice(tiers.length - 1, 0, { upTo: previous + 32000, ...tokenRates() });
}
function movePlan(index: number, offset: number) {
  if (price.value.mode !== "rule") return;
  const plans = price.value.plans;
  [plans[index], plans[index + offset]] = [plans[index + offset]!, plans[index]!];
}
function fieldKind(field: string) { return field.startsWith("other.") ? "other" : field; }
function operatorsFor(field: string) {
  if (field === "duration" || fieldKind(field) === "other") return opOptions.value;
  return opOptions.value.filter(item => item.value === "eq" || item.value === "neq" || field !== "generateAudio" && item.value === "in");
}
function setField(condition: PriceRuleCondition, kind: string) {
  condition.field = kind === "other" ? "other.quality" : kind;
  condition.op = "eq";
  condition.value = kind === "generateAudio" ? true : "";
}
// 时长和大小比较用数字，“属于”用逗号分隔的多个值，其余按文字比较。
function numeric(condition: PriceRuleCondition) { return condition.field === "duration" || ["gt", "gte", "lt", "lte"].includes(condition.op); }
function parseScalar(text: string, asNumber: boolean) {
  const value = text.trim();
  return asNumber && value !== "" && Number.isFinite(Number(value)) ? Number(value) : value;
}
function setValue(condition: PriceRuleCondition, text: string) {
  condition.value = condition.op === "in"
    ? text.split(/[,，]/).map(item => parseScalar(item, numeric(condition))).filter(item => item !== "")
    : parseScalar(text, numeric(condition));
}
function valueText(condition: PriceRuleCondition) { return Array.isArray(condition.value) ? condition.value.join(", ") : String(condition.value); }
function normalizeValue(condition: PriceRuleCondition) { if (condition.field !== "generateAudio") setValue(condition, valueText(condition)); }

watch(() => props.type, () => { if (!modes.value.includes(price.value.mode)) price.value = emptyPrice(modes.value[0]!); });
</script>

<style lang="scss" scoped>
.priceEditor {
  display: grid;
  gap: 12px;
  min-width: 0;

  .modeSwitch { justify-self: start; max-width: 100%; }
  .modeHint { margin: -4px 0 0; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.6; }
  .rateGrid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;

    .rateField { display: grid; gap: 6px; span { color: var(--el-text-color-regular); font-size: 12px; } }
  }
  .amountField { display: grid; gap: 6px; max-width: 280px; span { color: var(--el-text-color-regular); font-size: 12px; } }
  .tierList {
    display: grid;
    gap: 8px;

    .tierHead, .tierRow { display: grid; grid-template-columns: 150px repeat(4, minmax(0, 1fr)) 32px; align-items: center; gap: 8px; }
    .tierHead span { color: var(--el-text-color-secondary); font-size: 12px; }
    .tierRange {
      display: flex;
      align-items: center;
      gap: 6px;

      .el-input-number { width: 100%; }
      .restTier { color: var(--el-text-color-regular); font-size: 13px; }
    }
    .el-button { margin: 0; }
  }
  .addRow { justify-self: start; margin: 0; }
  .ruleEditor {
    display: grid;
    gap: 12px;

    .ruleUnit { display: flex; align-items: center; gap: 10px; span { color: var(--el-text-color-regular); font-size: 12px; } }
    .planCard {
      display: grid;
      gap: 8px;
      padding: 12px;
      border: 1px solid var(--el-border-color-lighter);
      border-radius: 8px;
      background: var(--el-fill-color-blank);

      .planHeader {
        display: flex;
        align-items: center;
        gap: 10px;

        strong { font-size: 13px; }
        .planActions { display: flex; margin-inline-start: auto; .el-button { margin: 0; } }
      }
      .conditionRow {
        display: flex;
        align-items: center;
        gap: 8px;

        .el-select { width: 130px; flex-shrink: 0; }
        .el-input { flex: 1; min-width: 0; }
        .el-button { margin: 0; }
      }
      .planFooter {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;

        .el-button { margin: 0; }
        .planAmount { display: flex; align-items: center; gap: 8px; span { color: var(--el-text-color-regular); font-size: 12px; white-space: nowrap; } .el-input { width: 180px; } }
      }
    }
    .fallbackRow {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      font-size: 13px;

      .fallbackInput { width: 180px; }
    }
  }
  .planHint { color: var(--el-text-color-secondary); font-size: 12px; }
  @media (max-width: 720px) {
    .rateGrid { grid-template-columns: minmax(0, 1fr); }
    .tierList .tierHead { display: none; }
    .tierList .tierRow { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  }
}
</style>
