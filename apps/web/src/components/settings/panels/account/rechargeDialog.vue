<template>
  <el-dialog v-model="visible" class="toonflowRechargeDialog" title="充值" width="min(760px, calc(100vw - 32px))" alignCenter appendToBody destroyOnClose @closed="handleClosed">
    <div class="weimetaEntry">
      <div class="weimetaText">
        <strong>唯元智创（WEIMETA AI）</strong>
        <span>聚合 DeepSeek / GLM / Seedream / Seedance 等模型的充值通道，充值后获取 API 额度</span>
      </div>
      <el-button size="small" type="primary" plain @click="openWeimeta">前往充值</el-button>
    </div>
    <el-alert v-if="!token" title="请先在账号与余额中登录名导漫剧创客AI 账号" type="info" :closable="false" showIcon />
    <template v-else>
      <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" showIcon />
      <component :is="walletPanel" :visible="visible" :token="token" :balance="balance" @balanceChanged="refreshBalance" />
    </template>
    <template #footer><el-button type="primary" @click="visible = false">返回</el-button></template>
  </el-dialog>
</template>

<script setup lang="ts">
import { defineAsyncComponent, onBeforeUnmount, ref, watch } from "vue";
import { translate } from "@toonflow/i18n/vue";
import type { PreviewData } from "@toonflow/server/channel";
import http from "@/lib/http";
import { refreshProviderBalance } from "@/lib/providerBilling";
import anonymousData from "@/lib/anonymousData";

const props = defineProps<{ token: string }>();
const visible = defineModel<boolean>({ default: false });
const emit = defineEmits<{ balanceChanged: []; closed: [] }>();
const walletPanel = defineAsyncComponent(() => import("./wallet.vue"));
// 唯元智创（WEIMETA AI）充值通道，与官方账号充值并列展示。
const weimetaUrl = "https://weimeta.cn/console/invite/accept?aff=INV202611191734123p9JeY";

function openWeimeta() {
  window.open(weimetaUrl, "_blank", "noopener,noreferrer");
}
function handleClosed() {
  anonymousData.track("recharge.return");
  emit("closed");
}
const balance = ref<number>();
const errorMessage = ref("");
let controller: AbortController | undefined;

async function refreshPreview() {
  controller?.abort();
  errorMessage.value = "";
  const token = props.token;
  if (!visible.value || !token) return;
  const request = new AbortController();
  controller = request;
  try {
    const result = await http<PreviewData>({
      method: "GET", url: "/api/channel/account/getPreviewData", signal: request.signal,
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!request.signal.aborted && visible.value && props.token === token) balance.value = result.totalPoints;
  } catch (error) {
    if (!request.signal.aborted && visible.value && props.token === token) {
      errorMessage.value = error instanceof Error ? error.message : translate("加载余额失败，请刷新重试");
    }
  }
}

async function refreshBalance() {
  const token = props.token;
  if (!visible.value || !token) return;
  await refreshPreview();
  if (!visible.value || props.token !== token) return;
  await refreshProviderBalance("toonflow");
  if (visible.value && props.token === token) emit("balanceChanged");
}

watch([visible, () => props.token], ([isVisible, token], previous) => {
  controller?.abort();
  balance.value = undefined;
  errorMessage.value = "";
  if (previous?.[1] !== undefined && token !== previous[1]) {
    visible.value = false;
    return;
  }
  if (isVisible) anonymousData.track("recharge.open");
  if (isVisible && token) void refreshPreview();
}, { immediate: true, flush: "sync" });

onBeforeUnmount(() => controller?.abort());
</script>

<style lang="scss">
.toonflowRechargeDialog {
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - 32px);
  overflow: hidden;

  .weimetaEntry {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 12px;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 8px;
    background: var(--el-fill-color-light);

    .weimetaText {
      display: flex;
      flex-direction: column;
      gap: 2px;

      strong { font-size: 13px; color: var(--el-text-color-primary); }
      span { font-size: 12px; color: var(--el-text-color-secondary); }
    }
  }

  .el-dialog__header { flex-shrink: 0; }

  .el-dialog__body {
    display: grid;
    flex: 1;
    gap: 16px;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-gutter: stable;
  }
}
</style>
