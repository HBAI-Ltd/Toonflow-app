<template>
  <section class="paymentStep" :aria-busy="busy">
    <header class="flowHeading">
      <h1 tabindex="-1">{{ translate("成员怎么充值？") }}</h1>
    </header>
    <el-alert v-if="settingsError" type="error" :title="settingsError" :closable="false">
      <el-button link type="primary" @click="readSettings">{{ translate("重试") }}</el-button>
    </el-alert>
    <el-skeleton v-else-if="!saved" :rows="3" animated />
    <template v-else-if="saved.revision === revision">
      <setupChoices v-model="form.enabled" :options="methods" :disabled="busy" :aria-label="translate('支付方式')" />
      <div v-if="!form.enabled" class="transferPanel">
        <ol>
          <li><icon-transfer :size="20" aria-hidden="true" />{{ translate("成员联系你，线下转账。") }}</li>
          <li><icon-ticket :size="20" aria-hidden="true" />{{ translate("确认收款后，在「兑换码管理」生成兑换码，发给成员。") }}</li>
          <li><icon-wallet :size="20" aria-hidden="true" />{{ translate("成员在「我的账号 → 钱包」输入兑换码，余额到账。") }}</li>
        </ol>
        <p v-if="saved.settings.enabled">{{ translate("确认后将关闭在线充值，保留已配置的支付方式和面额。") }}</p>
      </div>
      <div v-show="form.enabled" class="onlinePanel">
        <el-alert v-if="paymentsError" type="error" :title="paymentsError" :closable="false">
          <el-button link type="primary" @click="loadPayments">{{ translate("重试") }}</el-button>
        </el-alert>
        <el-skeleton v-else-if="paymentsLoading" :rows="2" animated />
        <template v-else-if="payments">
          <div v-if="payments.drivers.some(driver => driver.builtin && !driver.enabled)" class="merchantHint">
            <icon-info-circle :size="18" aria-hidden="true" />
            <p>{{ merchantHint }}</p>
          </div>
          <div v-if="payments.drivers.length || driverUi" class="drivers" role="group" :aria-label="translate('在线支付')">
            <button v-for="driver in payments.drivers" :key="driver.name" type="button" class="paymentCard"
              :disabled="busy" aria-haspopup="dialog" @click="openPayment(driver.name)">
              <icon-brand-wechat v-if="driver.builtin && driver.name === 'toonflowWechatPay'" class="wechat" :size="32" stroke="1.7" aria-hidden="true" />
              <icon-brand-alipay v-else-if="driver.builtin && driver.name === 'toonflowAlipay'" :size="32" stroke="1.7" aria-hidden="true" />
              <icon-credit-card v-else :size="32" stroke="1.7" aria-hidden="true" />
              <strong>{{ driver.displayName }}</strong>
              <span class="cardAction">
                <span v-if="driver.enabled" class="enabled">{{ translate("已启用") }}</span>
                {{ driver.enabled ? translate("修改") : translate("去配置") }}<icon-chevron-right :size="15" aria-hidden="true" />
              </span>
            </button>
            <button v-if="driverUi" type="button" class="paymentCard addPayment" :disabled="busy" :aria-busy="installVisible"
              aria-haspopup="dialog" @click="installVisible = true">
              <icon-sparkles :size="32" stroke="1.7" aria-hidden="true" />
              <strong>{{ translate("AI 添加支付方式") }}</strong>
              <span class="cardAction">{{ installVisible ? translate("正在打开…") : translate("开始对话") }}<icon-chevron-right :size="15" aria-hidden="true" /></span>
            </button>
          </div>
          <p v-else>{{ translate("请先在「充值与支付」中安装支付驱动。") }}</p>
          <el-form v-if="hasPayment" :disabled="busy" @submit.prevent>
            <rechargeOptions v-model="form.options" guided :rateConfigured="saved.billingUnit.configured" />
          </el-form>
        </template>
        <el-alert v-if="formError" type="error" :title="formError" :closable="false" />
      </div>
    </template>
    <nav class="flowActions" :aria-label="translate('开通引导')">
      <el-button v-if="published" type="primary" :loading="saving" @click="emit('finish')">{{ translate("完成引导") }}</el-button>
      <template v-else>
        <el-button text :disabled="busy" @click="emit('back')">{{ translate("上一步") }}</el-button>
        <el-button type="primary" :disabled="!canConfirm" :loading="saving || settingsSaving" @click="confirm">
          {{ t`一键开通 ${count} 个模型` }}
        </el-button>
      </template>
    </nav>
    <paymentDialog v-model="paymentVisible" :driver="selectedPayment" :request="request" @saved="applyPayments" />
    <paymentInstaller v-model="installVisible" :request="request" startWithAssistant @installed="applyPayments" @sessionExpired="emit('sessionExpired')" />
  </section>
</template>

<script setup lang="ts">
import { computed, inject, onActivated, ref, watch } from "vue";
import { t, translate } from "@toonflow/i18n/vue";
import { IconBrandAlipay, IconBrandWechat, IconChevronRight, IconCreditCard, IconInfoCircle, IconSparkles, IconTicket, IconTransfer, IconWallet } from "@tabler/icons-vue";
import { ElAlert, ElButton, ElForm, ElSkeleton } from "element-plus";
import { driverUiKey, type AdminRequest } from "@toonflow/multi-tenant-scaffold/admin/types";
import type { BillingUnitSnapshot } from "../config";
import paymentDialog from "./paymentDialog.vue";
import paymentInstaller from "./paymentInstaller.vue";
import rechargeOptions from "./rechargeOptions.vue";
import setupChoices from "@toonflow/multi-tenant-scaffold/admin/setupChoices";
import useRechargeSettings from "./useRechargeSettings";
import "element-plus/es/components/form/style/css";

