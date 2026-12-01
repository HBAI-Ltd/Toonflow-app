import type { ModelTier, RouteComplexity, RouteQuality } from "./types";

export interface RoutingPolicy {
  failUpgradeThreshold: number;
  /** 所属可编辑表面版本，未接入版本历史时省略 */
  version?: number;
}

export interface ModelRoute {
  tier: ModelTier;
  reason: string;
  complexity: RouteComplexity;
  quality: RouteQuality;
  failCount: number;
  surfaceVersion?: number;
}

export const defaultRoutingPolicy: RoutingPolicy = { failUpgradeThreshold: 2 };

/** 复杂度 × 画质二维矩阵；连续失败达到阈值后无条件升高能力档。 */
export function routeModel(
  complexity: RouteComplexity,
  quality: RouteQuality,
  failCount: number,
  policy: RoutingPolicy = defaultRoutingPolicy,
): ModelRoute {
  const threshold = Math.max(1, policy.failUpgradeThreshold);
  const upgraded = failCount >= threshold;
  const tier: ModelTier = upgraded || quality === "4k" || complexity === "high" ? "high" : "cost";
  const reason = upgraded ? `连续 ${failCount} 次未通过，达到阈值 ${threshold}，强制升高能力档`
    : quality === "4k" ? "4K 直出要求高能力档"
    : complexity === "high" ? "复杂动线或特效走高能力档"
    : "标准画质、低复杂度走性价比档";
  return { tier, reason, complexity, quality, failCount, surfaceVersion: policy.version };
}
