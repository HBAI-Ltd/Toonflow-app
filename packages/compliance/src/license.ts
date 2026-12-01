import type { LicenseScope, LicenseCheckResult, LicenseWindowRisk } from "./types";

// ACT: 授权链范围匹配 —— 集合包含判断 + 期限窗口判断 + 必填字段校验。
// 对齐 techPlan 8.5，但期限不足仅标记窗口期风险、不阻断（spec 5.9.1.2 用"标记"，与范围不覆盖的"阻断"区分）。
// windowRisk 用数组报告所有期限不足的已覆盖出口，而非 techPlan 类型的单个对象。

const requiredLicenseFields = ["licenseId", "validFrom", "validTo", "coveredOutlets"] as const;

/**
 * 授权链范围匹配。
 * @param license 授权书范围
 * @param outlets 目标出口代码列表
 * @param plannedUntil 计划上线需要覆盖到的截止时间点（ms）
 */
export function checkLicenseScope(license: LicenseScope, outlets: string[], plannedUntil: number): LicenseCheckResult {
  const covered = Array.isArray(license.coveredOutlets) ? license.coveredOutlets : [];

  // 1) 必填字段完整性
  const missingFields = requiredLicenseFields.filter(f => {
    const v = license[f];
    return v === undefined || v === null || (v as unknown) === "";
  });

  // 2) 范围匹配：目标出口未被覆盖即阻断
  const blockedOutlets = outlets.filter(o => !covered.includes(o));

  // 3) 期限窗口：仅对未阻断的出口，授权截止早于计划上线则标记窗口期风险
  const windowRisk: LicenseWindowRisk[] = outlets
    .filter(o => !blockedOutlets.includes(o))
    .filter(o => typeof license.validTo === "number" && license.validTo < plannedUntil)
    .map(o => ({ outlet: o, requiredUntil: plannedUntil, validTo: license.validTo }));

  const pass = blockedOutlets.length === 0 && missingFields.length === 0;
  return { pass, blockedOutlets, windowRisk, missingFields };
}
