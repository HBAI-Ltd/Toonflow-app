import type { QualityReport } from "@toonflow/world-state";
import type { ModelRoute } from "./routing";

// ACT: M2 只真实写入品控覆盖记录；decisions / reworks / assetCalls 先建立稳定档案结构，
// 由后续生成、返工与资产调用链路追加，不在本阶段伪造记录。

export interface ProductionOverride {
  item: string;
  reason: string;
  at: number;
  by: string;
  /** 覆盖后的完整报告，四维原评分与等级仍保留在其中 */
  report: QualityReport;
}

export interface ProductionArchive {
  toonflowProductionArchive: true;
  version: 1;
  projectId: string;
  decisions: { shotId: string; modelId: string; prompt: string; params: Record<string, unknown>; tier: string; elapsedMs: number; cost: number; failureReason?: string }[];
  reworks: { shotId: string; failureType: string; strategy: string; finalPassRate: number }[];
  assetCalls: { assetId: string; shotId: string; at: number; outlet: "domestic" | "overseas" }[];
  overrides: ProductionOverride[];
  /** M3 起追加；旧档案没有该字段时保持兼容 */
  failures?: { taskId: string; attempt: string; reason: string; at: number }[];
  /** M3 模型路由历史，保留矩阵输入、档位与原因 */
  routes?: { taskId: string; attempt: string; route: ModelRoute; at: number }[];
}

export function createProductionArchive(projectId: string): ProductionArchive {
  return {
    toonflowProductionArchive: true,
    version: 1,
    projectId,
    decisions: [],
    reworks: [],
    assetCalls: [],
    overrides: [],
  };
}

export function isProductionArchive(value: unknown): value is ProductionArchive {
  if (!value || typeof value !== "object") return false;
  const archive = value as Partial<ProductionArchive>;
  return archive.toonflowProductionArchive === true && archive.version === 1
    && typeof archive.projectId === "string"
    && Array.isArray(archive.decisions) && Array.isArray(archive.reworks)
    && Array.isArray(archive.assetCalls) && Array.isArray(archive.overrides);
}

export function recordFailure(archive: ProductionArchive, taskId: string, attempt: string, reason: string): ProductionArchive {
  return {
    ...archive,
    failures: [...archive.failures ?? [], { taskId, attempt, reason, at: Date.now() }],
  };
}

export function recordRoute(archive: ProductionArchive, taskId: string, attempt: string, route: ModelRoute): ProductionArchive {
  return { ...archive, routes: [...archive.routes ?? [], { taskId, attempt, route, at: Date.now() }] };
}

export function recordQualityOverride(archive: ProductionArchive, report: QualityReport): ProductionArchive {
  if (!report.coveredBy) throw new Error("品控报告尚未人工覆盖，无法入档");
  return {
    ...archive,
    overrides: [...archive.overrides, {
      item: report.shotId,
      reason: report.coveredBy.reason,
      at: report.coveredBy.at,
      by: report.coveredBy.by,
      report,
    }],
  };
}
