import { extractJson } from "@toonflow/contracts";

/** 从 AI 输出中提取最外层 JSON，容忍 markdown 包裹与前后说明。 */
export function extractJsonBlock(text: string): unknown {
  const parsed = extractJson(text);
  if (parsed.ok) return parsed.value;
  const error = new Error(parsed.snippet
    ? `无法从 AI 输出中提取有效的 JSON；原文片段：${parsed.snippet}`
    : "无法从 AI 输出中提取有效的 JSON") as Error & { code?: string; snippet?: string };
  error.code = "AI_PARSE_FAILED";
  error.snippet = parsed.snippet;
  throw error;
}
