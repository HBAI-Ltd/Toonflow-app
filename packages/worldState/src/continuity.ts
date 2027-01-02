// ACT: 镜头连续性的固定原因码、单项判定与唯一聚合入口。纯函数，不读盘。
// 原因码顺序固定，新增只追加，不重排。

import type { EpisodePlan } from "./storyTruth";
import type { ShotCard } from "./shotCard";

export type ContinuityLevel = "info" | "warning" | "blocking";
export type ContinuityEntry = "storyboard" | "roleCenter" | "assetLibrary" | "settings";

export const continuityCodes = [
  "CONTINUITY_SHOT_INDEX_GAP",
  "CONTINUITY_DURATION_MISMATCH",
  "CONTINUITY_AXIS_CROSS",
  "CONTINUITY_SHOT_SIZE_JUMP",
  "CONTINUITY_MOVEMENT_REVERSE",
  "CONTINUITY_LIGHT_REVERSE",
  "CONTINUITY_PALETTE_MISSING",
  "FIRST_LAST_FRAME_MISMATCH",
  "CONTINUITY_CHARACTER_NOT_REFERENCED",
  "CONTINUITY_COSTUME_CHAIN",
  "CONTINUITY_MARK_PROGRESSION",
  "CONTINUITY_PROP_DISAPPEAR",
  "CONTINUITY_EPISODE_TIME_REVERSE",
] as const;
export type ContinuityCode = typeof continuityCodes[number];

export interface ContinuityIssue {
  code: ContinuityCode;
  level: ContinuityLevel;
  shotId: string;
  previousShotId?: string;
  /** 字段路径原文，如 axisSide / keyLightDirection / paletteRef */
  field: string;
  expected: string | number;
  actual: string | number;
  reason?: string;
  suggestedAction: string;
  entry: ContinuityEntry;
}

export interface ContinuityThresholds {
  /** 时长容差比例，默认 ±10% */
  durationToleranceRatio: number;
  /** 时长容差秒数，默认 ±0.5s；与比例取宽 */
  durationToleranceSeconds: number;
  /** 允许的景别跳级数，默认 2 */
  shotSizeJumpAllow: number;
  enabled: boolean;
}

/** AQ-02 默认-待确认：阈值未确认时仍可只读报告，不阻断下游。 */
export const defaultContinuityThresholds: ContinuityThresholds = {
  durationToleranceRatio: 0.1,
  durationToleranceSeconds: 0.5,
  shotSizeJumpAllow: 2,
  enabled: true,
};

const shotSizeOrder = ["远景", "全景", "中景", "近景", "特写", "大特写"];

function groupByScene(shots: ShotCard[]): ShotCard[][] {
  const byScene = new Map<string, ShotCard[]>();
  for (const shot of shots) {
    const list = byScene.get(shot.sceneId) ?? [];
    list.push(shot);
    byScene.set(shot.sceneId, list);
  }
  return [...byScene.values()].map(list => [...list].sort((left, right) => left.shotIndex - right.shotIndex));
}

function adjacentPairs(shots: ShotCard[]): [ShotCard, ShotCard][] {
  const pairs: [ShotCard, ShotCard][] = [];
  for (const ordered of groupByScene(shots)) {
    for (let index = 1; index < ordered.length; index += 1) {
      pairs.push([ordered[index - 1], ordered[index]]);
    }
  }
  return pairs;
}

export function checkAxisSide(shots: ShotCard[]): ContinuityIssue[] {
  return adjacentPairs(shots)
    .filter(([previous, current]) => previous.axisSide && current.axisSide && previous.axisSide !== current.axisSide)
    .map(([previous, current]) => ({
      code: "CONTINUITY_AXIS_CROSS" as const,
      level: "warning" as const,
      shotId: current.shotId,
      previousShotId: previous.shotId,
      field: "axisSide",
      expected: previous.axisSide,
      actual: current.axisSide,
      suggestedAction: "确认是否越轴；越轴需写 continuityNote",
      entry: "storyboard" as const,
    }));
}

