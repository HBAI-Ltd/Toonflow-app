<template>
  <div class="priceRules">
    <div class="ruleTop">
      <p>{{ translate("同一方案的条件要全部满足。多个方案符合时，使用排在最前面的一个。") }}</p>
      <el-segmented v-if="type === 'video'" v-model="price.unit" :disabled="disabled" :options="units" :ariaLabel="translate('所有方案的计费单位')" />
    </div>
    <section class="planCard" :aria-label="t`方案 ${index + 1}`">
      <header>
        <el-select v-if="price.plans.length > 1" v-model="index" filterable :disabled="disabled" :aria-label="translate('选择价格方案')">
          <el-option v-for="(label, i) in labels" :key="i" :value="i" :label="label" />
        </el-select>
        <strong v-else>{{ translate("方案 1") }}</strong>
        <div v-if="price.plans.length > 1" class="actions">
          <el-button text :icon="IconArrowUp" :disabled="disabled || index === 0" :aria-label="translate('上移方案')" :title="translate('上移方案')" @click="move(-1)" />
          <el-button text :icon="IconArrowDown" :disabled="disabled || index === price.plans.length - 1" :aria-label="translate('下移方案')" :title="translate('下移方案')" @click="move(1)" />
          <el-button text :icon="IconTrash" type="danger" :disabled="disabled" :aria-label="translate('删除方案')" :title="translate('删除方案')" @click="remove" />
        </div>
      </header>
      <div :key="index" class="conditions">
        <priceCondition v-for="(_, i) in plan.conditions" :key="i" v-model="plan.conditions[i]!" :type="type" :disabled="disabled"
          :imageSizes="imageSizes" :videoResolutions="videoResolutions" :videoSpecs="videoSpecs" @remove="plan.conditions.splice(i, 1)" />
        <p v-if="!plan.conditions.length" role="status">{{ translate("没有条件，这个方案会匹配所有请求。") }}</p>
        <el-button link :icon="IconPlus" :disabled="disabled || plan.conditions.length >= 10" @click="addCondition">{{ translate("添加条件") }}</el-button>
      </div>
      <label class="amount">
        <span>{{ translate("满足条件时收取") }}</span>
        <priceInput v-model="plan.amount" :disabled="disabled" :suffix="suffix" :ariaLabel="t`方案 ${index + 1} 的价格`" />
      </label>
    </section>
    <div class="ruleFooter">
      <el-button link type="primary" :icon="IconPlus" :disabled="disabled || price.plans.length >= 30" @click="addPlan">{{ translate("添加方案") }}</el-button>
      <div class="otherwise">
        <span>{{ translate("都不匹配时") }}</span>
        <el-select :modelValue="price.fallback !== null" :disabled="disabled" :aria-label="translate('未匹配方案时的处理方式')" @change="toggleFallback">
          <el-option :value="false" :label="translate('不允许使用')" />
          <el-option :value="true" :label="translate('按默认价')" />
        </el-select>
        <priceInput v-if="price.fallback !== null" v-model="price.fallback" :disabled="disabled" :suffix="suffix" :ariaLabel="translate('默认价')" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { ElButton, ElOption, ElSegmented, ElSelect } from "element-plus";
import { IconArrowDown, IconArrowUp, IconPlus, IconTrash } from "@tabler/icons-vue";
import { t, translate } from "@toonflow/i18n/vue";
import { billingUnit } from "../unit";
import { modelAmountSchema, type ModelPrice, type PriceRuleCondition, type ProductType, type VideoSpec } from "../priceConfig";
import { ruleLabel } from "./priceRuleLabel";
import priceCondition from "./priceCondition.vue";
import priceInput from "./priceInput.vue";

