<template>
  <div v-if="role === 'user'" class="accountWallet">
    <el-segmented v-model="accountTab" class="tabSwitch" :options="tabOptions" :aria-label="translate('账号页面')" @change="loadBalance" />
    <el-alert v-if="balanceError" :title="balanceError" type="error" :closable="false" showIcon />
    <section v-show="accountTab === 'wallet'" class="walletPanel" :aria-busy="balanceLoading">
      <section class="balanceCard" :aria-label="translate('我的余额')">
        <div class="balanceHeader">
          <span>{{ translate("我的余额") }}</span>
          <div class="headerActions">
            <el-button size="small" :icon="IconRefresh" :loading="balanceLoading" :disabled="busy || balanceLoading" @click="loadBalance">{{ translate("刷新") }}</el-button>
            <el-button class="ordersButton" size="small" :icon="IconReceipt" @click="ordersVisible = true">{{ translate("充值记录") }}</el-button>
          </div>
        </div>
        <div class="balanceMain">
          <el-skeleton v-if="balanceLoading && !balance" :rows="1" animated />
          <strong v-else class="balanceAmount" dir="ltr">{{ `${balance?.wallet.balance ?? "0"} ${billingUnit}` }}</strong>
          <p v-if="balance && !isZero(balance.wallet.reserved)" class="balanceDetail">
            {{ t`可用 ${balance.wallet.available}，进行中的任务已预占 ${balance.wallet.reserved}` }}
          </p>
        </div>
        <form class="exchangeForm" @submit.prevent="redeem">
          <el-input v-model="redeemCode" :placeholder="translate('请输入兑换码')" :aria-label="translate('兑换码')" :maxlength="64" autocomplete="off" spellcheck="false" :disabled="redeeming" />
          <el-button nativeType="submit" type="primary" plain :loading="redeeming" :disabled="busy || redeeming || !redeemCode.trim()">{{ translate("兑换") }}</el-button>
        </form>
        <el-alert v-if="redeemError" class="exchangeError" :title="redeemError" type="error" :closable="false" showIcon />
      </section>

      <section v-if="recharge?.enabled" class="rechargeSection" aria-labelledby="accountRechargeTitle">
        <h3 id="accountRechargeTitle">{{ translate("选择充值套餐") }}</h3>
        <p v-if="recharge.notice" class="rechargeNotice">{{ recharge.notice }}</p>
        <div class="plansGrid" role="group" :aria-label="translate('充值套餐')">
          <button
            v-for="option in recharge.options"
            :key="option.id"
            class="planCard"
            type="button"
            :class="{ selected: selectedOptionId === option.id }"
            :aria-pressed="selectedOptionId === option.id"
            :disabled="!!orderingId"
            @click="selectedOptionId = option.id">
            <strong dir="ltr">{{ `${option.credit} ${billingUnit}` }}</strong>
            <span class="planPay">{{ translate("支付") }} <b dir="ltr">{{ option.pay }}</b></span>
          </button>
        </div>
        <div class="paymentActions">
          <el-segmented v-if="recharge.methods.length > 1" v-model="selectedMethod" class="methodChoice" :options="methodOptions" :disabled="!!orderingId" :aria-label="translate('支付方式')" />
          <el-button type="primary" :loading="!!orderingId" :disabled="!selectedOption || !selectedMethod || busy || balanceLoading || !!orderingId" @click="selectedOption && createOrder(selectedOption.id)">
            {{ selectedOption ? t`支付 ${selectedOption.pay}` : translate("选择套餐后充值") }}
          </el-button>
        </div>
        <el-alert v-if="rechargeError" :title="rechargeError" type="error" :closable="false" showIcon />
      </section>
    </section>

    <section v-show="accountTab === 'records'" class="recordsPanel" :aria-label="translate('账目明细')" :aria-busy="balanceLoading">
      <el-table :data="balance?.transactions ?? []" rowKey="id" :emptyText="balanceLoading ? translate('加载中…') : translate('暂无账目')">
        <el-table-column :label="translate('时间')" minWidth="150">
          <template #default="{ row }"><time class="numberText">{{ formatTime(row.createdAt) }}</time></template>
        </el-table-column>
        <el-table-column :label="translate('类型')" minWidth="100">
          <template #default="{ row }">{{ row.kind === "credit" ? translate("增加余额") : translate("模型调用") }}</template>
        </el-table-column>
        <el-table-column :label="translate('金额')" minWidth="140">
          <template #default="{ row }"><span class="numberText" :class="{ income: row.kind === 'credit' }">{{ formatAmount(row as BillingTransaction) }}</span></template>
        </el-table-column>
        <el-table-column :label="translate('状态')" width="96">
          <template #default="{ row }"><el-tag :type="row.status === 'reserved' ? 'warning' : row.status === 'released' ? 'info' : 'success'" size="small">{{ statusLabel(row.status) }}</el-tag></template>
        </el-table-column>
        <el-table-column :label="translate('说明')" minWidth="160">
          <template #default="{ row }">{{ describe(row as BillingTransaction) }}</template>
        </el-table-column>
      </el-table>
      <p class="recordsHint">{{ translate("显示最近 20 笔。") }}</p>
    </section>

  <el-dialog v-model="ordersVisible" :title="translate('充值记录')" width="min(720px, calc(100vw - 32px))" alignCenter appendToBody>
    <el-table :data="recharge?.orders ?? []" rowKey="id" :emptyText="translate('暂无充值记录')" maxHeight="min(460px, calc(100dvh - 260px))">
      <el-table-column :label="translate('时间')" minWidth="150">
        <template #default="{ row }"><time class="numberText">{{ formatTime(row.createdAt) }}</time></template>
      </el-table-column>
      <el-table-column :label="translate('支付金额')" minWidth="110">
        <template #default="{ row }"><span class="numberText">{{ row.pay }}</span></template>
      </el-table-column>
      <el-table-column :label="translate('到账金额')" minWidth="130">
        <template #default="{ row }"><span class="numberText">{{ `${row.credit} ${billingUnit}` }}</span></template>
      </el-table-column>
      <el-table-column :label="translate('状态')" width="96">
        <template #default="{ row }"><el-tag :type="row.status === 'paid' ? 'success' : row.status === 'pending' ? 'warning' : 'info'" size="small">{{ orderStatusLabel(row.status) }}</el-tag></template>
      </el-table-column>
      <el-table-column :label="translate('操作')" width="90" align="right">
        <template #default="{ row }">
          <el-button v-if="row.status !== 'paid' && row.driver" link type="primary" :loading="checkingOrderId === row.id" :disabled="busy || !!checkingOrderId" @click="checkOrder(row as RechargeOrder)">{{ translate("查单") }}</el-button>
        </template>
      </el-table-column>
    </el-table>
    <template #footer>
      <el-button @click="ordersVisible = false">{{ translate("关闭") }}</el-button>
      <el-button type="primary" :loading="balanceLoading" :disabled="balanceLoading" @click="loadBalance">{{ translate("刷新") }}</el-button>
    </template>
  </el-dialog>

  <!-- 付款窗口：扫码付款或在新标签页付款，开着时定时查单，到账后自动关闭。 -->
  <el-dialog v-model="payingVisible" :title="translate('付款')" width="min(400px, calc(100vw - 32px))" alignCenter appendToBody :closeOnClickModal="false">
    <div v-if="paying" class="payingBody">
      <template v-if="paying.payment.type === 'qrcode'">
        <img class="payingCode" :src="qrImage" :alt="translate('付款二维码')" />
        <p>{{ t`请用${paying.method}扫描二维码付款` }}</p>
      </template>
      <template v-else>
        <p>{{ t`已在新标签页打开${paying.method}的支付页面，付款完成后这里会自动到账。` }}</p>
        <el-button link type="primary" @click="openPayPage">{{ translate("重新打开支付页面") }}</el-button>
      </template>
      <p class="payingAmount" dir="ltr">{{ `${paying.order.pay} → ${paying.order.credit} ${billingUnit}` }}</p>
    </div>
    <template #footer>
      <el-button @click="payingVisible = false">{{ translate("关闭") }}</el-button>
      <el-button type="primary" :loading="checking" @click="checkPaying(true)">{{ translate("我已付款") }}</el-button>
    </template>
  </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { locale, t, translate } from "@toonflow/i18n/vue";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { IconReceipt, IconRefresh } from "@tabler/icons-vue";
