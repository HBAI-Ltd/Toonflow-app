import { computed, shallowRef } from "vue";
import { z } from "zod";
import { billingUnitSchema, defaultBillingUnit } from "./config";

// 只在后台页面中共享。服务端按站点从数据库读取，不能用进程级变量缓存。
const unitState = billingUnitSchema.extend({ configured: z.boolean() }).strip();
const initial = { ...defaultBillingUnit, configured: false };
const current = shallowRef(initial);
export const billingUnit = computed(() => current.value.unit);
export const unitsPerYuan = computed(() => current.value.unitsPerYuan);
export const rateConfigured = computed(() => current.value.configured);

export function applyBillingUnit(settings: unknown) {
  const result = unitState.safeParse(settings);
  current.value = result.success ? result.data : initial;
}
