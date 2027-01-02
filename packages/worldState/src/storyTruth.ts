import { z } from "zod";

// ACT: 一句话成片的共享真源契约。所有字段可缺省并带默认值，旧文件可直接解析；
// 无来源的摄影参数一律 pendingUserCalibration，不臆造焦段、光比等数值。

export const shotSizes = ["远景", "全景", "中景", "近景", "特写", "大特写"] as const;
export const cameraMoves = ["固定", "推", "拉", "摇", "移", "跟", "升降", "环绕", "手持"] as const;
export const compositions = ["三分法", "中心", "低角度仰拍", "垂直纵深", "对称", "对角线"] as const;
export const movementDirections = ["左→右", "右→左", "朝向", "背离"] as const;
export const keyLightDirections = ["顶光", "侧逆光", "底光", "自然冷光", "自然暖光"] as const;
export const transitions = ["硬切", "黑场", "叠化", "粒子", "匹配剪辑"] as const;
export const axisSides = ["A", "B"] as const;
export const calibrationStatus = ["calibrated", "pendingUserCalibration"] as const;

export const CharacterArc = z.object({
  target: z.string().default(""),
  currentProgress: z.string().default(""),
  stage: z.string().optional(),
});
export type CharacterArc = z.infer<typeof CharacterArc>;

export const StoryContractSchema = z.object({
  worldRules: z.array(z.string()).default([]),
  characterArcs: z.record(z.string(), CharacterArc).default({}),
  visualMotifs: z.array(z.string()).default([]),
  forbiddenChanges: z.array(z.string()).default([]),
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
  updatedBy: z.string().default(""),
  updatedAt: z.number().default(0),
});
export type StoryContract = z.infer<typeof StoryContractSchema>;

export const CostumeState = z.object({
  state: z.string().default(""),
  condition: z.string().default(""),
  episodeFrom: z.number().default(0),
  reason: z.string().default(""),
});
export type CostumeState = z.infer<typeof CostumeState>;

export const CharacterProfileSchema = z.object({
  age: z.string().default(""),
  identity: z.string().default(""),
  appearance: z.object({
    height: z.string().default(""),
    build: z.string().default(""),
    face: z.string().default(""),
    hair: z.string().default(""),
    marks: z.string().default(""),
  }).default({ height: "", build: "", face: "", hair: "", marks: "" }),
  costumeChain: z.array(CostumeState).default([]),
  speechStyle: z.object({
    pace: z.string().default(""),
    tone: z.string().default(""),
    tic: z.string().default(""),
    volume: z.string().default(""),
  }).default({ pace: "", tone: "", tic: "", volume: "" }),
  visualAnchors: z.array(z.string()).default([]),
  arcStage: z.string().default(""),
  sourceStep: z.string().default(""),
  version: z.number().default(0),
});
export type CharacterProfile = z.infer<typeof CharacterProfileSchema>;

export const Palette = z.object({
  id: z.string(),
  name: z.string().default(""),
  primary: z.string().default(""),
  secondary: z.string().default(""),
  emotion: z.string().default(""),
  lutRef: z.string().optional(),
  appliesTo: z.string().default(""),
});
export type Palette = z.infer<typeof Palette>;

export const LensProfile = z.object({
  id: z.string(),
  /** 单位 mm；无来源不填 */
  focalLength: z.number().optional(),
  /** 单位 f */
  aperture: z.number().optional(),
  /** 单位度 */
  shutterAngle: z.number().optional(),
  fps: z.number().optional(),
  /** 单位 m */
  cameraHeight: z.number().optional(),
  composition: z.string().default(""),
  lightingRatio: z.number().optional(),
  /** 单位 K */
  colorTempK: z.number().optional(),
  /** 0–100 */
  grain: z.number().optional(),
  sharpness: z.number().optional(),
  sourceStatus: z.enum(calibrationStatus).default("pendingUserCalibration"),
});
export type LensProfile = z.infer<typeof LensProfile>;