import { ElAlert, ElButton, ElDialog, ElInput, ElMessage, ElSegmented, ElSkeleton, ElTable, ElTableColumn, ElTag } from "element-plus";
import { renderSVG } from "uqr";
import { billingUnit, type BillingSnapshot, type BillingTransaction, type PaymentStart, type RechargeOffer, type RechargeOrder, type RechargeStart, type RedeemReceipt } from "../config";
import type { AccountSectionProps } from "@toonflow/multi-tenant-scaffold/member/types";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/dialog/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/message/style/css";
import "element-plus/es/components/segmented/style/css";
import "element-plus/es/components/skeleton/style/css";
import "element-plus/es/components/table/style/css";
import "element-plus/es/components/table-column/style/css";
import "element-plus/es/components/tag/style/css";

// 成员账号页上账务模块的区块：钱包（余额、兑换码、充值）与账目明细。管理员不使用钱包，不显示。
// busy 为真时账号页正在退出登录，这里的操作都停下。
const props = defineProps<AccountSectionProps>();
const busy = computed(() => props.busy);
const accountTab = ref<"wallet" | "records">("wallet");
const tabOptions = computed(() => [{ label: translate("钱包"), value: "wallet" }, { label: translate("账目明细"), value: "records" }]);
const balance = ref<BillingSnapshot | null>(null);
const balanceLoading = ref(false);
const balanceError = ref("");
const recharge = ref<RechargeOffer | null>(null);
const rechargeError = ref("");
const selectedOptionId = ref("");
const selectedOption = computed(() => recharge.value?.options.find(option => option.id === selectedOptionId.value));
const orderingId = ref<string | null>(null);
let pendingOrder: { optionId: string; method: string; channel: string; requestId: string } | null = null;
// 选中的支付方式：驱动与付款渠道连成一个值（驱动标识与渠道 id 里都不会有“/”）。
const methodKey = (method: { name: string; channel: string }) => `${method.name}/${method.channel}`;
const selectedMethod = ref("");
const methodOptions = computed(() => (recharge.value?.methods ?? []).map(method => ({ label: method.displayName, value: methodKey(method) })));
// 正在付款的订单：付款方式与支付方式的名称。
const paying = ref<{ order: RechargeOrder; payment: PaymentStart; method: string } | null>(null);
const payingVisible = ref(false);
const checking = ref(false);
const qrImage = computed(() => paying.value?.payment.type === "qrcode"
  ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(renderSVG(paying.value.payment.content, { ecc: "M", border: 2 }))}` : "");
let pollTimer: ReturnType<typeof setInterval> | undefined;
const ordersVisible = ref(false);
const checkingOrderId = ref<string | null>(null);
const redeemCode = ref("");
const redeeming = ref(false);
const redeemError = ref("");
const timeFormat = computed(() => new Intl.DateTimeFormat(locale.value, {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
}));
const controller = new AbortController();
let balanceRequest: AbortController | undefined;
let disposed = false;

const isZero = (value: string) => /^0(?:\.0+)?$/.test(value);

function formatTime(value: number) {
  const date = new Date(value);
  return value > 0 && Number.isFinite(date.getTime()) ? timeFormat.value.format(date) : translate("未记录");
}

function formatAmount(transaction: BillingTransaction) {
  if (transaction.status === "reserved") return t`预占 ${`${transaction.amount} ${billingUnit}`}`;
  const prefix = transaction.kind === "credit" ? "+" : transaction.status === "settled" && !isZero(transaction.amount) ? "-" : "";
  return `${prefix}${transaction.amount} ${billingUnit}`;
}

function statusLabel(status: BillingTransaction["status"]) {
  return status === "reserved" ? translate("进行中") : status === "released" ? translate("已退回") : translate("已结算");
}

function orderStatusLabel(status: RechargeOrder["status"]) {
  return status === "pending" ? translate("待支付") : status === "paid" ? translate("已到账") : translate("已关闭");
}

// 说明：余额增加写来源（管理员增加、充值订单、兑换码）加备注；模型调用写类型、模型名，以及管理员释放时填的原因。
function describe(transaction: BillingTransaction) {
  const source = transaction.source === "recharge" ? translate("充值订单") : transaction.source === "redeem" ? translate("兑换码")
    : transaction.source === "manual" ? translate("管理员增加") : "";
  const type = transaction.type === "text" ? translate("文本") : transaction.type === "image" ? translate("图片")
    : transaction.type === "video" ? translate("视频") : transaction.type === "audio" ? translate("音频") : transaction.type;
  const member = transaction.memberId ? t`为 ${transaction.memberName || transaction.memberId} 代付` : "";
  return (transaction.kind === "credit" ? [source, transaction.note] : [member, type, transaction.label, transaction.note]).filter(Boolean).join(" · ");
}

async function loadBalance() {
  if (props.role !== "user" || !props.userName || busy.value || disposed) return;
  balanceRequest?.abort();
  const request = new AbortController();
  const userName = props.userName;
  balanceRequest = request;
  balanceLoading.value = true;
  balanceError.value = "";
  try {
    const [result, offer] = await Promise.all([
      props.request<BillingSnapshot>({ method: "GET", url: "/api/multiTenant/billing/own/balance", signal: request.signal }),
      props.request<RechargeOffer>({ method: "GET", url: "/api/multiTenant/billing/own/recharge/get", signal: request.signal }),
    ]);
    if (!disposed && !request.signal.aborted && balanceRequest === request && props.role === "user" && props.userName === userName) {
      if (balance.value?.wallet.balance !== result.wallet.balance) {
        window.dispatchEvent(new CustomEvent("toonflow:tenant-indicator-changed", { detail: "home.balance" }));
      }
      balance.value = result;
      recharge.value = offer;
      // 管理员调整了面额或支付方式后，原来选中的可能已经不在了。
      if (!offer.options.some(option => option.id === selectedOptionId.value)) selectedOptionId.value = offer.options[0]?.id ?? "";
      if (!offer.methods.some(method => methodKey(method) === selectedMethod.value)) selectedMethod.value = offer.methods[0] ? methodKey(offer.methods[0]) : "";
    }
  } catch (cause) {
    if (!disposed && !request.signal.aborted && balanceRequest === request) balanceError.value = cause instanceof Error ? cause.message : translate("读取余额失败，请重试");
  } finally {
    if (balanceRequest === request) { balanceRequest = undefined; balanceLoading.value = false; }
  }
}

watch(() => [props.userName, props.role], () => {
  balanceRequest?.abort();
  balanceRequest = undefined;
  balanceLoading.value = false;
  balance.value = null;
  balanceError.value = "";
  recharge.value = null;
  rechargeError.value = "";
  selectedOptionId.value = "";
  selectedMethod.value = "";
  pendingOrder = null;
  payingVisible.value = false;
  redeemCode.value = "";
  redeemError.value = "";
  void loadBalance();
}, { immediate: true });
// 设置弹窗关掉时账号页不卸载，再打开时重新读取，关着期间结束的预占、到账的充值才会显示出来。
watch(() => props.visible, visible => { if (visible) void loadBalance(); });
// “充值记录”每次打开都重新读取，后台关单、通知到账这类在别处发生的变化才会显示出来。
watch(ordersVisible, visible => { if (visible) void loadBalance(); });

async function redeem() {
  const code = redeemCode.value.trim();
  if (props.role !== "user" || busy.value || redeeming.value || !code || disposed) return;
  redeeming.value = true;
  redeemError.value = "";
  try {
    const receipt = await props.request<RedeemReceipt>({ method: "POST", url: "/api/multiTenant/billing/own/redeem", data: { code }, signal: controller.signal });
    if (disposed) return;
    redeemCode.value = "";
    if (receipt.credited) ElMessage.success(t`兑换成功，余额增加 ${`${receipt.amount} ${billingUnit}`}`);
    else ElMessage.info(translate("这个兑换码已兑换过，余额没有再次增加"));
  } catch (cause) {
    if (!disposed && !controller.signal.aborted) redeemError.value = cause instanceof Error ? cause.message : translate("操作失败，请重试");
  } finally { redeeming.value = false; }
  if (!disposed) await loadBalance();
}

async function createOrder(optionId: string) {
  const key = selectedMethod.value;
  const method = recharge.value?.methods.find(item => methodKey(item) === key);
  if (props.role !== "user" || busy.value || balanceLoading.value || orderingId.value || disposed || !method) return;
  // ACT: 没得到答复的提交固定请求编号，对同一面额和支付方式重试不会生成第二张订单；服务端答复过（包括失败）就换新的编号。
  if (pendingOrder?.optionId !== optionId || pendingOrder.method !== method.name || pendingOrder.channel !== method.channel) {
    pendingOrder = { optionId, method: method.name, channel: method.channel, requestId: crypto.randomUUID() };
  }
  const order = pendingOrder;
  orderingId.value = optionId;
  rechargeError.value = "";
  try {
    const created = await props.request<RechargeStart>({ method: "POST", url: "/api/multiTenant/billing/own/recharge/create", data: order, signal: controller.signal });
    if (disposed) return;
    pendingOrder = null;
    if (!created.payment) {
      if (created.order.status === "paid") ElMessage.success(translate("这笔订单已经到账"));
      else rechargeError.value = translate("这笔订单已关闭，请重新下单");
    } else {
      paying.value = { order: created.order, payment: created.payment, method: method.displayName };
      payingVisible.value = true;
      openPayPage();
    }
  } catch (cause) {
    if ((cause as { status?: number } | null)?.status) pendingOrder = null;
    if (!disposed && !controller.signal.aborted) rechargeError.value = cause instanceof Error ? cause.message : translate("操作失败，请重试");
  } finally { orderingId.value = null; }
  if (!disposed) await loadBalance();
}

// 跳转类的付款方式在新标签页打开支付页面（表单类在新标签页提交表单）；浏览器拦了弹窗时，付款窗口里的“重新打开支付页面”可以再打开。
function openPayPage() {
  const payment = paying.value?.payment;
  if (payment?.type === "redirect") window.open(payment.url, "_blank", "noopener");
  if (payment?.type !== "form") return;
  const form = document.createElement("form");
  Object.assign(form, { method: "post", action: payment.action, target: "_blank", rel: "noopener" });
  form.hidden = true;
  for (const [name, value] of Object.entries(payment.fields)) form.append(Object.assign(document.createElement("input"), { type: "hidden", name, value }));
  document.body.append(form);
  form.submit();
  form.remove();
}

// 向服务端查这笔订单：还没到账时服务端会向支付服务查单。付款窗口开着时每 3 秒查一次，点“我已付款”时马上查。
async function checkPaying(manual = false) {
  const current = paying.value;
  if (!current || checking.value || disposed) return;
  checking.value = true;
  try {
    const order = await props.request<RechargeOrder>({ method: "POST", url: "/api/multiTenant/billing/own/recharge/check", data: { orderId: current.order.id }, signal: controller.signal });
    if (disposed || paying.value !== current) return;
    if (order.status === "paid") {
      payingVisible.value = false;
      ElMessage.success(t`充值成功，余额增加 ${`${order.credit} ${billingUnit}`}`);
      void loadBalance();
    } else if (order.status === "closed") {
      payingVisible.value = false;
      rechargeError.value = translate("这笔订单已关闭，请重新下单");
      void loadBalance();
    } else if (manual) ElMessage.info(translate("还没有收到付款，请完成付款后稍等片刻"));
  } catch (cause) {
    // 定时查单失败时不打扰，下一次再查；手动点的才提示。
    if (manual && !disposed && !controller.signal.aborted) ElMessage.error(cause instanceof Error ? cause.message : translate("操作失败，请重试"));
  } finally { checking.value = false; }
}

// 充值记录里的“查单”：待支付和已关闭的订单都能查，付了款却没到账（例如订单关闭后才付款、本站又收不到通知）时查到即到账。
async function checkOrder(order: RechargeOrder) {
  if (props.role !== "user" || busy.value || checkingOrderId.value || disposed) return;
  checkingOrderId.value = order.id;
  try {
    const result = await props.request<RechargeOrder>({ method: "POST", url: "/api/multiTenant/billing/own/recharge/check", data: { orderId: order.id }, signal: controller.signal });
    if (disposed) return;
    if (result.status === "paid") ElMessage.success(t`充值成功，余额增加 ${`${result.credit} ${billingUnit}`}`);
    else ElMessage.info(translate("还没有查到这笔订单的付款"));
  } catch (cause) {
    if (!disposed && !controller.signal.aborted) ElMessage.error(cause instanceof Error ? cause.message : translate("操作失败，请重试"));
  } finally { checkingOrderId.value = null; }
  if (!disposed) await loadBalance();
}

watch(payingVisible, visible => {
  clearInterval(pollTimer);
  pollTimer = visible ? setInterval(() => void checkPaying(), 3000) : undefined;
});

// 在新标签页付完款回到这个页面时，余额和订单自动更新，付款窗口还开着的马上查一次单，不用再点“刷新”。
function refreshOnFocus() {
  if (payingVisible.value) void checkPaying();
  void loadBalance();
}
window.addEventListener("focus", refreshOnFocus);
onBeforeUnmount(() => {
  window.removeEventListener("focus", refreshOnFocus);
  clearInterval(pollTimer);
  disposed = true;
  controller.abort();
  balanceRequest?.abort();
});
</script>

<style lang="scss" scoped>
// 版式与单机版“账号与余额”一致：分页切换、余额卡片、套餐卡片、表格。
.accountWallet {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  min-width: 0;

  .tabSwitch { --el-border-radius-base: var(--ui-radius, 8px); justify-self: start; }
  .numberText { font-variant-numeric: tabular-nums; white-space: nowrap; }

  .walletPanel {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 20px;
    min-width: 0;

    .balanceCard {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 18px;
      padding: 18px;
      border: 1px solid var(--el-border-color-light);
      border-radius: var(--ui-radius-large, 12px);
      background: var(--el-fill-color-extra-light);

      .balanceHeader {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        flex-basis: 100%;
        gap: 12px;

        > span { color: var(--el-text-color-secondary); font-size: 12px; }
        .headerActions { display: flex; flex-wrap: wrap; gap: 8px; .el-button { margin: 0; } }
      }
      .balanceMain {
        flex: 1 1 160px;
        min-width: 0;

        .balanceAmount { color: var(--el-text-color-primary); font-size: 26px; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
        .balanceDetail { margin: 6px 0 0; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.5; }
      }
      .exchangeForm {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        width: min(100%, 320px);

        .el-input { flex: 1; min-width: min(130px, 100%); }
        .el-button { margin: 0; }
      }
      .exchangeError { flex-basis: 100%; }
    }

    .rechargeSection {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 14px;
      min-width: 0;

      h3 { margin: 0; color: var(--el-text-color-primary); font-size: 14px; }
      .rechargeNotice { margin: 0; color: var(--el-text-color-regular); font-size: 12px; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }
      .plansGrid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(min(100%, 200px), 1fr));
        gap: 10px;

        .planCard {
          display: grid;
          justify-items: start;
          gap: 8px;
          padding: 18px 14px;
          border: 1px solid var(--el-border-color-light);
          border-radius: var(--ui-radius-large, 12px);
          background: var(--el-fill-color-extra-light);
          color: var(--el-text-color-regular);
          font: inherit;
          font-family: var(--el-font-family);
          font-size: 12px;
          text-align: start;
          cursor: pointer;
          overflow-wrap: anywhere;

          strong { color: var(--el-text-color-primary); font-size: 20px; font-weight: 750; line-height: 1.2; font-variant-numeric: tabular-nums; }
          .planPay b { color: var(--el-text-color-primary); font-size: 14px; font-weight: 650; font-variant-numeric: tabular-nums; }
          &.selected { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
          &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
          &:disabled { cursor: default; opacity: 0.6; }
        }
      }
      .paymentActions {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: flex-end;
        gap: 10px;

        .methodChoice { --el-border-radius-base: var(--ui-radius, 8px); margin-inline-end: auto; max-width: 100%; overflow-x: auto; }
        .el-button { margin: 0; }
      }
    }
  }

  .recordsPanel {
    min-width: 0;

    .income { color: var(--el-color-success); }
    .recordsHint { margin: 10px 0 0; color: var(--el-text-color-secondary); font-size: 12px; }
  }

  @media (max-width: 700px) {
    .walletPanel .balanceCard {
      padding: 12px;
      gap: 12px;

      .balanceHeader { gap: 8px; }
      .exchangeForm { width: 100%; }
    }
  }
}
// 弹窗挂在 body 下，不在这个区块的根元素内。
.numberText { font-variant-numeric: tabular-nums; white-space: nowrap; }
.payingBody {
  display: grid;
  justify-items: center;
  gap: 10px;
  text-align: center;

  p { margin: 0; color: var(--el-text-color-regular); font-size: 13px; line-height: 1.6; overflow-wrap: anywhere; }
  // 二维码保持白底，深色主题下也能扫。
  .payingCode { width: 200px; height: 200px; border-radius: 8px; background: #fff; image-rendering: pixelated; }
  .payingAmount { color: var(--el-text-color-secondary); font-size: 12px; font-variant-numeric: tabular-nums; }
}
</style>
