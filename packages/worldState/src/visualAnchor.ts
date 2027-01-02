import type { WorldState, VisualAssetEntry, VisualCharacter } from "./types";

// ACT: 视觉层冻结 = 给角色标记不可变基线 + 生成继承描述（供 Harness/图像节点消费）。
// 一个角色冻结后，Harness 在后续生成镜头时自动把 anchorAssets 作为必须继承的锚。
// 当前版本只做冻结逻辑和继承描述生成，不接具体模型 Provider 的参数注入。

export type AnchorKind = VisualAssetEntry["type"];

export interface FreezeInput {
  characterId: string;
  /** 定妆参考图路径 */
  referenceImages?: string[];
  /** LoRA / FaceID / IP-Adapter / 音色 锚定资产 */
  anchors?: Partial<Record<AnchorKind, Omit<VisualAssetEntry, "type" | "registeredAt"> & { sourcePath: string }[]>>;
  /** 服装基线 */
  costume?: string;
  /** 姿态基线 */
  poseBaseline?: string;
}

export interface AnchorInheritance {
  /** 这个角色冻结后不可变的锚定资产 */
  characterId: string;
  characterName: string;
  frozenAt: number;
  /** 供图像/视频生成节点消费的继承描述 */
  assets: VisualAssetEntry[];
  costume?: string;
  poseBaseline?: string;
}

/**
 * 冻结角色：写入视觉层 + 返回 AnchorInheritance 供调用方（Agent / Harness）使用。
 * 幂等：已冻结的角色再调用只会追加锚定资产，不会解冻。
 */
export function freezeCharacter(state: WorldState, input: FreezeInput): AnchorInheritance {
  const char = state.visual.characters[input.characterId];
  if (!char) throw new Error(`视觉层找不到角色 ${input.characterId}，请先 upsertCharacter`);

  if (input.referenceImages?.length) {
    char.referenceImages.push(...input.referenceImages.filter(p => !char.referenceImages.includes(p)));
  }

  if (input.anchors) {
    for (const [kind, entries] of Object.entries(input.anchors)) {
      if (!entries) continue;
      for (const entry of entries) {
        const existing = char.anchorAssets.find(a => a.type === kind && a.sourcePath === entry.sourcePath);
        if (!existing) {
          char.anchorAssets.push({ type: kind as AnchorKind, ...entry, registeredAt: Date.now() });
        }
      }
    }
  }

  if (input.costume) char.costume = input.costume;
  if (input.poseBaseline) char.poseBaseline = input.poseBaseline;

  const now = Date.now();
  const wasFrozen = char.frozen;
  char.frozen = true;
  char.frozenAt = char.frozenAt ?? now;
  state.updatedAt = now;

  // 回传给 Harness / 图像节点消费
  return {
    characterId: char.id,
    characterName: char.name,
    frozenAt: char.frozenAt,
    assets: char.anchorAssets,
    costume: char.costume,
    poseBaseline: char.poseBaseline,
    ...(wasFrozen ? { extended: true } : { extended: false }),
  } as AnchorInheritance & { extended: boolean };
}

/**
 * 查询：哪些角色已冻结，哪些有锚定资产但未冻结。
 * Harness 在构建镜头 Task 时调用，决定"自动继承"还是"询问用户"。
 */
export function summarizeFreezeState(state: WorldState): {
  frozen: { id: string; name: string; anchorCount: number }[];
  unfrozenWithAnchors: { id: string; name: string; anchorCount: number }[];
  plain: { id: string; name: string }[];
} {
  const frozen: { id: string; name: string; anchorCount: number }[] = [];
  const unfrozenWithAnchors: { id: string; name: string; anchorCount: number }[] = [];
  const plain: { id: string; name: string }[] = [];

  for (const char of Object.values(state.visual.characters)) {
    if (char.frozen) frozen.push({ id: char.id, name: char.name, anchorCount: char.anchorAssets.length });
    else if (char.anchorAssets.length > 0) unfrozenWithAnchors.push({ id: char.id, name: char.name, anchorCount: char.anchorAssets.length });
    else plain.push({ id: char.id, name: char.name });
  }

  return { frozen, unfrozenWithAnchors, plain };
}

