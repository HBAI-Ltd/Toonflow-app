<template>
  <div class="billingOverview">
    <el-alert v-if="loadError" :title="loadError" type="error" :closable="false" showIcon />
    <section v-if="orders.length" class="settingSection" aria-labelledby="overviewOrdersTitle">
      <div class="settingHeader">
        <h3 id="overviewOrdersTitle">{{ translate("待支付充值订单") }}</h3>
        <routeLink class="moreLink" :to="{ name: 'multiTenantRecharge', query: { section: 'orders' } }" :aria-label="translate('充值订单')">{{ translate("查看订单") }}<icon-chevron-right :size="14" aria-hidden="true" /></routeLink>
      </div>
      <div class="settingCard">
        <el-table :data="orders" rowKey="id" :emptyText="translate('暂无充值订单')">
          <el-table-column :label="translate('时间')" minWidth="140">
            <template #default="{ row }"><span class="numberText">{{ formatTime(row.createdAt) }}</span></template>
          </el-table-column>
          <el-table-column :label="translate('账号')" minWidth="110">
            <template #default="{ row }"><span class="nameText">{{ row.userName }}</span></template>
          </el-table-column>
          <el-table-column :label="translate('到账金额')" minWidth="110" align="right">
            <template #default="{ row }"><span class="numberText">{{ `${row.credit} ${billingUnit}` }}</span></template>
          </el-table-column>
        </el-table>
      </div>
    </section>

    <section v-if="records.length" class="settingSection" aria-labelledby="overviewRecordsTitle">
      <div class="settingHeader">
        <h3 id="overviewRecordsTitle">{{ translate("任务记录") }}</h3>
        <routeLink class="moreLink" :to="{ name: 'multiTenantRecords' }" :aria-label="translate('任务记录')">{{ translate("查看记录") }}<icon-chevron-right :size="14" aria-hidden="true" /></routeLink>
      </div>
      <div class="settingCard">
        <el-table :data="records" rowKey="id" :emptyText="translate('暂无任务记录')">
          <el-table-column :label="translate('时间')" minWidth="140">
            <template #default="{ row }"><span class="numberText">{{ formatTime(row.createdAt) }}</span></template>
          </el-table-column>
          <el-table-column :label="translate('账号')" minWidth="110">
            <template #default="{ row }">
              <span class="nameText">{{ row.userName }}</span>
              <div v-if="row.payerUserId" class="nameText">{{ translate("队长代付") }} · {{ row.payerName || row.payerUserId }}</div>
            </template>
          </el-table-column>
          <el-table-column :label="translate('模型')" minWidth="130">
            <template #default="{ row }"><span class="nameText">{{ row.label }}</span></template>
          </el-table-column>
          <!-- 已释放的记录金额是退回的预占额，要和状态一起看，不是实际扣费。 -->
          <el-table-column :label="translate('状态')" width="90">
            <template #default="{ row }"><el-tag :type="row.status === 'settled' ? 'success' : row.status === 'reserved' ? 'warning' : 'info'" size="small">{{ statusLabel(row.status) }}</el-tag></template>
          </el-table-column>
          <el-table-column :label="translate('金额')" minWidth="100" align="right">
            <template #default="{ row }"><span class="numberText">{{ `${row.amount} ${billingUnit}` }}</span></template>
          </el-table-column>
        </el-table>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { locale, translate } from "@toonflow/i18n/vue";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { IconChevronRight } from "@tabler/icons-vue";
import { ElAlert, ElTable, ElTableColumn, ElTag } from "element-plus";
import routeLink from "@toonflow/multi-tenant-scaffold/admin/routeLink";
import type { BillingCharge, BillingPage, RechargeOrder } from "../config";
import { billingUnit } from "../unit";
import type { AdminRequest } from "@toonflow/multi-tenant-scaffold/admin/types";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/table/style/css";
import "element-plus/es/components/table-column/style/css";
import "element-plus/es/components/tag/style/css";

// 总览页上账务的两个列表：最近的待支付充值订单与任务记录。总览页刷新时会重新创建这个组件。
const props = defineProps<{ request: AdminRequest }>();
const emit = defineEmits<{ sessionExpired: [] }>();
const orders = ref<RechargeOrder[]>([]);
const records = ref<BillingCharge[]>([]);
const loadError = ref("");
const timeFormat = computed(() => new Intl.DateTimeFormat(locale.value, { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }));
const controller = new AbortController();

function formatTime(value: number) {
  const date = new Date(value);
  return value > 0 && Number.isFinite(date.getTime()) ? timeFormat.value.format(date) : translate("未记录");
}

function statusLabel(value: BillingCharge["status"]) {
  if (value === "reserved") return translate("待结算");
  return value === "settled" ? translate("已结算") : translate("已释放");
}

onMounted(async () => {
  try {
    const [pending, recent] = await Promise.all([
      props.request<BillingPage<RechargeOrder>>({ method: "GET", url: "/api/multiTenant/billing/recharge/orders", params: { search: "", status: "pending", page: 1, pageSize: 5 }, signal: controller.signal }),
      props.request<BillingPage<BillingCharge>>({ method: "GET", url: "/api/multiTenant/billing/charges", params: { search: "", status: "all", page: 1, pageSize: 5 }, signal: controller.signal }),
    ]);
    orders.value = pending.items;
    records.value = recent.items;
  } catch (cause) {
    if (controller.signal.aborted) return;
    if ((cause as { status?: number } | null)?.status === 401) emit("sessionExpired");
    loadError.value = cause instanceof Error ? cause.message : translate("读取失败，请重试");
  }
});
onBeforeUnmount(() => controller.abort());
</script>

<style lang="scss" scoped>
// 两个区块与总览页的其他区块同级排列。
.billingOverview {
  display: contents;

  .moreLink {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    gap: 2px;
    color: var(--el-color-primary);
    font-size: 12px;
    text-decoration: none;

    &:hover { text-decoration: underline; text-underline-offset: 4px; }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
    &:dir(rtl) svg { transform: scaleX(-1); }
  }
  .numberText { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .nameText { overflow-wrap: anywhere; }
}
</style>
