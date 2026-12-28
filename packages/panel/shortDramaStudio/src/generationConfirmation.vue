<template>
  <el-dialog class="dramaEditorDialog" :modelValue="true" title="确认生成" width="min(94vw, 460px)"
    appendToBody alignCenter :closeOnClickModal="false" @close="review.finish(false)">
    <div class="costReview">
      <div class="summary">
        <strong>{{ review.title }}</strong>
        <span>{{ review.target }}</span>
      </div>
      <div class="model">
        <span>{{ modelKind }}模型</span>
        <div>
          <strong>{{ model.label || model.modelId }}</strong>
          <small>{{ model.providerLabel || model.providerId }}</small>
        </div>
      </div>
      <div class="price" aria-live="polite">
        <div class="amount">
          <span>预计费用</span>
          <strong v-if="checking">正在核对报价…</strong>
          <strong v-else-if="loading">正在询价 {{ prices.length }} / {{ items.length }}</strong>
          <strong v-else-if="failure" class="warning">询价失败</strong>
          <strong v-else :class="{ warning: !total }">{{ total || (items.length ? '无法预估总价' : '按实际用量计费') }}</strong>
        </div>
        <p v-if="failure" role="alert">{{ failure }}</p>
        <template v-else-if="!loading">
          <p v-if="rate">模型费率　{{ rate }}</p>
          <p v-if="!items.length">文本模型无法预估本次总价，确认后可能产生费用。</p>
          <p v-else-if="!total">{{ prices.some(Boolean) ? '报价不足以计算总价，请核对明细。' : '当前模型未提供本次报价。' }}生成仍可能扣费。</p>
          <p v-else>最终费用以实际结算为准。</p>
          <p v-if="prices.length === 1 && !total && prices[0]">模型报价　{{ displayPrice(0) }}</p>
          <p v-if="prices.length === 1 && prices[0]?.tips">{{ prices[0].tips }}</p>
          <details v-if="items.length > 1">
            <summary>查看 {{ items.length }} 项明细</summary>
            <div v-for="(item, index) in items" :key="index" class="priceLine">
              <span>{{ item.name }}</span><strong>{{ displayPrice(index) }}</strong>
              <small v-if="prices[index]?.tips">{{ prices[index]?.tips }}</small>
            </div>
          </details>
        </template>
      </div>
      <p v-if="review.warning" class="warning">{{ review.warning }}</p>
      <el-checkbox v-if="needsConsent" v-model="accepted" :disabled="checking">我已了解费用未知，仍要生成</el-checkbox>
    </div>
    <template #footer>
      <el-button @click="review.finish(false)">取消</el-button>
      <el-button v-if="failure" type="primary" @click="quote">重新询价</el-button>
      <el-button v-else type="primary" :disabled="!ready" :loading="checking" @click="approve">{{ items.length ? '确认生成' : '确认调用' }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, onScopeDispose, ref, shallowReactive } from "vue";
import { ElButton, ElCheckbox, ElDialog } from "element-plus";
import type { PanelAi } from "@toonflow/panel-scaffold/runtime";
import { errorText, type Session } from "./studioSession";

const props = defineProps<{ review: Session["reviews"][number]; ai: PanelAi }>();
const { review, ai } = props;
const { model, items = [] } = review;
const modelKind = "type" in model ? (model.type === "image" ? "图像" : "视频") : "文本";
const rate = "priceLabel" in model && typeof model.priceLabel === "string" ? model.priceLabel : "";
const prices = shallowReactive<Awaited<ReturnType<PanelAi["getMediaPrice"]>>[]>([]);
const total = ref("");
const failure = ref("");
const loading = ref(false);
const checking = ref(false);
const accepted = ref(false);
const needsConsent = computed(() => items.length > 0 && !loading.value && !failure.value && !total.value);
const ready = computed(() => !checking.value && !loading.value && !failure.value && (!needsConsent.value || accepted.value));
const controller = new AbortController();
function displayPrice(index: number) {
  const price = prices[index];
  if (!price) return "暂无报价";
  if (price.totalAmount === undefined || ai.getMediaPriceTotal([price])) return price.price;
  return price.price + "（本项共 " + price.totalAmount + "，按供应商单位）";
}

onScopeDispose(() => {
  controller.abort();
  review.finish(false);
});

async function quote() {
  if (loading.value || !items.length) return;
  loading.value = true;
  failure.value = "";
  total.value = "";
  accepted.value = false;
  prices.length = 0;
  try {
    if (!("supportsPrice" in model && model.supportsPrice)) return;
    // 宿主按供应商节流。逐项使用即将提交的参数，任一询价失败都不放行整批。
    for (const item of items) {
      controller.signal.throwIfAborted();
      prices.push(await ai.getMediaPrice(item.input, controller.signal, true));
    }
    total.value = ai.getMediaPriceTotal(prices) ?? "";
  } catch (error) {
    if (!controller.signal.aborted) failure.value = errorText(error) || "无法取得报价，请重试";
  } finally {
    loading.value = false;
  }
}

async function approve() {
  if (!ready.value || controller.signal.aborted) return;
  if (!items.length) return review.finish(true);
  checking.value = true;
  try {
    const confirmed = await ai.confirmMediaCost(items.map(item => item.input), controller.signal, items.map((_, i) => prices[i] ?? null));
    review.finish(confirmed);
  } catch (error) {
    if (!controller.signal.aborted) failure.value = errorText(error) || "无法核对报价，请重试";
  } finally {
    checking.value = false;
  }
}

void quote();
</script>

<style scoped lang="scss">
.costReview {
  display: grid;
  gap: 16px;
  color: var(--el-text-color-regular);
  line-height: 1.6;
  overflow-wrap: anywhere;
  p { margin: 0; font-size: 13px; white-space: pre-line; }
  strong { font-weight: 600; color: var(--el-text-color-primary); }
  .summary {
    display: grid;
    gap: 2px;
    strong { font-size: 16px; }
  }
  .model, .price .amount {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 16px;
    > span { flex: none; }
    > div, > strong { text-align: end; }
    small { display: block; font-size: 12px; color: var(--el-text-color-secondary); }
  }
  .price {
    display: grid;
    gap: 6px;
    padding: 12px 14px;
    background: var(--el-fill-color-light);
    border-radius: var(--ui-radius);
    .amount strong { font-size: 17px; font-variant-numeric: tabular-nums; }
    summary { color: var(--el-color-primary); cursor: pointer; font-size: 13px; }
    .priceLine {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, auto);
      gap: 2px 12px;
      font-size: 13px;
      border-top: 1px solid var(--el-border-color);
      padding-top: 6px;
      margin-top: 6px;
      small { grid-column: 1 / -1; font-size: 12px; white-space: pre-line; }
    }
  }
  .warning { color: var(--el-color-warning); }
  :deep(.el-checkbox) {
    height: auto; min-height: 28px; white-space: normal;
    .el-checkbox__label { line-height: 1.5; }
  }
}
</style>
