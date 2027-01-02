import type { AssetRecord } from "./assetModel";
import type { WorldState } from "./types";

// ACT: 资产门控的唯一判定点。固定顺序返回原因码，前两项短路，其余累积；
// 不在纯函数内读文件，文件可读性由调用方注入。

export const gateReasonCodes = [
  "NO_WORKSPACE",
  "STORYBOARD_MISSING",
  "CHARACTER_NOT_LOCKED",
  "ASSET_BASE_IMAGE_MISSING",
  "ASSET_THREE_VIEW_INCOMPLETE",
  "ASSET_EXPRESSION_INCOMPLETE",
  "ASSET_SCENE_IMAGE_MISSING",
  "ASSET_FILE_UNREADABLE",
  "ASSET_STALE",
  "VIDEO_MODEL_UNAVAILABLE",
  "BUDGET_UNCONFIRMED",
  "ALLOW",
] as const;
export type GateReasonCode = typeof gateReasonCodes[number];

export interface GateMissingItem {
  code: GateReasonCode;
  ownerType?: "character" | "scene" | "shot";
  ownerId?: string;
  label: string;
  entry: "roleCenter" | "assetLibrary" | "storyboard" | "settings" | "canvas";
  action: string;
}

export interface GateResult {
  decision: "allow" | "block";
  reasonCodes: GateReasonCode[];
  missingItems: GateMissingItem[];
  lockVersions: Record<string, number>;
  evaluatedAt: number;
}

export interface GateInput {
  state: WorldState | null;
  mode: "lock" | "video";
  characterId?: string;
  hasModel?: boolean;
  budgetConfirmed?: boolean;
  /** assetId → 是否可读；由服务端 stat 后注入 */
  readability?: Record<string, boolean>;
  skipFileReadabilityCheck?: boolean;
}

const requiredViews = ["front", "side", "back"];
const requiredExpressionCount = 6;

function isRegistered(asset: AssetRecord) {
  return asset.status === "registered" || asset.status === "generated";
}

export function evaluateAssetGate(input: GateInput): GateResult {
  const evaluatedAt = Date.now();
  const reasonCodes: GateReasonCode[] = [];
  const missingItems: GateMissingItem[] = [];
  const add = (
    code: GateReasonCode,
    label: string,
    entry: GateMissingItem["entry"],
    action: string,
    ownerType?: GateMissingItem["ownerType"],
    ownerId?: string,
  ) => {
    if (!reasonCodes.includes(code)) reasonCodes.push(code);
    missingItems.push({ code, label, entry, action, ...(ownerType ? { ownerType } : {}), ...(ownerId ? { ownerId } : {}) });
  };

  if (!input.state) {
    add("NO_WORKSPACE", "未选择工作目录", "settings", "选择并打开项目工作区");
    return { decision: "block", reasonCodes, missingItems, lockVersions: {}, evaluatedAt };
  }
  const state = input.state;
  if (!state.space.timeline.length) {
    add("STORYBOARD_MISSING", "分镜时间线为空", "storyboard", "先在分镜中生成镜头时间线");
    return { decision: "block", reasonCodes, missingItems, lockVersions: {}, evaluatedAt };
  }

  const assets = Object.values(state.visual.assets);
  const characterIds = input.characterId ? [input.characterId] : Object.keys(state.visual.characters);
  const lockVersions: Record<string, number> = {};
  const requiredSceneIds = new Set<string>();

  for (const characterId of characterIds) {
    const character = state.visual.characters[characterId];
    if (!character) {
      add("CHARACTER_NOT_LOCKED", `角色 ${characterId} 不存在`, "roleCenter", "在角色中心创建角色", "character", characterId);
      continue;
    }
    lockVersions[characterId] = character.assetLock?.version ?? 0;
    const locked = character.assetLock?.state === "locked" && character.assetLock.confirmed === true;
    if (input.mode === "video" && !locked) {
      add("CHARACTER_NOT_LOCKED", `角色「${character.name}」未锁定`, "roleCenter", "补齐资产并确认锁定", "character", characterId);
      continue;
    }

    const own = assets.filter(asset => asset.ownerId === characterId && isRegistered(asset));
    const hasBase = own.some(asset => asset.kind === "characterBase");
    if (!hasBase) {
      add("ASSET_BASE_IMAGE_MISSING", `角色「${character.name}」缺少基图`, "roleCenter", "生成并登记角色基图", "character", characterId);
    }
    const views = new Set(own.filter(asset => asset.kind === "threeView").map(asset => asset.semantic).filter(Boolean));
    if (!requiredViews.every(view => views.has(view))) {
      add("ASSET_THREE_VIEW_INCOMPLETE", `角色「${character.name}」三视图不齐`, "roleCenter", "补齐正面/侧面/背面", "character", characterId);
    }

    const expressions = new Set(own.filter(asset => asset.kind === "expression").map(asset => asset.semantic).filter(Boolean));
    if (expressions.size < requiredExpressionCount) {
      add("ASSET_EXPRESSION_INCOMPLETE", `角色「${character.name}」表情不足 ${requiredExpressionCount} 张`, "roleCenter", "补齐表情拆分图", "character", characterId);
    }

    const spaceCharacter = state.space.characters[characterId];
    const sceneIds = spaceCharacter?.sceneIds.length
      ? spaceCharacter.sceneIds
      : (spaceCharacter?.firstSceneId ? [spaceCharacter.firstSceneId] : []);
    for (const sceneId of sceneIds) requiredSceneIds.add(sceneId);
  }

  // ACT: 场景跨角色共享，按场景去重后只报一次，并用场景名代替 ID。
  for (const sceneId of requiredSceneIds) {
    const hasScene = assets.some(asset =>
      asset.kind === "sceneImage" && asset.ownerType === "scene" && asset.ownerId === sceneId && isRegistered(asset));
    if (!hasScene) {
      const sceneName = state.space.scenes[sceneId]?.name || sceneId;
      add("ASSET_SCENE_IMAGE_MISSING", `场景「${sceneName}」缺少场景图`, "assetLibrary", "生成并登记场景图", "scene", sceneId);
    }
  }

  if (!input.skipFileReadabilityCheck) {
    for (const asset of assets) {
      if (input.readability && input.readability[asset.id] === false) {
        add("ASSET_FILE_UNREADABLE", `资产文件不可读：${asset.path}`, "assetLibrary", "重新生成或修复文件路径", asset.ownerType, asset.ownerId);
      }
    }
  }

  const hasStale = characterIds.some(id => state.visual.characters[id]?.assetLock?.state === "stale")
    || assets.some(asset => asset.status === "stale");
  if (hasStale) add("ASSET_STALE", "资产或锁定已过期", "roleCenter", "复核后重新锁定");

  if (input.mode === "video") {
    if (input.hasModel === false) add("VIDEO_MODEL_UNAVAILABLE", "未配置可用视频模型", "settings", "在设置中配置视频模型");
    if (input.budgetConfirmed === false) add("BUDGET_UNCONFIRMED", "预算未确认", "settings", "确认本次视频预算");
  }

  if (!reasonCodes.length) reasonCodes.push("ALLOW");
  return {
    decision: reasonCodes.includes("ALLOW") ? "allow" : "block",
    reasonCodes,
    missingItems,
    lockVersions,
    evaluatedAt,
  };
}