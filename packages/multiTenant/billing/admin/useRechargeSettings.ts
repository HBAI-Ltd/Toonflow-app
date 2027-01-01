import { computed, onBeforeUnmount, reactive, ref, shallowRef } from "vue";
import { translate } from "@toonflow/i18n/vue";
import type { AdminRequest } from "@toonflow/multi-tenant-scaffold/admin/types";
import { rechargeSettingsSchema, type PaymentSnapshot, type RechargeSettings, type RechargeSnapshot } from "../config";

export default function useRechargeSettings(request: AdminRequest, onSessionExpired: () => void) {
  const controller = new AbortController();
  const { signal } = controller;
  onBeforeUnmount(() => controller.abort());
  const saved = shallowRef<RechargeSnapshot>();
  const form = reactive<RechargeSettings>({ enabled: false, options: [], notice: "" });
  const settingsChanged = computed(() => !!saved.value && JSON.stringify(saved.value.settings) !== JSON.stringify(form));
  const settingsLoading = ref(false);
  const settingsSaving = ref(false);
  const settingsError = ref("");
  const formError = ref("");
  const payments = shallowRef<PaymentSnapshot>();
  const paymentsLoading = ref(false);
  const paymentsError = ref("");
  const hasPayment = computed(() => payments.value?.drivers.some(item => item.enabled) === true);
  const merchantHint = computed(() => translate("微信支付和支付宝都要先申请商户。申请时需提供符合平台要求的经营主体资料，如个体工商户或企业的营业执照。"));
  const paymentVisible = ref(false);
  const selectedPaymentName = ref("");
  const selectedPayment = computed(() => payments.value?.drivers.find(item => item.name === selectedPaymentName.value));

  function errorMessage(cause: unknown, fallback: string) {
    if ((cause as { status?: number } | null)?.status === 401) onSessionExpired();
    return cause instanceof Error ? cause.message : fallback;
  }

  function applyPayments(snapshot: PaymentSnapshot) {
    payments.value = snapshot;
    paymentsError.value = "";
  }

  async function loadPayments() {
    if (paymentsLoading.value) return;
    paymentsLoading.value = true;
    paymentsError.value = "";
    try {
      const result = await request<PaymentSnapshot>({ method: "GET", url: "/api/multiTenant/billing/payment/get", signal });
      if (!signal.aborted) applyPayments(result);
    } catch (cause) {
      if (!signal.aborted) paymentsError.value = errorMessage(cause, translate("读取失败，请重试"));
    } finally { paymentsLoading.value = false; }
  }

  function openPayment(name: string) {
    selectedPaymentName.value = name;
    paymentVisible.value = true;
  }

  function applySnapshot(snapshot: RechargeSnapshot) {
    saved.value = snapshot;
    Object.assign(form, { ...snapshot.settings, options: snapshot.settings.options.map(option => ({ ...option })) });
    formError.value = "";
  }

  async function loadSettings() {
    if (settingsLoading.value || settingsSaving.value) return;
    settingsLoading.value = true;
    settingsError.value = "";
    try {
      const result = await request<RechargeSnapshot>({ method: "GET", url: "/api/multiTenant/billing/recharge/get", signal });
      if (!signal.aborted) applySnapshot(result);
    } catch (cause) {
      if (!signal.aborted) settingsError.value = errorMessage(cause, translate("读取失败，请重试"));
    } finally { settingsLoading.value = false; }
  }

  async function saveSettings(settings: RechargeSettings) {
    if (!saved.value || settingsSaving.value || settingsLoading.value) return;
    const parsed = rechargeSettingsSchema.safeParse({
      ...settings, options: settings.options.map(option => ({ id: option.id, pay: option.pay.trim(), credit: option.credit.trim() })),
    });
    if (!parsed.success) {
      const issues = parsed.error.issues;
      formError.value = issues.some(issue => issue.path[0] === "options" && issue.path.length > 1) ? translate("金额须大于 0，最多 6 位小数且不超过 1000000000")
        : issues.find(issue => issue.path.length === 0)?.message ?? translate("开放充值前请至少添加一个充值面额");
      return;
    }
    settingsSaving.value = true;
    formError.value = "";
    try {
      // 单位和充值设置共用版本号，冲突时保留输入，不重提旧版本。
      const result = await request<RechargeSnapshot>({
        method: "PUT", url: "/api/multiTenant/billing/recharge/save", data: { settings: parsed.data, expectedRevision: saved.value.revision }, signal,
      });
      if (signal.aborted) return;
      applySnapshot(result);
      return result;
    } finally { settingsSaving.value = false; }
  }

  return {
    saved, form, settingsChanged, settingsLoading, settingsSaving, settingsError, formError, errorMessage, loadSettings, saveSettings,
    payments, hasPayment, merchantHint, paymentsLoading, paymentsError, loadPayments, applyPayments, selectedPayment, paymentVisible, openPayment,
  };
}
