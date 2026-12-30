<template>
  <el-dialog v-model="visible" :title="translate('账户余额')" width="min(760px, calc(100vw - 32px))" alignCenter appendToBody destroyOnClose :closeOnClickModal="!balanceSaving" :closeOnPressEscape="!balanceSaving" :showClose="!balanceSaving" @closed="!visible && clearBalance()">
    <div class="balanceContent">
      <header class="balanceHeading">
        <strong>{{ user?.userName }}</strong>
        <el-button size="small" text :icon="IconRefresh" :loading="balanceLoading" :disabled="balanceLoading || balanceSaving" @click="loadBalance">{{ translate("刷新") }}</el-button>
      </header>
      <el-alert v-if="balanceError" :title="balanceError" type="error" :closable="false" showIcon />
      <div v-loading="balanceLoading" class="walletOverview" :aria-busy="balanceLoading">
        <dl v-if="balanceSnapshot" class="walletList">
          <div class="walletRow">
            <dt>{{ billingUnit }}</dt>
            <dd><span>{{ translate("余额") }}</span><strong>{{ balanceSnapshot.wallet.balance }}</strong></dd>
            <dd><span>{{ translate("已预占") }}</span><strong>{{ balanceSnapshot.wallet.reserved }}</strong></dd>
            <dd><span>{{ translate("可用余额") }}</span><strong>{{ balanceSnapshot.wallet.available }}</strong></dd>
          </div>
        </dl>
      </div>
      <section v-if="adding" class="creditSection" aria-labelledby="adminCreditTitle">
        <h3 id="adminCreditTitle">{{ translate("增加余额") }}</h3>
        <el-form id="adminUserCreditForm" class="creditForm" labelPosition="top" :disabled="balanceLoading || balanceSaving || !!pendingCredit" @submit.prevent="saveCredit">
          <el-form-item class="amountField" :label="`${translate('金额')} · ${billingUnit}`" for="adminCreditAmount" :error="creditAmountError" required>
            <el-input id="adminCreditAmount" ref="creditAmountInput" v-model="creditAmount" inputmode="decimal" autocomplete="off" :maxlength="20" />
          </el-form-item>
          <el-form-item class="noteField" :label="translate('备注')" for="adminCreditNote">
            <el-input id="adminCreditNote" v-model="creditNote" :maxlength="256" autocomplete="off" />
          </el-form-item>
        </el-form>
        <p v-if="pendingCredit && !creditSaving">{{ translate("上次增加余额的结果尚未确认。请在这里重试，避免重复入账。") }}</p>
        <el-alert v-if="creditError" :title="creditError" type="error" :closable="false" showIcon />
      </section>
      <section v-if="balanceSnapshot" class="transactionsSection" aria-labelledby="adminTransactionsTitle">
        <h3 id="adminTransactionsTitle">{{ translate("最近 20 笔账目") }}</h3>
        <el-table :data="balanceSnapshot.transactions" rowKey="id" :emptyText="translate('暂无账目')">
          <el-table-column :label="translate('时间')" minWidth="160"><template #default="{ row }">{{ formatTime(row.createdAt) }}</template></el-table-column>
          <el-table-column :label="translate('类型')" width="100"><template #default="{ row }">{{ row.kind === 'credit' ? translate("增加余额") : translate("模型扣费") }}</template></el-table-column>
          <el-table-column :label="translate('金额')" minWidth="150"><template #default="{ row }"><span class="moneyText">{{ `${row.kind === 'credit' ? '+' : row.status === 'settled' && !/^0(?:\.0+)?$/.test(row.amount) ? '-' : ''}${row.amount} ${billingUnit}` }}</span></template></el-table-column>
          <el-table-column :label="translate('状态')" width="100"><template #default="{ row }">{{ transactionStatus(row.status) }}</template></el-table-column>
          <el-table-column :label="translate('说明')" minWidth="180"><template #default="{ row }">{{ describe(row as BillingTransaction) }}</template></el-table-column>
          <el-table-column :label="translate('操作')" width="120" align="right">
            <template #default="{ row }">
              <el-button v-if="row.kind === 'model' && row.status === 'reserved'" class="releaseButton" link type="warning" :loading="releaseTargetId === row.id" :disabled="busy" @click="releaseReservation(row as BillingTransaction)">{{ translate("释放预占") }}</el-button>
            </template>
          </el-table-column>
        </el-table>
        <el-alert v-if="releaseError" :title="releaseError" type="error" :closable="false" showIcon />
      </section>
    </div>
    <template #footer>
      <el-button :disabled="balanceSaving" @click="visible = false">{{ translate("关闭") }}</el-button>
      <el-button v-if="!adding" type="primary" :disabled="busy || !balanceSnapshot" @click="startCredit">{{ translate("增加余额") }}</el-button>
      <el-button v-else type="primary" nativeType="submit" form="adminUserCreditForm" :loading="creditSaving" :disabled="balanceLoading || balanceSaving || !balanceSnapshot">{{ pendingCredit ? translate("重试增加余额") : translate("确认增加") }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { locale, t, translate } from "@toonflow/i18n/vue";
import { computed, h, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { IconRefresh } from "@tabler/icons-vue";
import { ElAlert, ElButton, ElDialog, ElForm, ElFormItem, ElInput, ElMessage, ElMessageBox, ElTable, ElTableColumn, vLoading, type InputInstance } from "element-plus";
import { billingCreditSchema, type BillingCredit, type BillingSnapshot, type BillingTransaction } from "../config";
import type { AdminRequest, AdminUser } from "@toonflow/multi-tenant-scaffold/admin/types";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/dialog/style/css";
import "element-plus/es/components/form/style/css";
import "element-plus/es/components/form-item/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/loading/style/css";
import "element-plus/es/components/message/style/css";
import "element-plus/es/components/message-box/style/css";
import "element-plus/es/components/table/style/css";
import "element-plus/es/components/table-column/style/css";

// “账户余额”页上某个成员的余额：查看钱包与最近账目，增加余额，释放仍在预占的请求。余额变了之后发 saved，列表随之重新读取。
const props = defineProps<{ request: AdminRequest; user?: AdminUser }>();
const emit = defineEmits<{ saved: []; sessionExpired: [] }>();
const visible = defineModel<boolean>({ default: false });
const balanceSnapshot = shallowRef<BillingSnapshot | null>(null);
const billingUnit = computed(() => balanceSnapshot.value?.unit);
const balanceLoading = ref(false);
const balanceError = ref("");
const adding = ref(false);
const creditSaving = ref(false);
const creditAmount = ref("");
const creditNote = ref("");
const creditRequestId = ref("");
const creditAmountError = ref("");
const creditError = ref("");
const pendingCredit = shallowRef<BillingCredit | null>(null);
const creditAmountInput = ref<InputInstance>();
const releaseTargetId = ref<string | null>(null);
const releaseError = ref("");
const balanceSaving = computed(() => creditSaving.value || releaseTargetId.value !== null);
const busy = computed(() => balanceSaving.value || balanceLoading.value);
const timeFormat = computed(() => new Intl.DateTimeFormat(locale.value, {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
}));
let balanceRequest: AbortController | undefined;
let creditRequest: AbortController | undefined;
let releaseRequest: AbortController | undefined;
let closeCreditPrompt: (() => void) | undefined;
let closeReleasePrompt: (() => void) | undefined;
const releaseReasons = new Map<string, string>();
let disposed = false;

watch([creditAmount, creditNote], () => {
  if (!pendingCredit.value) { creditAmountError.value = ""; creditError.value = ""; }
});
// 每次打开都从空白开始，并读取这个账号的余额。
watch(visible, value => {
  if (!value || !props.user) return;
  clearBalance();
  creditRequestId.value = crypto.randomUUID();
  void loadBalance();
}, { immediate: true });

function formatTime(value: number) {
  const date = new Date(value);
  return value > 0 && Number.isFinite(date.getTime()) ? timeFormat.value.format(date) : translate("未记录");
}

function errorMessage(cause: unknown, fallback: string) {
  if ((cause as { status?: number } | null)?.status === 401) emit("sessionExpired");
  return cause instanceof Error ? cause.message : fallback;
}

function transactionStatus(value: BillingTransaction["status"]) {
  if (value === "reserved") return translate("待结算");
  return value === "settled" ? translate("已结算") : translate("已释放");
}

// 说明与成员账号页一致：余额增加写来源加备注；模型调用写类型、模型名，以及释放原因。
function describe(transaction: BillingTransaction) {
  const source = transaction.source === "recharge" ? translate("充值订单") : transaction.source === "redeem" ? translate("兑换码")
    : transaction.source === "manual" ? translate("管理员增加") : "";
  const type = transaction.type === "text" ? translate("文本") : transaction.type === "image" ? translate("图片")
    : transaction.type === "video" ? translate("视频") : transaction.type === "audio" ? translate("音频") : transaction.type;
  const member = transaction.memberId ? t`为 ${transaction.memberName || transaction.memberId} 代付` : "";
  return (transaction.kind === "credit" ? [source, transaction.note] : [member, type, transaction.label, transaction.note]).filter(Boolean).join(" · ");
}

async function startCredit() {
  adding.value = true;
  await nextTick();
  creditAmountInput.value?.focus();
}

function clearBalance() {
  adding.value = false;
  balanceRequest?.abort();
  balanceRequest = undefined;
  balanceSnapshot.value = null;
  balanceLoading.value = false;
  balanceError.value = "";
  creditAmount.value = "";
  creditNote.value = "";
  creditRequestId.value = "";
  creditAmountError.value = "";
  creditError.value = "";
  pendingCredit.value = null;
  releaseError.value = "";
  releaseReasons.clear();
}

async function loadBalance() {
  if (!visible.value || !props.user || balanceSaving.value) return;
  const targetId = props.user.id;
  balanceRequest?.abort();
  const request = new AbortController();
  balanceRequest = request;
  balanceLoading.value = true;
  balanceError.value = "";
  try {
    const result = await props.request<BillingSnapshot>({
      method: "GET", url: "/api/multiTenant/billing/user", params: { userId: targetId }, signal: request.signal,
    });
    if (!disposed && !request.signal.aborted && balanceRequest === request && props.user?.id === targetId) balanceSnapshot.value = result;
  } catch (cause) {
    if (!disposed && !request.signal.aborted && balanceRequest === request) balanceError.value = errorMessage(cause, translate("读取余额失败，请重试"));
  } finally { if (balanceRequest === request) balanceLoading.value = false; }
}

async function saveCredit() {
  if (!visible.value || !props.user || !balanceSnapshot.value || busy.value) return;
  const parsed = billingCreditSchema.safeParse(pendingCredit.value ?? {
    userId: props.user.id, amount: creditAmount.value.trim(),
    requestId: creditRequestId.value, note: creditNote.value.trim() || undefined,
  });
  if (!parsed.success) {
    creditAmountError.value = translate("金额须大于 0，最多 6 位小数且不超过 1000000000");
    creditAmountInput.value?.focus();
    return;
  }
  if (!pendingCredit.value) {
    creditSaving.value = true;
    const account = props.user.userName;
    try {
      await ElMessageBox.confirm(({ close }) => {
        closeCreditPrompt = close;
        return h("span", t`确认向账号“${account}”增加 ${parsed.data.amount} ${billingUnit.value}？`);
      }, translate("增加余额"), {
        confirmButtonText: translate("确认入账"), cancelButtonText: translate("返回修改"), closeOnClickModal: false,
      });
    } catch { return; }
    finally { closeCreditPrompt = undefined; creditSaving.value = false; }
    if (disposed || !visible.value || props.user?.id !== parsed.data.userId) return;
  }
  // 未确认的提交固定原始内容与请求 ID，重试不能重复增加余额。
  pendingCredit.value = parsed.data;
  const request = new AbortController();
  creditRequest = request;
  creditSaving.value = true;
  creditError.value = "";
  try {
    const result = await props.request<BillingSnapshot>({
      method: "POST", url: "/api/multiTenant/billing/credit", data: parsed.data, signal: request.signal,
    });
    if (disposed || request.signal.aborted) return;
    balanceSnapshot.value = result;
    emit("saved");
    adding.value = false;
    pendingCredit.value = null;
    creditAmount.value = "";
    creditNote.value = "";
    creditRequestId.value = crypto.randomUUID();
    ElMessage.success(translate("余额已增加"));
  } catch (cause) {
    if (!disposed && !request.signal.aborted) creditError.value = errorMessage(cause, translate("增加余额失败，请重试"));
  } finally { if (creditRequest === request) { creditRequest = undefined; creditSaving.value = false; } }
}

async function releaseReservation(transaction: BillingTransaction) {
  if (!visible.value || !props.user || busy.value || transaction.kind !== "model" || transaction.status !== "reserved") return;
  const userId = props.user.id;
  const requestId = transaction.id;
  const request = new AbortController();
  releaseRequest = request;
  releaseTargetId.value = requestId;
  releaseError.value = "";
  try {
    const { value } = await ElMessageBox.prompt(({ close }) => {
      closeReleasePrompt = close;
      return h("span", translate("释放后本次请求不再扣费，仍在进行的上游调用费用由平台承担。"));
    }, translate("释放预占"), {
      type: "warning", confirmButtonText: translate("释放预占"), cancelButtonText: translate("取消"), closeOnClickModal: false,
      inputValue: releaseReasons.get(requestId) ?? "", inputPlaceholder: translate("释放原因"),
      inputValidator: value => !!value?.trim() && value.trim().length <= 256 || translate("请输入 1 到 256 个字符的释放原因"),
    });
    closeReleasePrompt = undefined;
    if (disposed || request.signal.aborted) return;
    const reason = value.trim();
    releaseReasons.set(requestId, reason);
    const result = await props.request<{ released: boolean; snapshot: BillingSnapshot }>({
      method: "POST", url: "/api/multiTenant/billing/release", data: { userId: transaction.memberId ?? userId, requestId, reason }, signal: request.signal,
    });
    if (disposed || request.signal.aborted || props.user?.id !== userId) return;
    balanceSnapshot.value = result.snapshot;
    emit("saved");
    releaseReasons.delete(requestId);
    ElMessage.success(result.released ? translate("预占已释放") : translate("该预占已结束，请查看最新账目"));
  } catch (cause) {
    if (!disposed && !request.signal.aborted && cause !== "cancel" && cause !== "close") releaseError.value = errorMessage(cause, translate("释放预占失败，请重试"));
  } finally {
    closeReleasePrompt = undefined;
    if (releaseRequest === request) { releaseRequest = undefined; releaseTargetId.value = null; }
  }
}

onBeforeUnmount(() => {
  disposed = true;
  balanceRequest?.abort();
  creditRequest?.abort();
  releaseRequest?.abort();
  closeCreditPrompt?.();
  closeReleasePrompt?.();
});
</script>

<style lang="scss" scoped>
.balanceContent {
  display: grid;
  gap: 20px;
  min-width: 0;
  max-height: calc(100dvh - 220px);
  overflow-y: auto;

  h3 { margin: 0 0 12px; font-size: 14px; font-weight: 600; }
  .balanceHeading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;

    strong { min-width: 0; font-size: 14px; overflow-wrap: anywhere; }
    .el-button { margin: 0; }
  }
  .walletOverview {
    min-height: 60px;

    .walletList {
      margin: 0;

      .walletRow {
        display: grid;
        grid-template-columns: 64px repeat(3, minmax(0, 1fr));
        align-items: start;
        gap: 12px;
        padding: 12px 16px;
        border: 1px solid var(--el-border-color-lighter);
        border-radius: 8px;

        dt { font-weight: 600; line-height: 1.6; }
        dd {
          display: grid;
          gap: 4px;
          min-width: 0;
          margin: 0;

          span { color: var(--el-text-color-secondary); font-size: 12px; }
          strong { font-size: 16px; font-weight: 600; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
        }
      }
    }
  }
  .creditSection .creditForm {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
    gap: 0 12px;

    :deep(.el-form-item__error) { position: static; padding-top: 4px; line-height: 1.5; overflow-wrap: anywhere; }
  }
  .transactionsSection {
    min-width: 0;

    .moneyText { font-variant-numeric: tabular-nums; white-space: nowrap; }
    .releaseButton { margin: 0; }
    .el-alert { margin-top: 12px; }
  }
  @media (max-width: 600px) {
    .walletOverview .walletList .walletRow {
      grid-template-columns: repeat(2, minmax(0, 1fr));

      dt { grid-column: 1 / -1; }
    }
    .creditSection .creditForm { grid-template-columns: minmax(0, 1fr); }
  }
}
</style>
