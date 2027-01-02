import { checkLicenseScope } from "./license";
import { antiCollisionScan } from "./antiCollision";
import { checkAigcMarkFive, aigcFiveLabels } from "./aigc";
import { validateC2paAssertions, c2paAssertionLabels } from "./c2paAssertions";
import { selfCheckSeven } from "./selfCheck";
import { validateFiling } from "./filing";
import type { ScanInput } from "./antiCollision";
import type {
  AigcFiveInput, AigcFiveResult, AigcIdentity, C2paAssertionInput, C2paAssertionsResult, FilingInput, FilingResult,
  LicenseScope, LicenseCheckResult, AntiCollisionReport, SelfCheckItem, SelfCheckResult,
} from "./types";

// ACT: 三道关卡刚性门禁（spec 5.9.1.1）。授权链范围匹配 + 商标/IP/肖像防撞筛查 + AIGC 标识强制嵌入，
// 任一阻断即 pass=false，发布路径不得绕过。本函数为纯逻辑（除防撞异步），不含 native，可安全进主入口。
// 形式性校验自动执行；实质性事项（授权法律效力、肖像授权、价值观）只检测建议、不自动修正（spec 5.9.1.5）。

export type ComplianceBlockCode = "LICENSE_MISSING" | "IP_RISK_HIT" | "AIGC_IDENTITY_MISSING";

export interface ComplianceGateBlock {
  code: ComplianceBlockCode;
  reason: string;
  detail?: unknown;
}

export interface ComplianceGateInput {
  /** 目标出口代码 */
  outlets: string[];
  /** 计划上线需要覆盖到的截止时间点 ms */
  plannedUntil: number;
  /** 授权书（改编类必填） */
  license?: LicenseScope;
  /** 是否改编类（需授权书） */
  licenseRequired?: boolean;
  /** 防撞筛查输入 */
  scanInput: ScanInput;
  /** AIGC 身份 */
  identity: AigcIdentity;
  /** 显式水印已注入 */
  watermarked: boolean;
  /** C2PA manifest 已真签名嵌入 */
  c2paEmbedded: boolean;
  /** 7 项自检（可选） */
  selfCheck?: SelfCheckItem[];
  /** AIGC 五项标记 */
  aigcFive?: AigcFiveInput;
  /** C2PA 三断言 */
  c2paAssertions?: C2paAssertionInput;
  /** 备案材料 */
  filing?: FilingInput;
}

export interface ComplianceGateResult {
  pass: boolean;
  blocks: ComplianceGateBlock[];
  warnings: string[];
  license?: LicenseCheckResult;
  collision: AntiCollisionReport;
  selfCheck?: SelfCheckResult;
  aigcFive?: AigcFiveResult;
  c2paAssertions?: C2paAssertionsResult;
  filing?: FilingResult;
  /** 责任提示（spec 5.9.1.7：预检通过≠平台过审） */
  disclaimer: string;
}

export const complianceDisclaimer = "合规预检通过≠平台过审，发布责任主体为发布者与版权方";

export async function runComplianceGate(input: ComplianceGateInput): Promise<ComplianceGateResult> {
  const blocks: ComplianceGateBlock[] = [];
  const warnings: string[] = [];

  // 关卡 1：授权链范围匹配
  let licenseResult: LicenseCheckResult | undefined;
  if (input.licenseRequired && !input.license) {
    blocks.push({ code: "LICENSE_MISSING", reason: "改编类作品缺少授权书" });
  } else if (input.license) {
    licenseResult = checkLicenseScope(input.license, input.outlets, input.plannedUntil);
    if (licenseResult.missingFields.length > 0) {
      blocks.push({ code: "LICENSE_MISSING", reason: `授权书缺失字段：${licenseResult.missingFields.join("、")}`, detail: licenseResult.missingFields });
    }
    if (licenseResult.blockedOutlets.length > 0) {
      blocks.push({ code: "LICENSE_MISSING", reason: `授权范围未覆盖出口：${licenseResult.blockedOutlets.join("、")}`, detail: licenseResult.blockedOutlets });
    }
    for (const w of licenseResult.windowRisk) {
      warnings.push(`窗口期风险：出口 ${w.outlet} 授权截止 ${new Date(w.validTo).toISOString().slice(0, 10)} 早于计划上线 ${new Date(w.requiredUntil).toISOString().slice(0, 10)}`);
    }
  }

  // 关卡 2：商标 / IP / 肖像防撞筛查（超阈值只标记阻断，不自动替换）
  const collision = await antiCollisionScan(input.scanInput);
  for (const hit of collision.hits) {
    if (hit.severity === "block") blocks.push({ code: "IP_RISK_HIT", reason: hit.reason, detail: hit });
    else warnings.push(`防撞提醒：${hit.reason}（score=${hit.score}）`);
  }

  // 关卡 3：AIGC 标识强制嵌入（显式水印 + C2PA manifest）
  const missingIdentity: string[] = [];
  if (!input.watermarked) missingIdentity.push("显式水印");
  if (!input.c2paEmbedded) missingIdentity.push("C2PA manifest");
  if (missingIdentity.length > 0) {
    blocks.push({ code: "AIGC_IDENTITY_MISSING", reason: `成片未注入 AIGC 标识：${missingIdentity.join("、")}`, detail: missingIdentity });
  }

  const selfCheck = input.selfCheck ? selfCheckSeven(input.selfCheck) : undefined;
  const aigcFive = input.aigcFive ? checkAigcMarkFive(input.aigcFive) : undefined;
  const c2paAssertions = input.c2paAssertions ? validateC2paAssertions(input.c2paAssertions) : undefined;
  const filing = input.filing ? validateFiling(input.filing) : undefined;

  return {
    pass: blocks.length === 0, blocks, warnings, license: licenseResult, collision, disclaimer: complianceDisclaimer,
    selfCheck, aigcFive, c2paAssertions, filing,
  };
}

/** 汇总自检、AIGC、C2PA 与备案；任一未过一次性列出全部原因，不短路、不提供跳过参数。 */
export function assertPublishAllowed(input: ComplianceGateInput): void {
  const reasons: string[] = [];
  if (input.selfCheck) {
    const result = selfCheckSeven(input.selfCheck);
    if (!result.pass) reasons.push(`自检未完成：${result.todo.join("、")}`);
  }
  if (input.aigcFive) {
    const result = checkAigcMarkFive(input.aigcFive);
    if (!result.pass) reasons.push(`AIGC 标识未满足：${result.unmet.map(key => aigcFiveLabels[key]).join("、")}`);
  }
  if (input.c2paAssertions) {
    const result = validateC2paAssertions(input.c2paAssertions);
    if (!result.pass) reasons.push(`C2PA 断言缺失：${result.missing.map(key => c2paAssertionLabels[key]).join("、")}`);
  }
  if (input.filing) {
    const result = validateFiling(input.filing);
    if (!result.pass) reasons.push(`备案未通过：${result.blocks.join("、")}`);
  }
  if (reasons.length > 0) {
    throw Object.assign(new Error(`发布被阻断：${reasons.join("；")}`), { code: "PUBLISH_BLOCKED", status: 409, reasons });
  }
}