export const VisualStyleContractSchema = z.object({
  styleName: z.string().default(""),
  colorBase: z.array(z.object({
    primary: z.string().default(""),
    secondary: z.string().default(""),
    emotion: z.string().default(""),
  })).default([]),
  palettes: z.array(Palette).default([]),
  lensProfiles: z.array(LensProfile).default([]),
  cameraMoves: z.object({
    allowed: z.array(z.string()).default([]),
    forbidden: z.array(z.string()).default([]),
    emotionFit: z.record(z.string(), z.array(z.string())).default({}),
  }).default({ allowed: [], forbidden: [], emotionFit: {} }),
  transitionRules: z.array(z.object({
    type: z.string().default(""),
    matchFirstFrame: z.boolean().default(true),
    appliesTo: z.string().default(""),
  })).default([]),
  sourceStatus: z.enum(calibrationStatus).default("pendingUserCalibration"),
  sourceRefs: z.array(z.string()).default([]),
  version: z.number().default(0),
  sourceStep: z.string().default(""),
});
export type VisualStyleContract = z.infer<typeof VisualStyleContractSchema>;

export const EpisodePlanSchema = z.object({
  episodeIndex: z.number().default(0),
  openingHook: z.object({
    secondFrom: z.number().default(0),
    conflict: z.string().default(""),
    visualFocus: z.string().default(""),
  }).default({ secondFrom: 0, conflict: "", visualFocus: "" }),
  microHooks: z.array(z.object({
    atSecond: z.number().default(0),
    type: z.string().default(""),
    note: z.string().default(""),
  })).default([]),
  reversals: z.array(z.object({
    atSecond: z.number().default(0),
    type: z.string().default(""),
    note: z.string().default(""),
  })).default([]),
  emotionalCurve: z.array(z.object({
    fromSecond: z.number().default(0),
    toSecond: z.number().default(0),
    target: z.string().default(""),
    reason: z.string().optional(),
  })).default([]),
  sceneIds: z.array(z.string()).default([]),
  namedScenes: z.array(z.string()).default([]),
  /** model=模型返回；derived=缺字段回退，不凭空生成钩子/反转 */
  sourceStatus: z.enum(["model", "derived"]).default("model"),
});
export type EpisodePlan = z.infer<typeof EpisodePlanSchema>;

export function createDefaultStoryContract(): StoryContract {
  return StoryContractSchema.parse({});
}

export function createDefaultCharacterProfile(id: string): CharacterProfile & { id: string } {
  return { id, ...CharacterProfileSchema.parse({}) };
}

export function createDefaultVisualStyle(): VisualStyleContract {
  return {
    ...VisualStyleContractSchema.parse({}),
    // 只给默认配置 id 与校准状态，不写任何焦段/光比数值。
    lensProfiles: [{ id: "default", composition: "", sourceStatus: "pendingUserCalibration" }],
  };
}

export function createDefaultEpisodes(): EpisodePlan[] {
  return [];
}

export function bumpTruthVersion(input: {
  version?: number;
  sourceStep: string;
  updatedBy?: string;
  now?: number;
}) {
  return {
    version: (input.version ?? 0) + 1,
    sourceStep: input.sourceStep,
    updatedBy: input.updatedBy ?? "",
    updatedAt: input.now ?? Date.now(),
  };
}
/** 只解析 P0 门控必需的引用与枚举；焦段等 P1 数值可缺省，不臆造。 */
export function parseVisualStyleResult(text: string): { style: VisualStyleContract; missingFields: string[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { style: createDefaultVisualStyle(), missingFields: ["__json__"] };
  }
  const data = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const parsed = VisualStyleContractSchema.safeParse(data);
  const style = parsed.success ? parsed.data : createDefaultVisualStyle();
  const missingFields: string[] = [];
  if (!style.palettes.length) missingFields.push("palettes");
  if (!style.cameraMoves.allowed.length) missingFields.push("cameraMoves.allowed");
  if (!style.transitionRules.length) missingFields.push("transitionRules");
  if (!parsed.success) missingFields.push("__parse__");
  return { style, missingFields };
}
/** 引用校验：只返回缺失标识，不自动创建调色板或放行运镜。 */
export function checkStyleReferences(input: {
  paletteRef?: string;
  cameraMove?: string;
  style: VisualStyleContract;
}): { paletteRefMissing: boolean; cameraMoveMissing: boolean } {
  const paletteRefMissing = !!input.paletteRef
    && !input.style.palettes.some(palette => palette.id === input.paletteRef);
  const cameraMoveMissing = !!input.cameraMove

    && !input.style.cameraMoves.allowed.includes(input.cameraMove);
  return { paletteRefMissing, cameraMoveMissing };
}