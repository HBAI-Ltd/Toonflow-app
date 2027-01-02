import { WorldStateSchema, type WorldState } from "./types";
import { createDefaultVisualStyle } from "./storyTruth";

// ACT: v1→v2 惰性迁移。只补默认字段，不改旧字段值、不删除字段、不写盘；
// 同一输入重复迁移结果一致，非法输入直接抛错由调用方决定是否保留原文件。

export function migrateWorldState(raw: unknown): WorldState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("WORLD_STATE_MIGRATE_INVALID");
  }
  const copy = JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
  const version = typeof copy.version === "number" ? copy.version : 1;
  if (version >= 2) {
    return WorldStateSchema.parse(copy);
  }

  copy.version = 2;
  const space = (copy.space && typeof copy.space === "object" ? copy.space : {}) as Record<string, unknown>;
  const visual = (copy.visual && typeof copy.visual === "object" ? copy.visual : {}) as Record<string, unknown>;
  const narrative = (copy.narrative && typeof copy.narrative === "object" ? copy.narrative : {}) as Record<string, unknown>;

  copy.space = { ...space, shotCards: space.shotCards ?? {} };
  copy.visual = {
    ...visual,
    style: visual.style ?? createDefaultVisualStyle(),
    driftSignals: visual.driftSignals ?? [],
    editPlans: visual.editPlans ?? [],
    finalCuts: visual.finalCuts ?? [],
    qualityReports: visual.qualityReports ?? [],
    audioPlan: visual.audioPlan ?? [],
    packagingPlan: visual.packagingPlan ?? [],
    releasePlan: visual.releasePlan ?? [],
  };
  copy.narrative = { ...narrative, episodes: narrative.episodes ?? [] };

  return WorldStateSchema.parse(copy);
}