/**
 * 为一个 scene（场景）生成所有冻结角色的继承描述集合。
 * Harness 在执行该场景的生成任务前调用，产出注入到模型参数里的锚定资产清单。
 */
export function collectSceneAnchors(state: WorldState, sceneId: string): AnchorInheritance[] {
  const result: AnchorInheritance[] = [];
  for (const char of Object.values(state.visual.characters)) {
    if (!char.frozen) continue;
    const spaceChar = state.space.characters[char.id];
    if (spaceChar?.firstSceneId && spaceChar.firstSceneId !== sceneId) continue; // 主要出现在别的场景
    result.push({
      characterId: char.id,
      characterName: char.name,
      frozenAt: char.frozenAt!,
      assets: char.anchorAssets,
      costume: char.costume,
      poseBaseline: char.poseBaseline,
    });
  }
  return result;
}

export interface AssetCallRef {
  characterId: string;
  assetType: string;
  assetHash: string;
}

/** 发布成功后记录实际引用的冻结资产；哈希无法匹配时不猜测资产。 */
export function recordAssetCalls(state: WorldState, input: {
  shotId: string;
  outlet: "domestic" | "overseas";
  refs: AssetCallRef[];
}): number {
  const at = Date.now();
  let count = 0;
  for (const ref of input.refs) {
    const character = state.visual.characters[ref.characterId];
    if (!character?.frozen) continue;
    for (const asset of character.anchorAssets) {
      if (asset.type !== ref.assetType || !asset.sha256 || asset.sha256 !== ref.assetHash) continue;
      state.visual.assetLedger.push({ characterId: character.id, assetId: asset.sourcePath, shotId: input.shotId, at, outlet: input.outlet });
      count++;
    }
  }
  if (count > 0) state.updatedAt = at;
  return count;
}

export function summarizeAssetCalls(state: WorldState): { domestic: number; overseas: number } {
  return {
    domestic: state.visual.assetLedger.filter(entry => entry.outlet === "domestic").length,
    overseas: state.visual.assetLedger.filter(entry => entry.outlet === "overseas").length,
  };
}

export interface AssetReference {
  projectName: string;
  characterId: string;
  characterName: string;
  assetId: string;
  shotId?: string;
  outlet?: "domestic" | "overseas";
  source: "anchor" | "ledger";
}

/** 查找冻结基线与调用账本中的资产引用，供删除入口阻断并列出引用方。 */
/** 只统计 shotVideos.inputAssets 的真实引用；同一资产被 3 镜引用返回 3。 */
export function countAssetReferences(state: WorldState, assetId: string): number {
  const shots = new Set<string>();
  for (const video of Object.values(state.visual.shotVideos)) {
    if (video.inputAssets.includes(assetId)) shots.add(video.shotId);
  }
  return shots.size;
}

export function findAssetReferences(state: WorldState, assetIds: string[]): AssetReference[] {
  const normalize = (path: string) => path.replaceAll("\\", "/").replace(/^\.\//, "");
  const targets = new Set([
    ...assetIds.map(normalize),
    // 传入资产 id 时也按其登记路径匹配，覆盖 visual.assets
    ...assetIds
      .map(id => state.visual.assets[id]?.path)
      .filter((path): path is string => typeof path === "string" && path.length > 0)
      .map(normalize),
  ]);
  const matches = (path: string) => targets.has(normalize(path));
  const references: AssetReference[] = [];

  for (const character of Object.values(state.visual.characters)) {
    for (const asset of character.anchorAssets) {
      if (matches(asset.sourcePath)) references.push({
        projectName: state.projectName, characterId: character.id, characterName: character.name,
        assetId: asset.sourcePath, source: "anchor",
      });
    }
  }
  for (const entry of state.visual.assetLedger) {
    if (!matches(entry.assetId)) continue;
    const character = state.visual.characters[entry.characterId];
    references.push({
      projectName: state.projectName, characterId: entry.characterId, characterName: character?.name ?? entry.characterId,
      assetId: entry.assetId, shotId: entry.shotId, outlet: entry.outlet, source: "ledger",
    });
  }
  return references;
}
