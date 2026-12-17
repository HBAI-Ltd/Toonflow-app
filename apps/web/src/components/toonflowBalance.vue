<template>
  <el-popover v-if="balanceShown" v-model:visible="balanceVisible" trigger="click" placement="bottom-end" :width="360" :popperStyle="{ maxWidth: 'calc(100vw - 32px)' }" :showArrow="false" @show="refreshPreview">
    <template #reference>
      <button type="button" class="balanceItem" :aria-busy="loading" :aria-expanded="balanceVisible" :title="error || '账户余额'" aria-label="账号与余额">
        <icon-bolt :size="16" aria-hidden="true" />
        <span>{{ balanceText }}</span>
      </button>
    </template>
    <div class="accountOverview" :aria-busy="loading">
      <div class="accountBrand"><img :src="logoUrl" alt="" /><strong>Toonflow</strong></div>
      <div class="accountHeader">
        <div class="accountBalance">
          <el-text size="small" type="info">本金余额</el-text>
          <strong>{{ formatMoney(preview?.totalPoints) }}</strong>
        </div>
        <div class="accountActions">
          <el-button text circle :icon="IconRefresh" :loading="loading" aria-label="刷新" title="刷新" @click="refreshBalance" />
          <el-button size="small" :icon="IconCreditCard" @click="openRecharge">充值</el-button>
        </div>
      </div>
      <el-text v-if="error" class="accountError" size="small" type="danger" role="alert">{{ error }}</el-text>
      <div v-if="preview" class="accountDetails">
        <div><el-text size="small" type="info">可用赠送金</el-text><span>{{ formatMoney(preview.bonusBalance) }}</span></div>
        <div><el-text size="small" type="info">累计消费金额</el-text><span>{{ formatMoney(preview.totalConsumption) }}</span></div>
      </div>
    </div>
  </el-popover>
  <component :is="rechargeDialog" v-model="rechargeVisible" :token="token" @balanceChanged="refreshPreview" @closed="refreshBalance" />
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, ref, watch } from "vue";
import { IconBolt, IconCreditCard, IconRefresh } from "@tabler/icons-vue";
import logoUrl from "@toonflow/assets/logo.svg";
import { locale, translate } from "@toonflow/i18n/vue";
import type { PreviewData } from "@toonflow/contracts/channel";
import http from "@/lib/http";
import { providerBalances, refreshProviderBalance } from "@/lib/providerBilling";
import { settings } from "@/stores/settings";

const props = defineProps<{ token: string }>();
const rechargeDialog = defineAsyncComponent(() => import("@/components/settings/panels/account/rechargeDialog.vue"));
const balanceVisible = ref(false);
const rechargeVisible = ref(false);
const preview = ref<PreviewData>();
const loading = ref(false);
const error = ref("");
const numberFormat = computed(() => new Intl.NumberFormat(locale.value, { maximumFractionDigits: 6 }));
const moneyFormat = computed(() => new Intl.NumberFormat(locale.value, { style: "currency", currency: "CNY", minimumFractionDigits: 0, maximumFractionDigits: 6 }));
const sharedBalance = computed(() => {
  const configs = settings.value.mediaProviderConfigs as Record<string, Record<string, unknown>> | undefined;
  const configKey = JSON.stringify([configs?.toonflow ?? {}, props.token]);
  return providerBalances.value.find(item => item.id === "toonflow" && item.configKey === configKey && !item.error);
});
const balanceText = computed(() => {
  const balance = sharedBalance.value?.balance;
  if (!balance) return formatMoney(preview.value?.totalPoints);
  const amount = Math.min(balance.balance, balance.keyBalance ?? Infinity);
  return ["元", "CNY", "人民币", "¥", "￥"].includes(balance.unit.trim()) ? formatMoney(amount) : `${numberFormat.value.format(amount)} ${balance.unit}`;
});
// 读取出错或还没读到余额时不显示按钮；弹层开着时保留，刷新失败的原因显示在弹层里。
const balanceShown = computed(() => balanceVisible.value || (!error.value && (!!sharedBalance.value?.balance || !!preview.value)));
let controller: AbortController | undefined;

function formatMoney(value?: number) {
  return typeof value === "number" && Number.isFinite(value) ? moneyFormat.value.format(value) : "—";
}

async function refreshPreview() {
  if (!props.token || document.hidden) return;
  controller?.abort();
  const request = new AbortController();
  const token = props.token;
  controller = request;
  loading.value = true;
  try {
    const result = await http<PreviewData>({
      method: "GET", url: "/api/channel/account/getPreviewData", signal: request.signal,
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!request.signal.aborted && props.token === token) {
      preview.value = result;
      // 读到了才清除错误：重试期间按钮保持隐藏，不会先闪出旧余额再消失。
      error.value = "";
    }
  } catch (cause) {
    if (!request.signal.aborted) error.value = cause instanceof Error ? cause.message : translate("加载余额失败，请刷新重试");
  } finally {
    if (controller === request) loading.value = false;
  }
}

function refreshBalance() {
  void refreshPreview();
  void refreshProviderBalance("toonflow");
}

function openRecharge() {
  balanceVisible.value = false;
  rechargeVisible.value = true;
}

watch(() => props.token, () => {
  controller?.abort();
  balanceVisible.value = false;
  rechargeVisible.value = false;
  preview.value = undefined;
  error.value = "";
  loading.value = false;
  void refreshPreview();
}, { immediate: true, flush: "sync" });
watch(() => sharedBalance.value?.revision, () => void refreshPreview());
window.addEventListener("focus", refreshPreview);
document.addEventListener("visibilitychange", refreshPreview);
onBeforeUnmount(() => {
  controller?.abort();
  window.removeEventListener("focus", refreshPreview);
  document.removeEventListener("visibilitychange", refreshPreview);
});
</script>

<style lang="scss" scoped>
// 触发按钮 balanceItem 的外观写在 providerBalances.vue，与其他供应商的余额按钮共用一份。
.accountOverview {
  padding: 14px;
  border-radius: var(--el-border-radius-base);
  background: var(--el-fill-color-light);

  .accountBrand {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 12px;
    color: var(--el-text-color-primary);
    font-size: 13px;

    img {
      width: 18px;
      height: 18px;
      object-fit: contain;

      .dark & { filter: invert(1); }
    }
  }

  .accountHeader {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 12px;

    .accountBalance {
      display: grid;
      gap: 4px;
      min-width: 0;
      strong { color: var(--el-text-color-primary); font-size: 24px; line-height: 1.3; overflow-wrap: anywhere; }
    }

    .accountActions {
      display: flex;
      align-items: center;
      gap: 6px;
      .el-button + .el-button { margin-left: 0; }
    }
  }

  .accountError { display: block; margin-top: 12px; overflow-wrap: anywhere; }

  .accountDetails {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
    margin-top: 16px;

    > div { display: grid; gap: 4px; min-width: 0; font-size: 12px; overflow-wrap: anywhere; }
  }
}
</style>
