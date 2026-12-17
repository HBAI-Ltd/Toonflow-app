<template>
  <article class="adminPage rechargePage">
    <div ref="sections" class="adminTabs" role="group" :aria-label="translate('充值与支付')">
      <button id="rechargeOrdersTitle" type="button" :aria-pressed="section === 'orders'" @click="selectSection('orders')">{{ translate("充值订单") }}</button>
      <button id="paymentMethodsTitle" type="button" :aria-pressed="section === 'payments'" @click="selectSection('payments')">{{ translate("支付方式") }}</button>
      <button id="rechargeSettingsTitle" type="button" :aria-label="translate('充值设置')" :aria-describedby="settingsChanged ? 'rechargeUnsaved' : undefined" :aria-pressed="section === 'settings'" @click="selectSection('settings')">
        {{ translate("充值设置") }}
        <span v-if="settingsChanged" id="rechargeUnsaved" class="dirtyMark" role="img" :aria-label="translate('未保存')" :title="translate('未保存')" />
      </button>
    </div>

    <div v-if="section !== 'payments' && payments && !hasPayment" class="infoCard nextStep">
      <span>{{ payments.drivers.length ? translate("开放充值前，请先启用一种支付方式。") : translate("先安装并启用支付驱动，再开放充值。") }}</span>
      <el-button size="small" type="primary" plain @click="selectSection('payments')">{{ translate("设置支付方式") }}</el-button>
    </div>

    <section v-show="section === 'orders'" class="settingSection" aria-labelledby="rechargeOrdersTitle">
      <div class="settingCard">
        <div class="toolbar">
          <el-select v-model="status" :aria-label="translate('状态')" :disabled="orderBusy" @change="changeStatus">
            <el-option value="all" :label="translate('全部')" />
            <el-option value="pending" :label="translate('待支付')" />
            <el-option value="paid" :label="translate('已到账')" />
            <el-option value="closed" :label="translate('已关闭')" />
          </el-select>
          <el-button :icon="IconRefresh" :loading="ordersLoading" :disabled="orderBusy" @click="loadOrders">{{ translate("刷新") }}</el-button>
        </div>
        <el-alert v-if="ordersError" :title="ordersError" type="error" :closable="false" showIcon />
        <div v-loading="ordersLoading" class="ordersList" :aria-busy="ordersLoading">
          <el-table :data="orders" rowKey="id" :emptyText="translate('暂无充值订单')">
            <el-table-column :label="translate('时间')" minWidth="160">
              <template #default="{ row }"><span class="numberText">{{ formatTime(row.createdAt) }}</span></template>
            </el-table-column>
            <el-table-column :label="translate('账号')" minWidth="140">
              <template #default="{ row }"><strong class="accountName">{{ row.userName }}</strong></template>
            </el-table-column>
            <el-table-column :label="translate('支付金额')" minWidth="120">
              <template #default="{ row }"><span class="numberText">{{ row.pay }}</span></template>
            </el-table-column>
            <el-table-column :label="translate('到账金额')" minWidth="130">
              <template #default="{ row }"><span class="numberText">{{ `${row.credit} ${billingUnit}` }}</span></template>
            </el-table-column>
            <el-table-column :label="translate('支付方式')" minWidth="160">
              <template #default="{ row }">{{ methodName(row as RechargeOrder) }}</template>
            </el-table-column>
            <el-table-column :label="translate('状态')" width="100">
              <template #default="{ row }"><el-tag :type="row.status === 'paid' ? 'success' : row.status === 'pending' ? 'warning' : 'info'" size="small">{{ statusLabel(row.status) }}</el-tag></template>
            </el-table-column>
            <el-table-column :label="translate('操作')" width="90" align="right">
              <template #default="{ row }">
                <el-button v-if="row.status === 'pending'" link type="danger" :loading="actionTargetId === row.id" :disabled="orderBusy" @click="closeOrder(row as RechargeOrder)">{{ translate("关闭") }}</el-button>
              </template>
            </el-table-column>
          </el-table>
        </div>
        <el-pagination v-if="total && !ordersError" class="tableFooter" size="small" :currentPage="page" :pageSize="pageSize" :pageSizes="[10, 20, 50]" :total="total" :disabled="orderBusy" :pagerCount="5" layout="total, sizes, prev, pager, next" @update:currentPage="changePage" @update:pageSize="changePageSize" />
      </div>
    </section>

    <section v-if="section === 'payments'" class="settingSection" aria-labelledby="paymentMethodsTitle">
      <el-alert v-if="!driverUi" type="warning" :title="translate('当前后台未提供支付驱动管理界面。')" :closable="false" showIcon />
      <el-alert v-else-if="paymentsError" :title="paymentsError" type="error" :closable="false" showIcon>
        <el-button type="primary" link @click="loadPayments">{{ translate("重试") }}</el-button>
      </el-alert>
      <el-skeleton v-else-if="paymentsLoading" :rows="2" animated />
      <template v-else-if="payments">
        <div class="paymentHeader" :class="{ infoCard: !payments.drivers.length }">
          <div v-if="!payments.drivers.length" class="settingInfo">
            <h3>{{ translate("添加第一种支付方式") }}</h3>
            <p class="description">{{ translate("导入支付服务的驱动文件，再填写商户信息并启用。") }}</p>
          </div>
          <span v-else-if="!hasPayment">{{ translate("选择下方的“启用”，填写商户信息并测试连接。") }}</span>
          <span v-else>{{ translate("已启用的支付方式可供成员充值时选择。") }}</span>
          <el-button type="primary" size="small" :icon="IconUpload" :disabled="!!removingPayment" @click="installVisible = true">{{ translate("安装驱动") }}</el-button>
        </div>
        <component :is="driverUi.cards" v-if="paymentCards.length" :items="paymentCards" :label="translate('支付方式')" :locked="false" :removing="removingPayment" :disabled="false" @configure="openPayment" @uninstall="uninstallPayment" />
        <div v-if="hasPayment && loaded && !rechargeEnabled" class="infoCard nextStep">
          <span>{{ translate("支付方式已启用。确认充值面额后，即可向成员开放充值。") }}</span>
          <el-button type="primary" size="small" plain @click="selectSection('settings')">{{ translate("前往充值设置") }}</el-button>
        </div>
      </template>
    </section>

    <section v-show="section === 'settings'" aria-labelledby="rechargeSettingsTitle">
      <el-alert v-if="settingsError" :title="settingsError" type="error" :closable="false" showIcon>
        <el-button type="primary" link @click="loadSettings">{{ translate("重试") }}</el-button>
      </el-alert>
      <el-skeleton v-if="settingsLoading && !loaded" :rows="4" animated />
      <el-form v-if="loaded" id="rechargeSettingsForm" class="settingsForm" :disabled="settingsSaving" :aria-busy="settingsLoading" @submit.prevent="saveSettings">
        <section class="settingSection" aria-labelledby="rechargeSettingsTitle">
          <div class="settingCard">
            <div class="settingRow">
              <div class="settingInfo">
                <label class="rowTitle" for="rechargeEnabled">{{ translate("开放充值") }}</label>
                <p class="description">{{ translate("成员选择面额和支付方式后付款，支付成功后余额自动到账。") }}</p>
              </div>
              <el-switch id="rechargeEnabled" v-model="form.enabled" :disabled="!form.enabled && !!payments && !hasPayment" :aria-label="translate('开放充值')" />
            </div>
          </div>
        </section>

        <section class="settingSection" aria-labelledby="rechargeOptionsTitle">
          <div class="settingHeader">
            <h3 id="rechargeOptionsTitle">{{ translate("充值面额") }}</h3>
            <el-button size="small" :icon="IconPlus" :disabled="form.options.length >= 12" @click="addOption">{{ translate("添加面额") }}</el-button>
          </div>
          <div v-if="form.options.length" class="settingCard">
            <div v-for="(option, index) in form.options" :key="option.id" class="settingRow optionRow">
              <div class="optionFields">
                <el-input v-model="option.pay" :aria-label="translate('支付金额')" inputmode="decimal" autocomplete="off" :maxlength="20">
                  <template #prepend>{{ translate("支付金额") }}</template>
                </el-input>
                <el-input v-model="option.credit" :aria-label="translate('到账金额')" inputmode="decimal" autocomplete="off" :maxlength="20">
                  <template #prepend>{{ translate("到账金额") }}</template>
                  <template #append>{{ billingUnit }}</template>
                </el-input>
              </div>
              <el-button text type="danger" :icon="IconTrash" @click="form.options.splice(index, 1)">{{ translate("移除") }}</el-button>
            </div>
          </div>
        </section>

        <section class="settingSection" aria-labelledby="rechargeNoticeTitle">
          <div class="settingHeader"><h3 id="rechargeNoticeTitle"><label for="rechargeNotice">{{ translate("充值说明") }}</label></h3></div>
          <el-input id="rechargeNotice" v-model="form.notice" type="textarea" :autosize="{ minRows: 3, maxRows: 8 }" :maxlength="1000" showWordLimit />
        </section>
        <el-alert v-if="formError" :title="formError" type="error" :closable="false" showIcon />
        <div class="formActions">
          <el-button type="primary" nativeType="submit" :loading="settingsSaving" :disabled="settingsSaving || missingPayment || !settingsChanged">{{ translate("保存") }}</el-button>
        </div>
      </el-form>
    </section>

    <paymentDialog v-model="paymentVisible" :driver="selectedPayment" :request="request" @saved="applyPayments" />
    <component :is="driverUi.install" v-if="driverUi" v-model="installVisible" :aiAvailable="false" :install="installPayment" :prompt="driverPrompt" @installed="applyPayments" />
  </article>
