import { extractJsonBlock } from "@/lib/jsonBlock";

export type AestheticDimensionKey = "composition" | "performance" | "choreography" | "camera";

export interface AestheticSkill {
  id: string;
  category: AestheticDimensionKey;
  categoryLabel: string;
  name: string;
  description: string;
}

export interface AestheticScores {
  composition: number;
  performance: number;
  choreography: number;
  camera: number;
}

export interface AestheticReview {
  scores: AestheticScores;
  notes: Record<AestheticDimensionKey, string>;
  skillsUsed: string[];
  threshold: number;
  belowThreshold: boolean;
}

export const aestheticDimensionLabels: Record<AestheticDimensionKey, string> = {
  composition: "构图",
  performance: "表演",
  choreography: "动作编排",
  camera: "镜头语言",
};

export const aestheticDimensionOrder: AestheticDimensionKey[] = ["composition", "performance", "choreography", "camera"];

export const aestheticSkillLibrary: AestheticSkill[] = [
  { id: "composition-rule", category: "composition", categoryLabel: "构图", name: "三分法与视觉重心", description: "主体落在三分线交点，画面重心稳定，避免主体居中呆板或边缘失衡。" },
  { id: "composition-leading", category: "composition", categoryLabel: "构图", name: "引导线", description: "利用道路、视线、光线或道具形成引导线，把观众注意力引向叙事重点。" },
  { id: "composition-negative", category: "composition", categoryLabel: "构图", name: "留白与主体层级", description: "通过留白和前景遮挡建立主体、陪体、环境三级层次，突出情绪和空间关系。" },
  { id: "performance-micro", category: "performance", categoryLabel: "表演", name: "微表情", description: "用眼神、嘴角、呼吸和停顿传递情绪，避免只用夸张动作表达心理。" },
  { id: "performance-progression", category: "performance", categoryLabel: "表演", name: "情绪递进", description: "情绪变化要有触发、压抑、爆发或克制的过程，不能无铺垫突变。" },
  { id: "performance-subtext", category: "performance", categoryLabel: "表演", name: "潜台词", description: "台词与动作表层和真实意图形成张力，让表演有可解读空间。" },
  { id: "choreography-motivation", category: "choreography", categoryLabel: "动作编排", name: "动作动机", description: "每个动作都应有明确目标、阻力和结果，避免为动而动的装饰性动作。" },
  { id: "choreography-balance", category: "choreography", categoryLabel: "动作编排", name: "重心与节奏", description: "动作编排要交代重心转移、力度变化和节奏快慢，打斗或走位才有真实感。" },
  { id: "choreography-continuity", category: "choreography", categoryLabel: "动作编排", name: "空间连续性", description: "动作衔接保持人物位置、朝向和道具状态连续，避免跳轴或瞬移。" },
  { id: "camera-shot-size", category: "camera", categoryLabel: "镜头语言", name: "景别选择", description: "按信息量和情绪强度选择远景、中景、近景或特写，景别变化服务叙事。" },
  { id: "camera-movement", category: "camera", categoryLabel: "镜头语言", name: "运镜动机", description: "推、拉、摇、移、跟都要有叙事或情绪动机，避免无意义炫技。" },
  { id: "camera-axis", category: "camera", categoryLabel: "镜头语言", name: "轴线与视线", description: "遵守 180 度轴线规则和视线匹配，确保观众空间方向感清晰。" },
];

function clampScore(value: unknown) {
  const score = Number(value);
  if (!Number.isFinite(score)) return 0;
  return Math.min(100, Math.max(0, Math.round(score)));
}

function textOf(value: unknown) {
  return typeof value === "string" ? value.trim() : value == null ? "" : String(value).trim();
}

export function isOverridden(value: unknown) {
  return value === true || value === 1 || value === "1" || value === "true";
}

export function buildAestheticPrompt(content: string) {
  const skillText = aestheticSkillLibrary.map(skill => `${skill.categoryLabel}·${skill.name}：${skill.description}`).join("\n");
  return [
    "你是漫剧项目的资深美学评审 Agent。请将下面的 12 条专家技能库作为评审准则：",
    skillText,
    "请对输入内容按构图、表演、动作编排、镜头语言四个维度评分（0-100），并引用使用的技能名称。",
    `待评审内容：${content}`,
    "只输出一个 JSON 对象，不要输出 Markdown 代码块或解释：",
    '{"scores":{"composition":80,"performance":75,"choreography":70,"camera":85},"notes":{"composition":"说明","performance":"说明","choreography":"说明","camera":"说明"},"skillsUsed":["三分法与视觉重心"]}',
  ].join("\n");
}

export function parseAestheticReview(text: string, threshold: number): AestheticReview {
  const raw = extractJsonBlock(text);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("AI 评审结果不是有效对象");
  const record = raw as Record<string, unknown>;
  const scoresRaw = record.scores;
  if (!scoresRaw || typeof scoresRaw !== "object" || Array.isArray(scoresRaw)) throw new Error("AI 评审结果缺少 scores 字段");
  const scoresObject = scoresRaw as Record<string, unknown>;
  const notesRaw = record.notes;
  const notesObject = notesRaw && typeof notesRaw === "object" && !Array.isArray(notesRaw) ? notesRaw as Record<string, unknown> : {};
  const scores: AestheticScores = {
    composition: clampScore(scoresObject.composition),
    performance: clampScore(scoresObject.performance),
    choreography: clampScore(scoresObject.choreography),
    camera: clampScore(scoresObject.camera),
  };
  const notes = Object.fromEntries(aestheticDimensionOrder.map(key => [key, textOf(notesObject[key])])) as Record<AestheticDimensionKey, string>;
  const skillsUsed = Array.isArray(record.skillsUsed) ? record.skillsUsed.map(textOf).filter(Boolean) : [];
  return {
    scores,
    notes,
    skillsUsed,
    threshold,
    belowThreshold: aestheticDimensionOrder.some(key => scores[key] < threshold),
  };
}

export function reviewFromFields(fields: Record<string, unknown>): AestheticReview {
  const scoresRaw = fields.scores;
  const scoresObject = scoresRaw && typeof scoresRaw === "object" && !Array.isArray(scoresRaw) ? scoresRaw as Record<string, unknown> : {};
  const threshold = clampScore(fields.threshold ?? 70);
  const scores: AestheticScores = {
    composition: clampScore(scoresObject.composition),
    performance: clampScore(scoresObject.performance),
    choreography: clampScore(scoresObject.choreography),
    camera: clampScore(scoresObject.camera),
  };
  const notesRaw = fields.notes;
  const notesObject = notesRaw && typeof notesRaw === "object" && !Array.isArray(notesRaw) ? notesRaw as Record<string, unknown> : {};
  const notes = Object.fromEntries(aestheticDimensionOrder.map(key => [key, textOf(notesObject[key])])) as Record<AestheticDimensionKey, string>;
  const skillsUsed = Array.isArray(fields.skillsUsed) ? fields.skillsUsed.map(textOf).filter(Boolean) : [];
  const belowThreshold = fields.belowThreshold === true || fields.belowThreshold === 1 || fields.belowThreshold === "true"
    ? true
    : aestheticDimensionOrder.some(key => scores[key] < threshold);
  return { scores, notes, skillsUsed, threshold, belowThreshold };
}