export function checkShotSizeJump(
  shots: ShotCard[],
  thresholds: ContinuityThresholds = defaultContinuityThresholds,
): ContinuityIssue[] {
  return adjacentPairs(shots)
    .filter(([previous, current]) => {
      const previousIndex = shotSizeOrder.indexOf(previous.shotSize);
      const currentIndex = shotSizeOrder.indexOf(current.shotSize);
      return previousIndex >= 0 && currentIndex >= 0
        && Math.abs(currentIndex - previousIndex) > thresholds.shotSizeJumpAllow;
    })
    .map(([previous, current]) => ({
      code: "CONTINUITY_SHOT_SIZE_JUMP" as const,
      level: "warning" as const,
      shotId: current.shotId,
      previousShotId: previous.shotId,
      field: "shotSize",
      expected: previous.shotSize,
      actual: current.shotSize,
      suggestedAction: "补过渡镜或确认景别跳变",
      entry: "storyboard" as const,
    }));
}

export function checkMovementDirection(shots: ShotCard[]): ContinuityIssue[] {
  return adjacentPairs(shots)
    .filter(([previous, current]) =>
      (previous.movementDirection === "左→右" && current.movementDirection === "右→左")
      || (previous.movementDirection === "右→左" && current.movementDirection === "左→右"))
    .map(([previous, current]) => ({
      code: "CONTINUITY_MOVEMENT_REVERSE" as const,
      level: "warning" as const,
      shotId: current.shotId,
      previousShotId: previous.shotId,
      field: "movementDirection",
      expected: previous.movementDirection,
      actual: current.movementDirection,
      suggestedAction: "确认运动方向是否打断视线",
      entry: "storyboard" as const,
    }));
}

export function checkLightDirection(shots: ShotCard[]): ContinuityIssue[] {
  return adjacentPairs(shots)
    .filter(([previous, current]) =>
      (previous.keyLightDirection === "顶光" && current.keyLightDirection === "底光")
      || (previous.keyLightDirection === "底光" && current.keyLightDirection === "顶光"))
    .map(([previous, current]) => ({
      code: "CONTINUITY_LIGHT_REVERSE" as const,
      level: "warning" as const,
      shotId: current.shotId,
      previousShotId: previous.shotId,
      field: "keyLightDirection",
      expected: previous.keyLightDirection,
      actual: current.keyLightDirection,
      suggestedAction: "统一主光方向或说明光源变化",
      entry: "storyboard" as const,
    }));
}

export function checkTransitionMatch(shots: ShotCard[]): ContinuityIssue[] {
  return adjacentPairs(shots)
    .filter(([previous, current]) =>
      !!previous.transitionOut && !!previous.lastFrameRef && !!current.firstFrameRef
      && previous.lastFrameRef !== current.firstFrameRef)
    .map(([previous, current]) => ({
      code: "FIRST_LAST_FRAME_MISMATCH" as const,
      level: "warning" as const,
      shotId: current.shotId,
      previousShotId: previous.shotId,
      field: "firstFrameRef",
      expected: previous.lastFrameRef ?? "",
      actual: current.firstFrameRef ?? "",
      suggestedAction: "对齐首尾帧锚点后重做转场",
      entry: "storyboard" as const,
    }));
}

export function checkPropTimeline(shots: ShotCard[]): ContinuityIssue[] {
  const issues: ContinuityIssue[] = [];
  for (const [previous, current] of adjacentPairs(shots)) {
    const previousProps = previous.props as Record<string, unknown>[];
    const currentProps = current.props as Record<string, unknown>[];
    for (const prop of previousProps) {
      const id = typeof prop.id === "string" ? prop.id : "";
      if (!id || prop.state === "gone" || prop.state === "已消失") continue;
      const stillThere = currentProps.some(item => typeof item.id === "string" && item.id === id);
      if (stillThere) continue;
      issues.push({
        code: "CONTINUITY_PROP_DISAPPEAR",
        level: "info",
        shotId: current.shotId,
        previousShotId: previous.shotId,
        field: "props",
        expected: id,
        actual: "",
        suggestedAction: "补道具去向或标状态 gone",
        entry: "storyboard",
      });
    }
  }
  return issues;
}

export interface SequenceShot {
  shotId: string;
  episodeIndex?: number;
  shotIndex: number;
  durationSeconds: number;
  startMs?: number;
}

