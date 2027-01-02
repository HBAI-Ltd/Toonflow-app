import { extractJsonBlock } from "@/lib/jsonBlock";

export type EditingLevel = "green" | "yellow" | "red";
export type EditingPriority = "high" | "medium" | "low";

export interface EditingDimension {
  key: "continuity" | "transition" | "pacing";
  label: string;
  level: EditingLevel;
  note: string;
}

export interface EditingSuggestion {
  priority: EditingPriority;
  issue: string;
  action: string;
}

export interface EditingReview {
  dimensions: EditingDimension[];
  verdict: EditingLevel;
  suggestions: EditingSuggestion[];
}

export const editingDimensionLabels: Record<EditingDimension["key"], string> = {
  continuity: "镜头衔接",
  transition: "转场逻辑",
  pacing: "整体节奏",
};

export const editingPriorityLabels: Record<EditingPriority, string> = {
  high: "高优先级",
  medium: "中优先级",
  low: "低优先级",
};

const priorityRank: Record<EditingPriority, number> = { high: 0, medium: 1, low: 2 };

export function normalizeEditingLevel(value: unknown): EditingLevel {
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (text === "green") return "green";
  if (text === "yellow") return "yellow";
  return "red";
}

export function combineEditingVerdict(dimensions: EditingDimension[]): EditingLevel {
  if (dimensions.some(item => item.level === "red")) return "red";
  if (dimensions.some(item => item.level === "yellow")) return "yellow";
  return "green";
}

export function buildEditingPrompt(content: string) {
  return [
    "你是漫剧项目的剪辑审查 Agent，请从三个维度审查输入内容：镜头衔接（continuity）、转场逻辑（transition）、整体节奏（pacing）。",
    "每个维度只能输出 green、yellow 或 red；非 yellow/green 一律按 red 处理，宁严勿松。",
    "修改清单按优先级 high / medium / low 排列，每条包含问题与修改动作。",
    `待审查内容：${content}`,
    "只输出一个 JSON 对象，不要输出 Markdown 代码块或解释：",
    '{"dimensions":{"continuity":{"level":"green","note":"说明"},"transition":{"level":"yellow","note":"说明"},"pacing":{"level":"green","note":"说明"}},"suggestions":[{"priority":"high","issue":"问题","action":"修改动作"}]}',
  ].join("\n");
}

function textOf(value: unknown) {
  return typeof value === "string" ? value.trim() : value == null ? "" : String(value).trim();
}

function priorityOf(value: unknown): EditingPriority {
  const text = textOf(value).toLowerCase();
  if (text === "high" || text === "高" || text === "高优先级") return "high";
  if (text === "low" || text === "低" || text === "低优先级") return "low";
  return "medium";
}

export function parseEditingReview(text: string): EditingReview {
  const raw = extractJsonBlock(text);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("AI 审查结果不是有效对象");
  const record = raw as Record<string, unknown>;
  const dimensionsRaw = record.dimensions;
  if (!dimensionsRaw || typeof dimensionsRaw !== "object" || Array.isArray(dimensionsRaw)) {
    throw new Error("AI 审查结果缺少 dimensions 字段");
  }
  const dimensionsObject = dimensionsRaw as Record<string, unknown>;
  const dimensions: EditingDimension[] = (Object.keys(editingDimensionLabels) as EditingDimension["key"][]).map(key => {
    const item = dimensionsObject[key];
    const itemObject = item && typeof item === "object" && !Array.isArray(item) ? item as Record<string, unknown> : {};
    const hasItem = !!item && typeof item === "object" && !Array.isArray(item);
    return {
      key,
      label: editingDimensionLabels[key],
      level: hasItem ? normalizeEditingLevel(itemObject.level) : "red",
      note: hasItem ? textOf(itemObject.note) || "AI 未返回该维度说明" : "AI 未返回该维度结果，按 red 处理",
    };
  });
  const suggestionsRaw = Array.isArray(record.suggestions) ? record.suggestions : [];
  const suggestions: EditingSuggestion[] = suggestionsRaw
    .filter((item): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item))
    .map(item => ({ priority: priorityOf(item.priority), issue: textOf(item.issue), action: textOf(item.action) }))
    .filter(item => item.issue || item.action)
    .sort((a, b) => priorityRank[a.priority] - priorityRank[b.priority]);
  return { dimensions, verdict: combineEditingVerdict(dimensions), suggestions };
}

export function topEditingSuggestions(review: EditingReview) {
  return review.suggestions.slice(0, 5);
}

export function levelLabel(level: EditingLevel) {
  return { green: "通过", yellow: "建议优化", red: "必须修改" }[level];
}

export function levelTagType(level: EditingLevel) {
  return level === "green" ? "success" : level === "yellow" ? "warning" : "danger";
}
