import { translate } from "@toonflow/i18n/vue";
import { IconCash, IconCoins, IconListCheck, IconReceipt, IconTicket, IconWallet } from "@tabler/icons-vue";
import { defineAsyncComponent, ref } from "vue";
import type { BillingOverview } from "../config";
import { applyBillingUnit, billingUnit } from "../unit";
import type { AdminModule, OverviewStat } from "@toonflow/multi-tenant-scaffold/admin/types";

const pricingAvailable = ref<boolean>();
const loadPrices = () => import("./prices.vue");
const setupPrices = defineAsyncComponent(loadPrices);
const setupPricing = defineAsyncComponent(() => import("./setupPricing.vue"));

// 账务后台包含模型定价、账户余额、充值与支付、兑换码管理、任务记录和总览。
export default {
  name: "billing",
  groups: [
    { group: "models", title: () => translate("模型服务"), shortTitle: () => translate("模型"), order: 30 },
    { group: "billing", title: () => translate("账务与支付"), shortTitle: () => translate("账务"), order: 40 },
  ],
  routes: [
    { path: "prices", name: "multiTenantPrices", component: loadPrices },
    { path: "balances", name: "multiTenantBalances", component: () => import("./accountBalance.vue") },
    { path: "recharge", name: "multiTenantRecharge", component: () => import("./recharge.vue") },
    { path: "redeem", name: "multiTenantRedeem", component: () => import("./redeem.vue") },
    { path: "records", name: "multiTenantRecords", component: () => import("./records.vue") },
  ],
  menu: [
    {
      group: "models", order: 30, name: "multiTenantPrices", label: () => translate("模型定价"), icon: IconCoins, visible: () => pricingAvailable.value,
      setupGuide: () => [{
        title: translate("设置模型售价"),
        description: translate("设置模型售价后，可选择线下转账发码或在线支付。"),
        component: setupPrices,
        flow: { group: "launch", role: "finish", component: setupPricing, labels: [translate("设置单位"), translate("设置价格"), translate("成员价格"), translate("支付方式")] },
      }],
    },
    { group: "billing", order: 10, name: "multiTenantBalances", label: () => translate("账户余额"), icon: IconCash },
    {
      group: "billing", order: 30, name: "multiTenantRecharge", label: () => translate("充值与支付"), icon: IconWallet,
      searchLinks: () => [
        { label: translate("支付方式"), query: { section: "payments" }, keywords: [translate("微信支付"), translate("支付宝"), translate("AI 生成驱动"), translate("安装驱动"), translate("支付驱动"), translate("收款"), translate("商户"), translate("回调")] },
        { label: translate("充值订单"), query: { section: "orders" }, keywords: [translate("待支付"), translate("已到账"), translate("查单"), translate("充值管理")] },
        { label: translate("充值设置"), query: { section: "settings" }, keywords: [translate("充值面额"), translate("开放充值"), translate("充值说明")] },
      ],
    },
    { group: "billing", order: 40, name: "multiTenantRedeem", label: () => translate("兑换码管理"), icon: IconTicket },
    { group: "billing", order: 50, name: "multiTenantRecords", label: () => translate("任务记录"), icon: IconReceipt },
  ],
  setup(state) {
    applyBillingUnit(state.billing);
    pricingAvailable.value = (state.billing as { pricingAvailable?: boolean } | undefined)?.pricingAvailable === true;
  },
  overviewStats(data): OverviewStat[] {
    const value = data as BillingOverview | undefined;
    const number = (count: number | undefined) => count === undefined ? "—" : String(count);
    return [
      { label: translate("今日任务"), value: number(value?.charges), icon: IconListCheck, to: { name: "multiTenantRecords" } },
      { label: translate("今日消耗"), value: value ? `${value.spent} ${billingUnit.value}` : "—", icon: IconCoins, to: { name: "multiTenantRecords" } },
      { label: translate("待支付充值订单"), value: number(value?.pendingOrders), icon: IconWallet, to: { name: "multiTenantRecharge", query: { section: "orders" } } },
      { label: translate("未使用兑换码"), value: number(value?.unusedCodes), icon: IconTicket, to: { name: "multiTenantRedeem", query: { status: "unused" } } },
    ];
  },
  overviewSections: [defineAsyncComponent(() => import("./overviewLists.vue"))],
  operations: () => ({
    "prices/save": translate("设置模型售价"),
    "prices/batch": translate("批量设置模型售价"), "unit/save": translate("设置计费单位"),
    credit: translate("调整余额"), release: translate("释放预扣费用"), "recharge/save": translate("保存充值设置"),
    "recharge/check": translate("核查充值订单"), "recharge/close": translate("关闭充值订单"),
    "payment/save": translate("保存支付方式"), "payment/drivers/install": translate("安装支付驱动"), "payment/drivers/uninstall": translate("卸载支付驱动"),
    "redeem/create": translate("生成兑换码"), "redeem/disable": translate("停用兑换码"),
  }),
} satisfies AdminModule;
