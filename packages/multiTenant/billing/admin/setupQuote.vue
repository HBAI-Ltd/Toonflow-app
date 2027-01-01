<template>
  <div class="quotePreview">
    <div class="summary" aria-live="polite">
      <span>{{ translate("成员价格") }} · {{ priceLabel(price, now, billingUnit) }}</span>
      <span v-if="equivalent">{{ equivalent }}</span>
      <setupGain v-if="gain" :value="gain" />
      <el-button v-if="quote && active.mode !== 'rule'" link type="primary" :aria-expanded="expanded" @click="expanded = !expanded">
        {{ expanded ? translate("收起试算") : translate("按用量试算") }}
      </el-button>
    </div>
    <div v-if="expanded && quote && active.mode !== 'rule'" class="quantity">
      <template v-if="quote.mode === 'perMillionTokens'">
        <label>{{ translate("输入 Token") }}<el-input-number v-model="input" :min="0" :max="1000000000" :precision="0" :controls="false" /></label>
        <label>{{ translate("输出 Token") }}<el-input-number v-model="output" :min="0" :max="1000000000" :precision="0" :controls="false" /></label>
      </template>
      <template v-else>
        <label v-if="byRequest">{{ translate("调用次数") }}<el-input-number v-model="requests" :min="1" :max="1000000" :precision="0" :controls="false" /></label>
        <label v-if="bySecond">{{ translate("总秒数") }}<el-input-number v-model="seconds" :min="0" :max="1000000" :precision="3" :controls="false" /></label>
      </template>
      <p v-if="estimate" aria-live="polite">{{ t`成员付 ${estimate.points} ${billingUnit}` }} {{ yuanEquivalent(estimate.points) }} · {{ translate("预计成本") }} {{ money(estimate.cost) }} · <setupGain :value="[estimate.gain]" /></p>
      <small>{{ translate("按供应商报价估算，不含账号折扣和其他费用。") }}<template v-if="quote.mode === 'perMillionTokens'">{{ translate("试算不含缓存。") }}</template></small>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { ElButton, ElInputNumber } from "element-plus";
import { t, translate } from "@toonflow/i18n/vue";
import { billingUnit, unitsPerYuan } from "../unit";
import { activeModelPrice, type PricePlan } from "../priceConfig";
import { calculateModelPrice } from "../pricing";
import setupGain from "./setupGain.vue";
import { freeRate, gainText, money, priceLabel, quoteFor, unitGain, yuanEquivalent, yuanPrice, type Entry } from "./setupRates";

const props = defineProps<{ item: Entry; price: PricePlan; now: number }>();
const expanded = ref(false);
const input = ref<number>();
const output = ref<number>();
const requests = ref<number>();
const seconds = ref<number>();
const active = computed(() => activeModelPrice(props.price, props.now));
const equivalent = computed(() => yuanPrice(active.value));
const quote = computed(() => quoteFor(props.item));
const gain = computed(() => unitGain(props.item, active.value, unitsPerYuan.value, props.now));
const free = computed(() => freeRate(active.value));
const byRequest = computed(() => quote.value?.mode === "perRequest" || !free.value && active.value.mode === "perRequest");
const bySecond = computed(() => quote.value?.mode === "perSecond" || !free.value && active.value.mode === "perSecond");
const estimate = computed(() => {
  const current = active.value;
  const upstream = quote.value;
  if (!upstream || current.mode === "rule") return;
  if ((byRequest.value && !requests.value) || (bySecond.value && !seconds.value)) return;
  const usage = { input: input.value, output: output.value, cacheRead: 0, cacheWrite: 0, requests: requests.value, seconds: seconds.value };
  let cost: number;
  if (upstream.mode === "perMillionTokens") {
    if (usage.input == null || usage.output == null || !(usage.input || usage.output)) return;
    cost = (Number(upstream.input) * usage.input + Number(upstream.output) * usage.output) / 1000000;
  } else {
    cost = Number(upstream.amount) * (upstream.mode === "perRequest" ? usage.requests! : usage.seconds!);
  }
  const bill = free.value ? { amount: "0" } : calculateModelPrice(current, usage, "settle");
  if (!bill) return;
  return { points: bill.amount, cost, gain: gainText(Number(bill.amount) / Number(unitsPerYuan.value), cost) };
});
</script>

<style scoped lang="scss">
.quotePreview {
  display: grid; gap: 10px; line-height: 1.6; overflow-wrap: anywhere;
  .summary, .quantity { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; }
  .summary {
    span { color: var(--el-text-color-regular); }
    .el-button { margin-inline-start: auto; min-height: 32px; }
    @media (pointer: coarse) { .el-button { min-height: 44px; } }
  }
  .quantity {
    label { display: grid; gap: 4px; font-size: 13px; .el-input-number { width: min(158px, 100%); } }
    p { width: 100%; margin: 0; }
    small { width: 100%; font-size: 12px; color: var(--el-text-color-regular); }
  }
}
</style>
