import type { FilingInput, FilingResult } from "./types";

export function validateFiling(input: FilingInput): FilingResult {
  const blocks: string[] = [];
  const formatPending = !input.rule?.pattern?.trim();
  if (!input.licenseDoc?.trim()) blocks.push("缺少授权书");
  const filingNo = input.filingNo?.trim() ?? "";
  if (!filingNo) blocks.push("备案号不能为空");
  else if (filingNo.length > 64) blocks.push("备案号不能超过 64 位");
  const planned = typeof input.plannedOnlineAt === "number" ? input.plannedOnlineAt : Date.parse(input.plannedOnlineAt);
  if (!Number.isFinite(planned)) blocks.push("计划上线时间无效");
  if (formatPending) blocks.push("备案格式规则未配置，暂不能上线");
  return { pass: blocks.length === 0, blocks, formatPending };
}