import type { Foreshadowing, WorldState } from "./types";

// ACT: 跨文件一致性检查管线。输出红（阻断生成）/黄（警告但放行）/绿。
// 当前版本只做静态引用检查；后续接 TrumanMap 场景文件和 Canvas 画布节点后可以加动态校验。

export type ConsistencyLevel = "green" | "yellow" | "red";

export interface ConsistencyIssue {
  level: ConsistencyLevel;
  layer: "space" | "visual" | "narrative";
  code: string;
  message: string;
}

export const foreshadowingStaleEpisodes = 3;

/**
 * 找出已埋设超过阈值且未回收的伏笔。
 * currentEpisode 未传时使用最大埋设集数，代表当前已推进到的最新一集。
 */
export function findStaleForeshadowing(
  state: WorldState,
  thresholdEpisodes = foreshadowingStaleEpisodes,
  currentEpisode?: number,
): Foreshadowing[] {
  const threshold = Math.max(1, Math.floor(thresholdEpisodes));
  const episode = currentEpisode ?? Math.max(0, ...state.narrative.foreshadowing.map(item => item.plantedEpisode));
  return state.narrative.foreshadowing.filter(item => {
    if (item.status !== "planted" && item.status !== "developing") return false;
    if (episode - item.plantedEpisode < threshold) return false;
    return item.plannedPayoffEpisode == null || episode > item.plannedPayoffEpisode;
  });
}

export function checkWorldState(state: WorldState, options?: { foreshadowingStaleEpisodes?: number }): ConsistencyIssue[] {
  const issues: ConsistencyIssue[] = [];

  // 空间层：时间轴不能引用尚未建立坐标系的场景
  for (const item of state.space.timeline) {
    if (!state.space.scenes[item.sceneId]) {
      issues.push({
        level: "red",
        layer: "space",
        code: "SPACE_NOT_INITIALIZED",
        message: `第 ${item.shotIndex} 镜引用的场景 ${item.sceneId} 尚未建立三维坐标系`,
      });
    }
  }

  // 空间层：角色引用的场景是否存在
  for (const char of Object.values(state.space.characters)) {
    const c = char as NonNullable<typeof char>;
    if (!state.space.scenes[c.firstSceneId]) {
      issues.push({ level: "red", layer: "space", code: "SPACE_SCENE_MISSING",
        message: `角色 "${c.name}" 的首次场景 ${c.firstSceneId} 不存在` });
    }
  }

  // 视觉层：冻结角色是否缺少锚定资产
  for (const char of Object.values(state.visual.characters)) {
    const c = char as NonNullable<typeof char>;
    if (c.frozen && c.anchorAssets.length === 0) {
      issues.push({ level: "yellow", layer: "visual", code: "VISUAL_FROZEN_NO_ANCHOR",
        message: `角色 "${c.name}" 已冻结但没有任何锚定资产（LoRA/FaceID/音色）` });
    }
    if (!state.space.characters[c.id]) {
      issues.push({ level: "yellow", layer: "visual", code: "VISUAL_ORPHAN",
        message: `视觉角色 "${c.name}" 在空间层找不到对应角色记录` });
    }
  }

  // 叙事层：按集数阈值预警悬置伏笔
  const staleThreshold = options?.foreshadowingStaleEpisodes ?? foreshadowingStaleEpisodes;
  for (const foreshadow of findStaleForeshadowing(state, staleThreshold)) {
    issues.push({
      level: "yellow",
      layer: "narrative",
      code: "NARRATIVE_FORESHADOW_OVERDUE",
      message: `伏笔 "${foreshadow.description.slice(0, 30)}" 已埋设超过 ${staleThreshold} 集且未按计划回收`,
    });
  }

  // 叙事层：悬置超过 30 天的伏笔预警
  const thirtyDays = 30 * 24 * 60 * 60 * 1000;
  for (const foreshadow of state.narrative.foreshadowing) {
    if (foreshadow.status === "planted" && foreshadow.staleSince
      && Date.now() - foreshadow.staleSince > thirtyDays) {
      issues.push({
        level: "yellow",
        layer: "narrative",
        code: "NARRATIVE_FORESHADOW_STALE",
        message: `伏笔 "${foreshadow.description.slice(0, 30)}..." 已悬置超过 30 天`,
      });
    }
  }

  // 叙事层：角色弧光进度与视觉冻结不一致
  for (const [charId, arc] of Object.entries(state.narrative.storyBible.characterArcs)) {
    const a = arc as NonNullable<typeof arc>;
    if (a.currentProgress >= 100 && !state.visual.characters[charId]?.frozen) {
      issues.push({ level: "yellow", layer: "narrative", code: "NARRATIVE_ARC_DONE_NOT_FROZEN",
        message: `角色弧光已完成但视觉角色未冻结：${charId}` });
    }
  }

  return issues;
}

export class CrossFileRedError extends Error {
  readonly code = "CROSS_FILE_RED";
  readonly issues: ConsistencyIssue[];

  constructor(issues: ConsistencyIssue[]) {
    super(`跨文件一致性存在 ${issues.length} 项红灯：${issues.map(issue => issue.message).join("；")}`);
    this.name = "CrossFileRedError";
    this.issues = issues;
  }
}

/** 生成入队前统一调用；红灯阻断，黄灯只作为批注放行。 */
export function assertGenerationAllowed(state: WorldState, options?: { foreshadowingStaleEpisodes?: number }): void {
  const blockers = checkWorldState(state, options).filter(issue => issue.level === "red");
  if (blockers.length) throw new CrossFileRedError(blockers);
}

export function summarize(issues: ConsistencyIssue[]): { green: number; yellow: number; red: number; pass: boolean } {
  const yellow = issues.filter(i => i.level === "yellow").length;
  const red = issues.filter(i => i.level === "red").length;
  return { green: issues.filter(i => i.level === "green").length, yellow, red, pass: red === 0 };
}