const props = defineProps<{
  price: Extract<ModelPrice, { mode: "rule" }>; type: ProductType; disabled?: boolean;
  imageSizes?: string[]; videoResolutions?: string[]; videoSpecs?: VideoSpec[];
}>();
const index = defineModel<number>("planIndex", { required: true });
const plan = computed(() => props.price.plans[index.value]!);
const units = computed(() => [{ value: "perRequest", label: translate("按次") }, { value: "perSecond", label: translate("按秒") }]);
const suffix = computed(() => billingUnit.value + "/" + translate(props.price.unit === "perSecond" ? "秒" : "次"));
const labels = computed(() => props.price.plans.map(({ amount, conditions }, i) => {
  const cost = modelAmountSchema.safeParse(amount.trim()).success ? amount + " " + suffix.value : translate("待填价格");
  return t`方案 ${i + 1}/${props.price.plans.length}` + " · " + ruleLabel(conditions, props.type === "video") + " · " + cost;
}));
let fallbackDraft = "";

function showPlan(i: number) {
  if (props.price.plans[i]) index.value = i;
}
defineExpose({ showPlan });

function nextCondition(conditions: PriceRuleCondition[]): PriceRuleCondition {
  const fields = props.type === "video" ? ["resolution", "duration", "ratio", "generateAudio"] : props.type === "image" ? ["size", "ratio"] : [];
  const field = fields.find(name => !conditions.some(c => c.field === name)) ?? "other.quality";
  return { field, op: "eq", value: field === "generateAudio" ? true : "" };
}
function addCondition() {
  if (props.disabled || plan.value.conditions.length >= 10) return;
  plan.value.conditions.push(nextCondition(plan.value.conditions));
}
function addPlan() {
  if (props.disabled || props.price.plans.length >= 30) return;
  props.price.plans.push({ conditions: [nextCondition([])], amount: "" });
  index.value = props.price.plans.length - 1;
}
function move(offset: number) {
  const target = index.value + offset;
  const plans = props.price.plans;
  if (props.disabled || !plans[target]) return;
  [plans[index.value], plans[target]] = [plans[target]!, plans[index.value]!];
  index.value = target;
}
function remove() {
  if (props.disabled || props.price.plans.length <= 1) return;
  const position = index.value;
  index.value = Math.min(position, props.price.plans.length - 2);
  props.price.plans.splice(position, 1);
}
function toggleFallback(useDefault: boolean) {
  if (!useDefault) fallbackDraft = props.price.fallback ?? "";
  props.price.fallback = useDefault ? fallbackDraft : null;
}
</script>

<style scoped lang="scss">
.priceRules {
  display: grid;
  gap: 14px;
  min-width: 0;
  .ruleTop, .ruleFooter, .otherwise, .planCard header, .amount {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
    min-width: 0;
  }
  p { font-size: 13px; line-height: 1.6; color: var(--el-text-color-regular); margin: 0; }
  .ruleTop, .ruleFooter {
    justify-content: space-between;
    p { flex: 1 1 290px; }
  }
  .planCard {
    display: grid;
    min-width: 0;
    container: planCard / inline-size;
    gap: 16px;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 12px;
    background: var(--el-fill-color-blank);
    padding: 16px;
    header {
      .el-select { flex: 1 1 160px; min-width: 0; }
      .actions {
        display: flex;
        margin-inline-start: auto;
        .el-button { margin: 0; width: 36px; padding: 0; }
      }
    }
    .conditions {
      display: grid;
      gap: 8px;
      min-width: 0;
      .el-button { justify-self: start; min-height: 30px; }
      p { color: var(--el-color-warning); }
    }
    .amount {
      align-items: start;
      justify-content: space-between;
      padding-block-start: 14px;
      border-block-start: 1px solid var(--el-border-color-lighter);
      > span:first-child { line-height: 32px; }
      .priceInput { width: min(100%, 216px); }
    }
  }
  .ruleFooter {
    align-items: start;
    .el-button { min-height: 34px; }
    .otherwise {
      align-items: start;
      font-size: 13px;
      color: var(--el-text-color-regular);
      .el-select { width: 130px; }
      > span:first-child { line-height: 32px; }
      .priceInput { width: min(100%, 160px); }
    }
  }
  @container priceEditor (max-width: 450px) {
    .planCard { padding: 12px; gap: 12px; .amount .priceInput { width: 100%; } }
    .ruleFooter .otherwise { width: 100%; .el-select { flex: 1 1 128px; } .priceInput { width: 100%; } }
  }
  @media (pointer: coarse) { .el-button { min-height: 42px; } }
}
</style>
