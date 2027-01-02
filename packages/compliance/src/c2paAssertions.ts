import type { C2paAssertionInput, C2paAssertionKey, C2paAssertionsResult } from "./types";

export const c2paAssertionLabels: Record<C2paAssertionKey, string> = {
  modelId: "生成模型 ID",
  trainingDataCutoff: "训练数据截止时间",
  frameSemanticTags: "画面语义标签",
};

export function validateC2paAssertions(input: C2paAssertionInput): C2paAssertionsResult {
  const missing: C2paAssertionKey[] = [];
  if (!input.modelId?.trim()) missing.push("modelId");
  if (!input.trainingDataCutoff?.trim()) missing.push("trainingDataCutoff");
  if (!Array.isArray(input.frameSemanticTags) || !input.frameSemanticTags.some(tag => typeof tag === "string" && tag.trim())) {
    missing.push("frameSemanticTags");
  }
  return { pass: missing.length === 0, missing };
}