const props = defineProps<{ request: AdminRequest; revision: number; count: number; saving: boolean; disabled: boolean; published: boolean }>();
const emit = defineEmits<{ back: []; publish: [unit: BillingUnitSnapshot]; finish: []; error: [cause: unknown]; sessionExpired: [] }>();
const {
  saved, form, settingsChanged, settingsLoading, settingsSaving, settingsError, formError, loadSettings, saveSettings,
  payments, hasPayment, merchantHint, paymentsLoading, paymentsError, loadPayments, applyPayments, selectedPayment, paymentVisible, openPayment,
} = useRechargeSettings(props.request, () => emit("sessionExpired"));
const driverUi = inject(driverUiKey, undefined);
const installVisible = ref(false);
const methods = computed(() => [
  { id: false, icon: IconTicket, title: translate("线下转账"), hint: translate("你收款，手动发码") },
  { id: true, icon: IconCreditCard, title: translate("在线支付"), hint: translate("成员付款，自动到账") },
]);
const busy = computed(() => props.published || props.saving || settingsSaving.value || paymentVisible.value || installVisible.value);
const onlineReady = computed(() => hasPayment.value && !paymentsLoading.value && !paymentsError.value
  && form.options.length > 0 && form.options.every(option => option.pay.trim() && option.credit.trim()));
const canConfirm = computed(() => !props.disabled && !busy.value && !settingsLoading.value
  && saved.value?.revision === props.revision && (!form.enabled || onlineReady.value));

async function readSettings() {
  await loadSettings();
  if (saved.value && saved.value.revision !== props.revision) {
    emit("error", Object.assign(new Error(translate("计费单位或充值设置已更新，请重新读取后再定价。")), { status: 409 }));
  }
}

watch(() => form.enabled, enabled => {
  formError.value = "";
  if (enabled && !payments.value) void loadPayments();
});
onActivated(() => {
  if (saved.value?.revision !== props.revision) void readSettings();
});

async function confirm() {
  const current = saved.value;
  if (!current || !canConfirm.value) return;
  // 选择线下时只关闭在线充值，保留原有面额和说明，忽略尚未提交的在线草稿。
  const changed = form.enabled ? settingsChanged.value : current.settings.enabled;
  try {
    const result = changed ? await saveSettings(form.enabled ? form : { ...current.settings, enabled: false }) : current;
    if (result) emit("publish", result.billingUnit);
  } catch (cause) { emit("error", cause); }
}
</script>

<style scoped lang="scss">
.paymentStep {
  --secondIcon: var(--el-color-success);
  display: grid; gap: 16px; min-width: 0;
  .flowHeading { margin-bottom: 8px; }
  .flowActions { margin-top: 8px; }
  .transferPanel, .onlinePanel {
    display: grid; gap: 16px; min-width: 0; line-height: 1.6;
    p { color: var(--el-text-color-regular); margin: 0; font-size: 13px; }
  }
  .transferPanel {
    padding: 20px; border-radius: 14px; background: var(--el-fill-color-light);
    @container setupFlow (max-width: 450px) { padding: 14px; }
    ol { margin: 0; padding: 0; display: grid; gap: 14px; }
    li { display: flex; align-items: flex-start; gap: 12px; }
    svg { color: var(--el-text-color-regular); flex-shrink: 0; margin-top: 1px; }
    p { color: var(--el-color-warning); }
  }
  .onlinePanel {
    .merchantHint {
      display: flex; align-items: flex-start; gap: 8px; padding: 0 2px;
      svg { color: var(--el-color-primary); flex-shrink: 0; margin-top: 1px; }
    }
    .drivers {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 14px;
      .paymentCard {
        display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 8px;
        padding: 18px 10px 14px; min-width: 0; color: inherit; font: inherit; cursor: pointer;
        background: var(--el-bg-color-overlay); border: 1px solid var(--el-border-color); border-radius: 14px;
        > svg { color: var(--el-color-primary); flex-shrink: 0; }
        .wechat { color: var(--el-color-success); }
        strong { font-weight: 600; font-size: 15px; overflow-wrap: anywhere; }
        .cardAction {
          display: flex; align-items: center; justify-content: center; flex-wrap: wrap;
          color: var(--el-color-primary); font-size: 13px; line-height: 1.5;
          .enabled { color: var(--el-color-success); margin-inline-end: 8px; }
        }
        &.addPayment { border-style: dashed; background: transparent; }
        &:disabled { cursor: default; }
        &:enabled:hover { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
        &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
      }
      @container setupFlow (max-width: 500px) {
        grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px;
        .paymentCard { padding: 14px 8px; gap: 5px; }
        .addPayment:nth-child(odd) {
          grid-column: 1 / -1; flex-direction: row; flex-wrap: wrap; padding-inline: 14px; gap: 8px;
          > svg { width: 24px; height: 24px; }
          .cardAction { margin-inline-start: auto; }
        }
      }
    }
  }
}
</style>
