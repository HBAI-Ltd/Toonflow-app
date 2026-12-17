<template>
  <div v-if="showToonflowBalance || otherProviderBalances.length" class="providerBalances" tabindex="0" aria-label="供应商余额">
    <toonflowBalance v-if="showToonflowBalance" :token="toonflowAccountToken" />
    <button v-for="item in otherProviderBalances" :key="item.id" type="button" class="balanceItem" :aria-busy="item.loading" :title="`点击刷新 ${item.label} 余额`" :aria-label="`刷新 ${item.label} 余额`" @click="refreshProviderBalance(item.id)">
      <el-icon v-if="item.loading" class="is-loading" aria-hidden="true"><icon-loader-2 :size="14" /></el-icon>
      <span class="providerLabel">{{ item.label }}</span>
      <span>{{ item.text }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { IconLoader2 } from "@tabler/icons-vue";
import { locale } from "@toonflow/i18n/vue";
import { providerBalances, refreshProviderBalance } from "@/lib/providerBilling";
import { toonflowAccountToken } from "@/stores/settings";
import { publicWeb } from "@/stores/multiTenant";
import toonflowBalance from "@/components/toonflowBalance.vue";

// 有标题栏时放在标题栏，没有标题栏（手机端）时放在画布右上角；两处是同一个组件。
const showToonflowBalance = computed(() => !publicWeb.value && !!toonflowAccountToken.value);
const balanceFormat = computed(() => new Intl.NumberFormat(locale.value, { maximumFractionDigits: 6 }));
// 读取出错或还没读到余额的供应商不显示。
const otherProviderBalances = computed(() => providerBalances.value.flatMap(({ id, label, loading, balance, error }) => id === "toonflow" || !balance || error ? [] : [{
  id, label, loading, text: `${balanceFormat.value.format(Math.min(balance.balance, balance.keyBalance ?? Infinity))} ${balance.unit}`,
}]));
</script>

<style scoped lang="scss">
.providerBalances {
  display: flex;
  flex: none;
  gap: 6px;
  max-width: 520px;
  overflow-x: auto;
  font-variant-numeric: tabular-nums;
  scrollbar-width: none;

  // Toonflow 余额读取出错时子组件不渲染按钮；一个按钮都没有时整块不占位置。
  &:not(:has(.balanceItem)) { display: none; }

  // Toonflow 余额的按钮在子组件 toonflowBalance 里，两种按钮共用这一份外观。
  :deep(.balanceItem) {
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 10px;
    color: var(--el-text-color-primary);
    font-family: inherit;
    font-size: 13px;
    white-space: nowrap;
    background: var(--el-fill-color-light);
    border: 1px solid transparent;
    border-radius: 14px;
    cursor: pointer;

    &:hover { background: var(--el-fill-color); }

    .providerLabel {
      color: var(--el-text-color-secondary);
      font-size: 12px;
    }
  }
}
</style>
