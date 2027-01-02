import { extractJsonBlock } from "@/lib/jsonBlock";

export interface DirectorPlatformBaseline {
  key: string;
  label: string;
  baseline: string;
}

export interface DirectorConflictPreset {
  id: string;
  label: string;
  description: string;
}

export interface DirectorVerdict {
  decision: string;
  priority: string;
  reasons: string[];
  suggestions: string[];
  rejected: string[];
}

export interface DirectorArbitration {
  skillScore: number;
  narrativeScore: number;
  spatialScore: number;
  verdict: "green" | "yellow" | "red";
  summary: string;
  issues: string[];
}

export const directorPlatformBaselines: DirectorPlatformBaseline[] = [
  { key: "hongguo", label: "红果", baseline: "前 3 秒强冲突，单集 60-90 秒，每集结尾留追看钩子，付费卡点前置。" },
  { key: "fanqie", label: "番茄", baseline: "节奏快、反转密集，人物关系清晰，冲突外化，避免长铺垫。" },
  { key: "douyin", label: "抖音", baseline: "信息流强钩子，前 3 秒决定留存，画面信息直给，字幕承担关键信息。" },
  { key: "kuaishou", label: "快手", baseline: "下沉市场情绪直给，人物立场鲜明，冲突和反转外化，少用复杂隐喻。" },
  { key: "bilibili", label: "B站", baseline: "设定完整、人物弧光清晰，保留讨论点和弹幕梗，允许稍长铺垫但需有钩子。" },
];

export const directorConflictPresets: DirectorConflictPreset[] = [
  { id: "ending-pace", label: "结局反转 vs 平台快节奏", description: "结局需要铺垫角色弧光，但平台要求更快进入反转；请裁决保留哪些铺垫、如何压缩。" },
  { id: "arc-payoff", label: "角色弧光 vs 情绪爆点", description: "角色成长需要克制与递进，但当前更需要即时情绪爆点；请裁决两者如何取舍与融合。" },
  { id: "space-duration", label: "空间连续性 vs 压缩时长", description: "空间站位和轴线要求交代清楚，但单集时长需要压缩；请裁决镜头删减和转场方案。" },
];

export function platformBaselineOf(key: string) {
  return directorPlatformBaselines.find(item => item.key === key) ?? directorPlatformBaselines[0]!;
}

export function buildVerdictPrompt(conflictText: string, platformKey: string) {
  const platform = platformBaselineOf(platformKey);
  return [
    "你是漫剧项目的导演中枢主控裁决 Agent。",
    "裁决优先级固定为：弧光终点 > 平台节奏基线 > 情绪结构。",
    `目标平台：${platform.label}；平台节奏基线：${platform.baseline}`,
    `待裁决冲突：${conflictText}`,
    "请只输出一个 JSON 对象，不要输出 Markdown 代码块或额外解释：",
    '{"decision":"明确裁决结论","priority":"本次主要依据的优先级","reasons":["理由1","理由2"],"suggestions":["可执行建议1","可执行建议2"],"rejected":["被否决方案及原因"]}',
  ].join("\n");
}

export function buildArbitrationPrompt(content: string) {
  return [
    "你是漫剧项目的导演中枢质量仲裁 Agent。",
    "请对输入内容进行质量仲裁，三项硬指标均按 0-100 评分：",
    "1. skillScore：影视技能与镜头执行质量；",
    "2. narrativeScore：叙事一致性与人物动机；",
    "3. spatialScore：空间事实、轴线与场景连续性。",
    "判定规则：任一指标低于 60 或存在硬伤为 red；任一指标低于 80 为 yellow；三项均不低于 80 为 green。红灯必须退回修改。",
    `待仲裁内容：${content}`,
    "请只输出一个 JSON 对象，不要输出 Markdown 代码块或额外解释：",
    '{"skillScore":80,"narrativeScore":80,"spatialScore":80,"verdict":"green","summary":"一句话结论","issues":["问题1","问题2"]}',
  ].join("\n");
}

function textOf(value: unknown) {
  return typeof value === "string" ? value.trim() : value == null ? "" : String(value).trim();
}

function textList(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.map(textOf).filter(Boolean);
}

function clampScore(value: unknown) {
  const score = Number(value);
  if (!Number.isFinite(score)) return 0;
  return Math.min(100, Math.max(0, Math.round(score)));
}

export function parseVerdictResult(text: string): DirectorVerdict {
  const raw = extractJsonBlock(text);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("AI 裁决结果不是有效对象");
  const record = raw as Record<string, unknown>;
  const decision = textOf(record.decision);
  if (!decision) throw new Error("AI 裁决结果缺少 decision 字段");
  return {
    decision,
    priority: textOf(record.priority) || "弧光终点",
    reasons: textList(record.reasons),
    suggestions: textList(record.suggestions),
    rejected: textList(record.rejected),
  };
}

export function verdictFromScores(skillScore: number, narrativeScore: number, spatialScore: number): "green" | "yellow" | "red" {
  const scores = [skillScore, narrativeScore, spatialScore];
  if (scores.some(score => score < 60)) return "red";
  if (scores.some(score => score < 80)) return "yellow";
  return "green";
}

export function parseArbitrationResult(text: string): DirectorArbitration {
  const raw = extractJsonBlock(text);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("AI 仲裁结果不是有效对象");
  const record = raw as Record<string, unknown>;
  const skillScore = clampScore(record.skillScore);
  const narrativeScore = clampScore(record.narrativeScore);
  const spatialScore = clampScore(record.spatialScore);
  const verdictText = textOf(record.verdict).toLowerCase();
  const verdict = verdictText === "green" || verdictText === "yellow" || verdictText === "red"
    ? verdictText
    : verdictFromScores(skillScore, narrativeScore, spatialScore);
  return {
    skillScore,
    narrativeScore,
    spatialScore,
    verdict,
    summary: textOf(record.summary) || "未提供仲裁摘要",
    issues: textList(record.issues),
  };
}