</template>

<script setup lang="ts">
import { locale, translate } from "@toonflow/i18n/vue";
import { computed, inject, nextTick, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { useAdminSection } from "@toonflow/multi-tenant-scaffold/admin/routes";
import { IconCreditCard, IconPlus, IconRefresh, IconTrash, IconUpload } from "@tabler/icons-vue";
import { ElAlert, ElButton, ElForm, ElInput, ElMessage, ElMessageBox, ElOption, ElPagination, ElSelect, ElSkeleton, ElSwitch, ElTable, ElTableColumn, ElTag, vLoading } from "element-plus";
import { driverUiKey, type AdminRequest } from "@toonflow/multi-tenant-scaffold/admin/types";
import { billingUnit, rechargeSettingsSchema, type BillingPage, type PaymentSnapshot, type RechargeOrder, type RechargeSnapshot } from "../config";
import { driverPrompt } from "./driverPrompt";
import paymentDialog from "./paymentDialog.vue";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/form/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/loading/style/css";
import "element-plus/es/components/message/style/css";
import "element-plus/es/components/message-box/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/pagination/style/css";
import "element-plus/es/components/select/style/css";
import "element-plus/es/components/skeleton/style/css";
import "element-plus/es/components/switch/style/css";
import "element-plus/es/components/table/style/css";
import "element-plus/es/components/table-column/style/css";
import "element-plus/es/components/tag/style/css";

type OrderStatus = "all" | RechargeOrder["status"];
const props = defineProps<{ request: AdminRequest; enabled: boolean; saving: boolean; creationUrl: string }>();
const emit = defineEmits<{ sessionExpired: [] }>();
// 分区共用一个路由和表单实例，切换时保留未保存的面额、说明和当前订单筛选。
const { section, selectSection: changeSection } = useAdminSection(["orders", "payments", "settings"]);
const sections = ref<HTMLElement>();
async function selectSection(next: "orders" | "payments" | "settings") {
  if (section.value === next) return;
  if (await changeSection(next)) return;
  await nextTick();
  sections.value?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
}

const form = reactive({ enabled: false, options: [] as { id: string; pay: string; credit: string }[], notice: "" });
// 支付方式：宿主提供驱动卡片与安装窗口（和文件存储、数据库同一套），配置窗口在本模块里。
const driverUi = inject(driverUiKey, undefined);
const payments = ref<PaymentSnapshot | null>(null);
const hasPayment = computed(() => payments.value?.drivers.some(item => item.enabled) === true);
const missingPayment = computed(() => form.enabled && !!payments.value && !hasPayment.value);
const paymentsLoading = ref(false);
const paymentsError = ref("");
const removingPayment = ref("");
const paymentVisible = ref(false);
const installVisible = ref(false);
const selectedPaymentName = ref("");
const selectedPayment = computed(() => payments.value?.drivers.find(item => item.name === selectedPaymentName.value));
const paymentCards = computed(() => (payments.value?.drivers ?? []).map(item => ({
  name: item.name, displayName: item.displayName, description: item.description, version: item.version, builtin: false, summary: item.summary,
  current: item.enabled, saved: item.enabled, icon: IconCreditCard, actionLabel: item.enabled ? translate("配置") : translate("启用"),
})));
const revision = ref(0);
const loaded = ref(false);
const rechargeEnabled = ref(false);
const savedForm = ref("");
const settingsChanged = computed(() => loaded.value && savedForm.value !== JSON.stringify(form));
const settingsLoading = ref(false);
const settingsSaving = ref(false);
const settingsError = ref("");
const formError = ref("");
const orders = ref<RechargeOrder[]>([]);
const status = ref<OrderStatus>("pending");
const page = ref(1);
const pageSize = ref(10);
const total = ref(0);
const ordersLoading = ref(false);
const ordersError = ref("");
const actionTargetId = ref<string | null>(null);
const orderBusy = computed(() => ordersLoading.value || actionTargetId.value !== null);
const timeFormat = computed(() => new Intl.DateTimeFormat(locale.value, {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
}));
const controller = new AbortController();
let ordersRequest: AbortController | undefined;
let confirming = false;

function formatTime(value: number) {
  const date = new Date(value);
  return value > 0 && Number.isFinite(date.getTime()) ? timeFormat.value.format(date) : translate("未记录");
}

function statusLabel(value: RechargeOrder["status"]) {
  if (value === "pending") return translate("待支付");
  return value === "paid" ? translate("已到账") : translate("已关闭");
}

function errorMessage(cause: unknown, fallback: string) {
  if ((cause as { status?: number } | null)?.status === 401) emit("sessionExpired");
  return cause instanceof Error ? cause.message : fallback;
}

function applySnapshot(snapshot: RechargeSnapshot) {
  Object.assign(form, { ...snapshot.settings, options: snapshot.settings.options.map(option => ({ ...option })) });
  revision.value = snapshot.revision;
  rechargeEnabled.value = snapshot.settings.enabled;
  savedForm.value = JSON.stringify(form);
  loaded.value = true;
}

// 订单里记的是驱动标识与付款渠道 id，显示时驱动换成名称；驱动已经卸载时显示标识，之前按发起地址对接的订单没有驱动。
function methodName(order: RechargeOrder) {
  const driver = payments.value?.drivers.find(item => item.name === order.driver);
  const name = driver?.displayName ?? (order.driver || "—");
  return order.channel ? `${name} · ${driver?.channels.find(item => item.id === order.channel)?.name ?? order.channel}` : name;
}

function applyPayments(snapshot: PaymentSnapshot) { payments.value = snapshot; }

async function loadPayments() {
  paymentsLoading.value = true;
  paymentsError.value = "";
  try { applyPayments(await props.request<PaymentSnapshot>({ method: "GET", url: "/api/multiTenant/billing/payment/get", signal: controller.signal })); }
  catch (cause) { if (!controller.signal.aborted) paymentsError.value = errorMessage(cause, translate("读取失败，请重试")); }
  finally { paymentsLoading.value = false; }
}

function openPayment(name: string) {
  selectedPaymentName.value = name;
  paymentVisible.value = true;
}

const installPayment = (source: string, force: boolean) => props.request<PaymentSnapshot>({ method: "POST", url: "/api/multiTenant/billing/payment/drivers/install", data: { source, force } });

async function uninstallPayment(name: string) {
  if (removingPayment.value) return;
  removingPayment.value = name;
  try {
    applyPayments(await props.request<PaymentSnapshot>({ method: "DELETE", url: "/api/multiTenant/billing/payment/drivers/uninstall", data: { name }, signal: controller.signal }));
    ElMessage.success(translate("驱动已卸载"));
  } catch (cause) {
    if (!controller.signal.aborted) ElMessage.error(errorMessage(cause, translate("操作失败，请重试")));
  } finally { removingPayment.value = ""; }
}

async function loadSettings() {
  settingsLoading.value = true;
  settingsError.value = "";
  try {
    applySnapshot(await props.request<RechargeSnapshot>({ method: "GET", url: "/api/multiTenant/billing/recharge/get", signal: controller.signal }));
  } catch (cause) {
    if (!controller.signal.aborted) settingsError.value = errorMessage(cause, translate("读取失败，请重试"));
  } finally { settingsLoading.value = false; }
}

function addOption() {
  if (form.options.length < 12) form.options.push({ id: crypto.randomUUID(), pay: "", credit: "" });
}

async function saveSettings() {
  if (settingsSaving.value || !loaded.value || missingPayment.value || !settingsChanged.value) return;
  const parsed = rechargeSettingsSchema.safeParse({
    ...form, options: form.options.map(option => ({ id: option.id, pay: option.pay.trim(), credit: option.credit.trim() })),
  });
  if (!parsed.success) {
    const issues = parsed.error.issues;
    formError.value = issues.some(issue => issue.path[0] === "options" && issue.path.length > 1) ? translate("金额须大于 0，最多 6 位小数且不超过 1000000000")
      : issues.find(issue => typeof issue.message === "string" && issue.path.length === 0)?.message ?? translate("开放充值前请至少添加一个充值面额");
    return;
  }
  settingsSaving.value = true;
  formError.value = "";
  try {
    // 版本冲突时保留本地输入并显示错误，不自动重载覆盖，也不重提旧版本。
    applySnapshot(await props.request<RechargeSnapshot>({
      method: "PUT", url: "/api/multiTenant/billing/recharge/save", data: { settings: parsed.data, expectedRevision: revision.value }, signal: controller.signal,
    }));
    ElMessage.success(translate("已保存"));
  } catch (cause) {
    if (!controller.signal.aborted) formError.value = errorMessage(cause, translate("保存失败，请重试"));
  } finally { settingsSaving.value = false; }
}

async function loadOrders(): Promise<void> {
  ordersRequest?.abort();
  const request = new AbortController();
  ordersRequest = request;
  ordersLoading.value = true;
  ordersError.value = "";
  try {
    const result = await props.request<BillingPage<RechargeOrder>>({
      method: "GET", url: "/api/multiTenant/billing/recharge/orders", signal: request.signal,
      params: { search: "", status: status.value, page: page.value, pageSize: pageSize.value },
    });
    if (request.signal.aborted || ordersRequest !== request) return;
    total.value = result.total;
    const lastPage = Math.max(1, Math.ceil(result.total / result.pageSize));
    if (result.page > lastPage) {
      page.value = lastPage;
      await loadOrders();
      return;
    }
    orders.value = result.items;
  } catch (cause) {
    if (!request.signal.aborted && ordersRequest === request) ordersError.value = errorMessage(cause, translate("读取失败，请重试"));
  } finally { if (ordersRequest === request) ordersLoading.value = false; }
}

function changeStatus() {
  page.value = 1;
  void loadOrders();
}

function changePage(value: number) {
  if (orderBusy.value || value === page.value) return;
  page.value = value;
  void loadOrders();
}

function changePageSize(value: number) {
  if (orderBusy.value || value === pageSize.value) return;
  pageSize.value = value;
  page.value = 1;
  void loadOrders();
}

// 关闭一笔还没付款的订单：还在付款有效期内的不能关，过了有效期服务端先向支付服务查单，已付款的直接到账。后台不能手动到账。
async function closeOrder(order: RechargeOrder) {
  if (orderBusy.value || order.status !== "pending") return;
  actionTargetId.value = order.id;
  ordersError.value = "";
  confirming = true;
  try {
    await ElMessageBox.confirm(translate("确定关闭这笔充值订单？"), translate("关闭"), {
      type: "warning", confirmButtonText: translate("确认"), cancelButtonText: translate("取消"), closeOnClickModal: false,
    });
    confirming = false;
    if (controller.signal.aborted) return;
    await props.request<RechargeOrder>({ method: "POST", url: "/api/multiTenant/billing/recharge/close", data: { orderId: order.id }, signal: controller.signal });
    if (controller.signal.aborted) return;
    ElMessage.success(translate("已关闭"));
  } catch (cause) {
    if (!controller.signal.aborted && cause !== "cancel" && cause !== "close") ordersError.value = errorMessage(cause, translate("操作失败，请重试"));
  } finally {
    confirming = false;
    actionTargetId.value = null;
  }
  // 成功或失败都重新读取：订单可能已被其他管理员处理。
  if (!controller.signal.aborted) {
    const failure = ordersError.value;
    await loadOrders();
    if (failure && !ordersError.value) ordersError.value = failure;
  }
}

onMounted(() => {
  void loadSettings();
  void loadOrders();
  if (driverUi) void loadPayments();
});
onBeforeUnmount(() => {
  controller.abort();
  ordersRequest?.abort();
  if (confirming) ElMessageBox.close();
});
</script>

<style lang="scss" scoped>
.rechargePage {
  .dirtyMark { width: 6px; height: 6px; border-radius: 50%; background: var(--el-color-warning); }
  .nextStep, .paymentHeader {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 13px;
    line-height: 1.6;
    color: var(--el-text-color-regular);
    > span, .settingInfo { flex: 1 1 200px; }
    .el-button { margin: 0; }
  }
  .ordersList {
    min-width: 0;

    .accountName { font-weight: 600; overflow-wrap: anywhere; }
    .numberText { font-variant-numeric: tabular-nums; white-space: nowrap; }
  }
  .settingsForm {
    display: flex;
    flex-direction: column;
    gap: 28px;

    .optionRow {
      .optionFields { display: grid; flex: 1; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; min-width: 0; }
      .el-button { flex-shrink: 0; margin: 0; }
    }
    .formActions { display: flex; justify-content: flex-end; }
  }
  @media (max-width: 600px) {
    .settingsForm .optionRow .optionFields { grid-template-columns: minmax(0, 1fr); }
  }
}
</style>
