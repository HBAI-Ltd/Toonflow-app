import http from "@/lib/http";
import type { GateResult } from "@toonflow/world-state";

// ACT: 前端资产门控唯一入口。只渲染服务端判定，不在前端复制原因码规则。

export interface AssetGateClientInput {
  directory: string;
  mode: "lock" | "video";
  characterId?: string;
  hasModel?: boolean;
  budgetConfirmed?: boolean;
}

export async function evaluateAssetGate(input: AssetGateClientInput): Promise<GateResult> {
  return http<GateResult>({
    method: "POST",
    url: "/api/pipeline/assetGate",
    data: input,
  });
}