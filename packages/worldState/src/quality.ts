import type { WorldState } from "./types";
import { findStaleForeshadowing } from "./consistency";
import type { EpisodePlan } from "./storyTruth";
import type { ShotCard } from "./shotCard";

// ACT: 四维品控是纯本地、确定性的结构检查，不调用模型，保证单镜评分远低于 5 秒。
// 审美维度只检查分镜文本中明确写出的景别、运镜和正反打依据，不假装理解画面。

export interface QualityDimension {
  score: number;
  issues: string[];
}

export interface QualityReport {
  shotId: string;
  space: QualityDimension;
  visual: QualityDimension;
  narrative: QualityDimension;
  aesthetic: QualityDimension;
  level: "green" | "yellow" | "red";
  coveredBy?: { reason: string; by: string; at: number };
  ranAt: number;
}

export interface QualityEvalInput {
  shotId: string;
  state: WorldState;
  sceneId: string;
  shotIndex: number;
  /** 未传时取首次出现在该场景的角色 */
  characterIds?: string[];
  /** 分镜文本，用于禁止变化清单与景别/运镜检查 */
  description?: string;
}

export const qualityThresholds = { green: 80, yellow: 60 };

function clampScore(score: number): number {
  return Math.max(0, Math.min(100, Math.round(score)));
}

function dimension(score: number, issues: string[]): QualityDimension {
  return { score: clampScore(score), issues };
}

function hasPreviousShot(input: QualityEvalInput): boolean {
  return input.state.space.timeline.some(item =>
    item.sceneId === input.sceneId && item.shotIndex === input.shotIndex - 1,
  );
}

function characterIdsForShot(input: QualityEvalInput): string[] {
  if (input.characterIds) return input.characterIds;
  return Object.values(input.state.space.characters)
    .filter(character => character.firstSceneId === input.sceneId)
    .map(character => character.id);
}

function scoreSpaceConsistency(input: QualityEvalInput): QualityDimension {
  const scene = input.state.space.scenes[input.sceneId];
  if (!scene) return dimension(0, [`场景 ${input.sceneId} 未建立三维坐标系`]);

  let score = 100;
  const issues: string[] = [];
  if (input.shotIndex > 1 && !hasPreviousShot(input)) {
    score -= 30;
    issues.push("缺少上一镜时间轴记录，无法核对空间状态继承");
  }

  for (const id of characterIdsForShot(input)) {
    const character = input.state.space.characters[id];
    if (!character) {
      score -= 30;
      issues.push(`角色 ${id} 缺少空间站位记录`);
      continue;
    }
    const { position } = character;
    const { min, max } = scene.bounds;
    const outside = position.x < min.x || position.x > max.x
      || position.y < min.y || position.y > max.y
      || position.z < min.z || position.z > max.z;
    if (outside) {
      score -= 20;
      issues.push(`角色“${character.name}”站位超出场景边界`);
    }
  }
  return dimension(score, issues);
}

function scoreVisualConsistency(input: QualityEvalInput): QualityDimension {
  let score = 100;
  const issues: string[] = [];
  for (const id of characterIdsForShot(input)) {
    const character = input.state.visual.characters[id];
    if (!character) {
      score -= 30;
      issues.push(`角色 ${id} 缺少视觉层记录`);
      continue;
    }
    if (!character.frozen) {
      score -= 15;
      issues.push(`角色“${character.name}”尚未冻结视觉基线`);
    } else if (character.anchorAssets.length === 0) {
      score -= 25;
      issues.push(`角色“${character.name}”已冻结但没有锚定资产`);
    }
    if (character.referenceImages.length === 0) {
      score -= 10;
      issues.push(`角色“${character.name}”缺少多角度定妆参考图`);
    }
  }
  return dimension(score, issues);
}

function scoreNarrativeDrift(input: QualityEvalInput): QualityDimension {
  let score = 100;
  const issues: string[] = [];
  for (const item of findStaleForeshadowing(input.state)) {
    score -= 10;
    issues.push(`伏笔“${item.description}”悬置超阈值，存在叙事回收风险`);
  }

  // ACT: 禁止变化只做明确子串匹配；语义级漂移需要后续接入审查 Agent，此处不做猜测。
  const description = input.description?.trim() ?? "";
  if (description) {
    for (const forbidden of input.state.narrative.storyBible.forbiddenChanges) {
      const keyword = forbidden.trim();
      if (keyword && description.includes(keyword)) {
        score -= 30;
        issues.push(`分镜描述触及禁止变化清单：“${keyword}”`);
      }
    }
  }
  return dimension(score, issues);
}

function scoreAesthetic(input: QualityEvalInput): QualityDimension {
  const description = input.description?.trim() ?? "";
  if (!description) return dimension(70, ["缺少分镜描述，无法核对景别、运镜与构图依据"]);

  let score = 100;
  const issues: string[] = [];
  if (!/远景|全景|中景|近景|特写/.test(description)) {
    score -= 15;
    issues.push("未标明景别，无法核对主体占比与三分法构图");
  }
  if (!/固定|推|拉|摇|移|跟/.test(description)) {
    score -= 10;
    issues.push("未标明运镜方式，镜头调度依据不完整");
  }
  if (description.includes("反打") && !hasPreviousShot(input)) {
    score -= 20;
    issues.push("反打镜头缺少上一镜，无法核对正反打轴线");
  }
  return dimension(score, issues);
}

