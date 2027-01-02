import { z } from "zod";
import { AssetLock, AssetRecord, LineageEntry, ShotVideoRecord } from "./assetModel";
import { CharacterProfileSchema, EpisodePlanSchema, VisualStyleContractSchema, createDefaultVisualStyle } from "./storyTruth";
import { shotCardSchema } from "./shotCard";

// ACT: 三层世界状态的核心类型定义。数据结构是稳定接口，后续 Harness 和节点改造都围绕它展开。
// 持久化时根对象带 toonflowWorldState: true 标记，和 Canvas 的 toonflowCanvas 平行。

export const worldStateHeader = { toonflowWorldState: true as const, version: 1 };

// ========== 空间层 ==========
// 场景首次出现时建立三维坐标系，后续镜头引用该坐标。
export const Vector3 = z.object({ x: z.number(), y: z.number(), z: z.number() });
export type Vector3 = z.infer<typeof Vector3>;

export const SpaceCharacter = z.object({
  id: z.string(),
  name: z.string(),
  position: Vector3,
  rotation: Vector3.default({ x: 0, y: 0, z: 0 }),
  /** 首次出现场景 */
  firstSceneId: z.string(),
  /** 出场场景集合；为空时回退 [firstSceneId] */
  sceneIds: z.array(z.string()).default([]),
  /** 最后一次站位记录，用于反打镜头的位置推断 */
  lastSnapshotAt: z.number(),
});
export type SpaceCharacter = z.infer<typeof SpaceCharacter>;

export const SpaceScene = z.object({
  id: z.string(),
  name: z.string(),
  /** 场景中心点和边界 */
  origin: Vector3,
  bounds: z.object({ min: Vector3, max: Vector3 }),
  /** 关联 TrumanMap 场景文件路径 */
  sceneFile: z.string().optional(),
  createdAt: z.number(),
});
export type SpaceScene = z.infer<typeof SpaceScene>;

export const SpaceLayer = z.object({
  scenes: z.record(z.string(), SpaceScene),
  characters: z.record(z.string(), SpaceCharacter),
  /** 时间线：每个场景的镜头顺序和时间点 */
  timeline: z.array(z.object({ sceneId: z.string(), shotIndex: z.number(), atMs: z.number() })),
  /** 镜头表：shotId → ShotCard */
  shotCards: z.record(z.string(), shotCardSchema).default({}),
});
export type SpaceLayer = z.infer<typeof SpaceLayer>;

// ========== 视觉层 ==========
// 角色定妆后冻结，LoRA/FaceID/音色映射作为不可变基线。
export const VisualAssetEntry = z.object({
  type: z.enum(["lora", "faceId", "ipAdapter", "voice"]),
  sourcePath: z.string(),
  sha256: z.string().optional(),
  registeredAt: z.number(),
});
export type VisualAssetEntry = z.infer<typeof VisualAssetEntry>;

export const VisualCharacter = z.object({
  id: z.string(),
  name: z.string(),
  /** 多角度定妆图路径 */
  referenceImages: z.array(z.string()),
  /** 冻结后不可变的锚定资产 */
  anchorAssets: z.array(VisualAssetEntry),
  /** 当前服装 / 姿态基线 */
  costume: z.string().optional(),
  poseBaseline: z.string().optional(),
  /** 冻结标记：true 时 Harness 自动继承，不询问用户 */
  frozen: z.boolean().default(false),
  frozenAt: z.number().optional(),
  /** 资产锁定状态；与 frozen 分离，旧项目可仅有 frozen */
  assetLock: AssetLock.optional(),
  /** 最近一次视觉一致性校验分数（0-100） */
  consistencyScore: z.number().optional(),
  /** 人物小传；缺省时由默认值工厂补齐 */
  profile: CharacterProfileSchema.optional(),
});
export type VisualCharacter = z.infer<typeof VisualCharacter>;