/** 镜号连续、时间单调、时长合计与集时长偏差。 */
export function checkShotSequence(
  shots: SequenceShot[],
  episodeDurationSeconds: number,
  thresholds: ContinuityThresholds = defaultContinuityThresholds,
): ContinuityIssue[] {
  const issues: ContinuityIssue[] = [];
  if (!thresholds.enabled) return issues;
  const episodes = new Map<number, SequenceShot[]>();
  for (const shot of shots) {
    const key = shot.episodeIndex ?? 0;
    const list = episodes.get(key) ?? [];
    list.push(shot);
    episodes.set(key, list);
  }
  for (const list of episodes.values()) {
    const ordered = [...list].sort((left, right) => left.shotIndex - right.shotIndex);
    for (let index = 1; index < ordered.length; index += 1) {
      const previous = ordered[index - 1];
      const current = ordered[index];
      if (current.shotIndex !== previous.shotIndex + 1) {
        issues.push({
          code: "CONTINUITY_SHOT_INDEX_GAP",
          level: "blocking",
          shotId: current.shotId,
          previousShotId: previous.shotId,
          field: "shotIndex",
          expected: previous.shotIndex + 1,
          actual: current.shotIndex,
          suggestedAction: "补齐或重排镜号",
          entry: "storyboard",
        });
      }
      if (typeof previous.startMs === "number" && typeof current.startMs === "number"
        && current.startMs < previous.startMs) {
        issues.push({
          code: "CONTINUITY_EPISODE_TIME_REVERSE",
          level: "blocking",
          shotId: current.shotId,
          previousShotId: previous.shotId,
          field: "startMs",
          expected: previous.startMs,
          actual: current.startMs,
          suggestedAction: "修正镜头起始时间",
          entry: "storyboard",
        });
      }
    }
    if (episodeDurationSeconds > 0 && ordered.length) {
      const total = ordered.reduce((sum, shot) => sum + shot.durationSeconds, 0);
      const tolerance = Math.max(
        episodeDurationSeconds * thresholds.durationToleranceRatio,
        thresholds.durationToleranceSeconds,
      );
      if (Math.abs(total - episodeDurationSeconds) > tolerance) {
        issues.push({
          code: "CONTINUITY_DURATION_MISMATCH",
          level: "warning",
          shotId: ordered[ordered.length - 1].shotId,
          field: "durationSeconds",
          expected: episodeDurationSeconds,
          actual: total,
          suggestedAction: "调整镜头时长或确认集时长",
          entry: "storyboard",
        });
      }
    }
  }
  return issues;
}

/** 跨集时间不可逆：openingHook/microHooks/reversals 的秒点必须单调。 */
export function checkEpisodeTimeline(episodes: EpisodePlan[]): ContinuityIssue[] {
  const issues: ContinuityIssue[] = [];
  for (const episode of episodes) {
    const points = [
      { second: episode.openingHook.secondFrom, field: "openingHook.secondFrom" },
      ...episode.microHooks.map(hook => ({ second: hook.atSecond, field: "microHooks.atSecond" })),
      ...episode.reversals.map(reversal => ({ second: reversal.atSecond, field: "reversals.atSecond" })),
    ];
    for (let index = 1; index < points.length; index += 1) {
      if (points[index].second < points[index - 1].second) {
        issues.push({
          code: "CONTINUITY_EPISODE_TIME_REVERSE",
          level: "blocking",
          shotId: `episode:${episode.episodeIndex}`,
          field: points[index].field,
          expected: points[index - 1].second,
          actual: points[index].second,
          suggestedAction: "修正集内钩子/反转秒点顺序",
          entry: "storyboard",
        });
      }
    }
  }
  return issues;
}

export interface ShotContinuityInput {
  shots: ShotCard[];
  episodeDurationSeconds?: number;
  thresholds?: ContinuityThresholds;
}

/** C2.5 唯一聚合入口：七项判定按固定顺序合并。 */
export function evaluateShotContinuity(input: ShotContinuityInput): ContinuityIssue[] {
  const thresholds = input.thresholds ?? defaultContinuityThresholds;
  if (!thresholds.enabled) return [];
  return [
    ...checkShotSequence(
      input.shots.map(shot => ({
        shotId: shot.shotId,
        episodeIndex: shot.episodeIndex,
        shotIndex: shot.shotIndex,
        durationSeconds: shot.durationSeconds,
      })),
      input.episodeDurationSeconds ?? 0,
      thresholds,
    ),
    ...checkAxisSide(input.shots),
    ...checkShotSizeJump(input.shots, thresholds),
    ...checkMovementDirection(input.shots),
    ...checkLightDirection(input.shots),
    ...checkTransitionMatch(input.shots),
    ...checkPropTimeline(input.shots),
  ];
}