export function evaluateShotQuality(input: QualityEvalInput): QualityReport {
  const space = scoreSpaceConsistency(input);
  const visual = scoreVisualConsistency(input);
  const narrative = scoreNarrativeDrift(input);
  const aesthetic = scoreAesthetic(input);
  // ACT: 四维等权平均，避免未评审的隐藏权重；后续如需权重应由产品配置驱动。
  const total = (space.score + visual.score + narrative.score + aesthetic.score) / 4;
  return {
    shotId: input.shotId,
    space,
    visual,
    narrative,
    aesthetic,
    level: total >= qualityThresholds.green ? "green" : total >= qualityThresholds.yellow ? "yellow" : "red",
    ranAt: Date.now(),
  };
}

/** 人工覆盖只追加审计信息，保留原评分与等级供复盘。 */
export function applyQualityOverride(report: QualityReport, reason: string, by: string): QualityReport {
  if (!reason.trim()) throw new Error("人工覆盖必须填写原因");
  if (!by.trim()) throw new Error("人工覆盖必须记录操作人");
  return { ...report, coveredBy: { reason: reason.trim(), by: by.trim(), at: Date.now() } };
}
export type EpisodeQualityCode =
  | "EPISODE_HOOK_MISSING"
  | "EPISODE_MICRO_HOOK_GAP"
  | "EPISODE_REVERSAL_SHORT"
  | "EPISODE_CURVE_JUMP"
  | "EPISODE_DIALOGUE_MISMATCH";

export interface EpisodeQualityIssue {
  code: EpisodeQualityCode;
  level: "red" | "yellow";
  episodeIndex: number;
  field: string;
  reason?: string;
}

export interface EpisodeQualityThresholds {
  reversalCount: number;
  microHookSeconds: number;
  enabled: boolean;
}

/** AQ-02 默认-待确认：关闭时只输出报告，不判红黄、不阻断。 */
export const defaultEpisodeQualityThresholds: EpisodeQualityThresholds = {
  reversalCount: 2,
  microHookSeconds: 10,
  enabled: true,
};

/** 剧集品质五项结构判定：只读 EpisodePlan/ShotCard 字段，不读产物文本。 */
export function evaluateEpisodeQuality(
  episodes: EpisodePlan[],
  shots: ShotCard[],
  thresholds: EpisodeQualityThresholds = defaultEpisodeQualityThresholds,
): EpisodeQualityIssue[] {
  const issues: EpisodeQualityIssue[] = [];
  if (!thresholds.enabled) return issues;
  for (const episode of episodes) {
    const base = { episodeIndex: episode.episodeIndex };
    if (!episode.openingHook.conflict.trim() || !episode.openingHook.visualFocus.trim()) {
      issues.push({ ...base, code: "EPISODE_HOOK_MISSING", level: "red", field: "openingHook" });
    }

    const hooks = [...episode.microHooks].sort((left, right) => left.atSecond - right.atSecond);
    for (let index = 1; index < hooks.length; index += 1) {
      const gap = hooks[index].atSecond - hooks[index - 1].atSecond;
      if (gap > thresholds.microHookSeconds && !hooks[index].note.trim()) {
        issues.push({ ...base, code: "EPISODE_MICRO_HOOK_GAP", level: "yellow", field: "microHooks" });
        break;
      }
    }

    if (episode.reversals.length < thresholds.reversalCount) {
      issues.push({ ...base, code: "EPISODE_REVERSAL_SHORT", level: "yellow", field: "reversals" });
    }

    const curve = [...episode.emotionalCurve].sort((left, right) => left.fromSecond - right.fromSecond);
    if (curve.length > 0 && curve[0].fromSecond > 3) {
      issues.push({ ...base, code: "EPISODE_CURVE_JUMP", level: "yellow", field: "emotionalCurve" });
    } else {
      for (let index = 1; index < curve.length; index += 1) {
        const continuous = curve[index].fromSecond === curve[index - 1].toSecond;
        if (!continuous && !curve[index].reason?.trim()) {
          issues.push({ ...base, code: "EPISODE_CURVE_JUMP", level: "yellow", field: "emotionalCurve" });
          break;
        }
      }
    }

    const dialogueConflict = shots
      .filter(shot => shot.episodeIndex === episode.episodeIndex)
      .some(shot => !!shot.dialogue?.trim()
        && !shot.performanceNote?.trim()
        && (shot.shotSize === "远景" || shot.shotSize === "全景")
        && !shot.continuityNote?.trim());
    if (dialogueConflict) {
      issues.push({ ...base, code: "EPISODE_DIALOGUE_MISMATCH", level: "yellow", field: "dialogue" });
    }
  }
  return issues;
}
