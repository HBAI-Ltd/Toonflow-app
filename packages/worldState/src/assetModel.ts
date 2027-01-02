import { z } from "zod";

// ACT: 资产前置的唯一模型。锁定/三视图/表情/场景图/镜头视频都走这里，
// history 只追加，status 只前进或标 stale，不物理删除。

export const assetKind = z.enum(["characterBase", "threeView", "expression", "sceneImage", "shotVideo"]);
export const assetStatus = z.enum(["pending", "generating", "generated", "registered", "stale", "failed", "missing"]);
export const assetOwnerType = z.enum(["character", "scene", "shot"]);

export const AssetHistoryEntry = z.object({
  path: z.string(),
  status: assetStatus,
  at: z.number(),
});
export type AssetHistoryEntry = z.infer<typeof AssetHistoryEntry>;

export const AssetRecord = z.object({
  id: z.string(),
  kind: assetKind,
  ownerId: z.string(),
  ownerType: assetOwnerType,
  /** 工作区内相对路径 */
  path: z.string(),
  /** 表情语义或三视图角度（front/side/back） */
  semantic: z.string().optional(),
  status: assetStatus.default("pending"),
  registeredAt: z.number().optional(),
  generatedAt: z.number().optional(),
  sha256: z.string().optional(),
  history: z.array(AssetHistoryEntry).default([]),
});
export type AssetRecord = z.infer<typeof AssetRecord>;

export const ShotVideoRecord = z.object({
  id: z.string(),
  shotId: z.string(),
  sceneId: z.string().optional(),
  path: z.string().optional(),
  /** 该镜头视频引用的资产 id，用于真实引用计数 */
  inputAssets: z.array(z.string()).default([]),
  status: z.enum(["pending", "generating", "generated", "failed", "stale"]).default("pending"),
  /** 失败原因码；无真实产物时必须写入，不得把记录标为 generated */
  error: z.string().optional(),
  /** 分镜首帧/尾帧锚点，供视频生成对齐转场 */
  firstFrameRef: z.string().optional(),
  lastFrameRef: z.string().optional(),
  durationMs: z.number().optional(),
  durationEstimated: z.boolean().default(false),
  createdAt: z.number(),
  updatedAt: z.number(),
  history: z.array(AssetHistoryEntry).default([]),
});
export type ShotVideoRecord = z.infer<typeof ShotVideoRecord>;

export const LineageEntry = z.object({
  id: z.string(),
  assetId: z.string(),
  fromVersion: z.number(),
  toVersion: z.number(),
  change: z.enum(["registered", "relocked", "stale", "reviewed"]),
  note: z.string().optional(),
  at: z.number(),
});
export type LineageEntry = z.infer<typeof LineageEntry>;

export const assetLockState = z.enum(["unlocked", "pending", "locked", "stale"]);

export const AssetLock = z.object({
  state: assetLockState.default("unlocked"),
  version: z.number().default(0),
  confirmed: z.boolean().default(false),
  lockedAt: z.number().optional(),
  lockedBy: z.string().optional(),
  note: z.string().optional(),
});
export type AssetLock = z.infer<typeof AssetLock>;

export function emptyAssetLock(): AssetLock {
  return { state: "unlocked", version: 0, confirmed: false };
}

/** 资产路径只允许工作区内相对路径，拒绝绝对路径与上跳。 */
export function isSafeAssetPath(path: string): boolean {
  if (!path || path.startsWith("/") || path.startsWith("\\")) return false;
  if (/^[a-zA-Z]:/.test(path)) return false;
  return !path.split(/[\\/]/).some(part => part === "..");
}

export function assertAssetOwnership(record: Pick<AssetRecord, "kind" | "ownerType">): string | null {
  if (record.kind === "sceneImage" && record.ownerType !== "scene") return "场景图必须属于场景";
  if (record.kind === "shotVideo" && record.ownerType !== "shot") return "镜头视频必须属于镜头";
  if (record.kind !== "sceneImage" && record.kind !== "shotVideo" && record.ownerType !== "character") {
    return "角色资产必须属于角色";
  }
  return null;
}