export const VisualLayer = z.object({
  characters: z.record(z.string(), VisualCharacter),
  /** 资产前置真源：基图、三视图、表情、场景图、镜头视频 */
  assets: z.record(z.string(), AssetRecord).default({}),
  shotVideos: z.record(z.string(), ShotVideoRecord).default({}),
  /** 锁定变更谱系，只追加 */
  lineage: z.array(LineageEntry).default([]),
  /** 每次生成后的资产调用账本，用于成本核算和复用率计算 */
  assetLedger: z.array(z.object({
    characterId: z.string(),
    assetId: z.string(),
    shotId: z.string(),
    at: z.number(),
    outlet: z.enum(["domestic", "overseas"]).default("domestic"),
  })),
  /** 视觉风格契约（调色板/摄影参数/运镜/转场） */
  style: VisualStyleContractSchema.default(() => createDefaultVisualStyle()),
  /** 漂移信号、剪辑计划、成片与品质报告，只追加 */
  driftSignals: z.array(z.record(z.string(), z.unknown())).default([]),
  editPlans: z.array(z.record(z.string(), z.unknown())).default([]),
  finalCuts: z.array(z.record(z.string(), z.unknown())).default([]),
  qualityReports: z.array(z.record(z.string(), z.unknown())).default([]),
  audioPlan: z.array(z.record(z.string(), z.unknown())).default([]),
  packagingPlan: z.array(z.record(z.string(), z.unknown())).default([]),
  releasePlan: z.array(z.record(z.string(), z.unknown())).default([]),
});
export type VisualLayer = z.infer<typeof VisualLayer>;

// ========== 叙事层 ==========
// 不是备忘录，是可执行的检查管线。
export const Foreshadowing = z.object({
  id: z.string(),
  description: z.string(),
  plantedEpisode: z.number(),
  plannedPayoffEpisode: z.number().optional(),
  status: z.enum(["planted", "developing", "paidOff", "abandoned"]).default("planted"),
  /** 悬置超过阈值自动预警 */
  staleSince: z.number().optional(),
});
export type Foreshadowing = z.infer<typeof Foreshadowing>;

export const StoryBible = z.object({
  /** 世界规则（如"修仙体系等级"） */
  worldRules: z.array(z.string()),
  /** 角色弧光终点（如"主角最终修成大乘"） */
  characterArcs: z.record(z.string(), z.object({ target: z.string(), currentProgress: z.number().default(0) })),
  /** 视觉母题（如"红色代表危险"） */
  visualMotifs: z.array(z.string()),
  /** 禁止变化清单（如"不能让反派变好"） */
  forbiddenChanges: z.array(z.string()),
  genre: z.string().default(""),
  conflict: z.object({
    want: z.string().default(""),
    resistance: z.string().default(""),
    intensity: z.string().default(""),
  }).default({ want: "", resistance: "", intensity: "" }),
  targetPlatform: z.string().default("红果短剧"),
  seriesType: z.string().default("精品长剧"),
  episodeTarget: z.number().default(0),
  episodeDurationSeconds: z.number().default(0),
  version: z.number().default(0),
  sourceStep: z.string().default(""),
  updatedAt: z.number().default(0),
});
export type StoryBible = z.infer<typeof StoryBible>;

export const NarrativeLayer = z.object({
  foreshadowing: z.array(Foreshadowing),
  storyBible: StoryBible,
  episodes: z.array(EpisodePlanSchema).default([]),
  /** 跨文件引用完整性检查结果缓存 */
  lastConsistencyCheck: z.object({ ranAt: z.number(), redFlags: z.string(), yellowFlags: z.string() }).optional(),
});
export type NarrativeLayer = z.infer<typeof NarrativeLayer>;

// ========== 完整 World State ==========
export const WorldStateSchema = z.object({
  toonflowWorldState: z.literal(true),
  version: z.union([z.literal(1), z.literal(2)]),
  projectName: z.string(),
  updatedAt: z.number(),
  /** 一次性数据迁移标记；只增不改，避免重复迁移用户数据。 */
  migrations: z.object({
    shotVideoIndexBaseV2: z.literal(true).optional(),
  }).optional(),
  space: SpaceLayer,
  visual: VisualLayer,
  narrative: NarrativeLayer,
});
export type WorldState = z.infer<typeof WorldStateSchema>;

export function createEmptyWorldState(projectName: string): WorldState {
  const now = Date.now();
  return {
    toonflowWorldState: true,
    version: 2,
    projectName,
    updatedAt: now,
    space: { scenes: {}, characters: {}, timeline: [], shotCards: {} },
    visual: {
      characters: {}, assetLedger: [], assets: {}, shotVideos: {}, lineage: [],
      style: createDefaultVisualStyle(),
      driftSignals: [], editPlans: [], finalCuts: [], qualityReports: [],
      audioPlan: [], packagingPlan: [], releasePlan: [],
    },
    narrative: {
      foreshadowing: [],
      storyBible: {
        worldRules: [], characterArcs: {}, visualMotifs: [], forbiddenChanges: [],
        genre: "", conflict: { want: "", resistance: "", intensity: "" },
        targetPlatform: "红果短剧", seriesType: "精品长剧",
        episodeTarget: 0, episodeDurationSeconds: 0,
        version: 0, sourceStep: "", updatedAt: 0,
      },
      episodes: [],
    },
  };
}
