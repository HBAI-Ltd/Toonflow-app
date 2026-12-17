import type { SessionManager } from "@earendil-works/pi-coding-agent";
import { autoCompactPercent } from "@/agent/runtime/types";

/** 当前分支的自动压缩阈值，未设置时用默认值。 */
export function readAutoCompact(history: SessionManager) {
  const entry = history.getBranch().findLast(item => item.type === "custom" && item.customType === "toonflowAutoCompact");
  return entry?.type === "custom" && typeof entry.data === "number" ? entry.data : autoCompactPercent.default;
}

// ACT: SDK 在上下文超过“窗口 − reserveTokens”时压缩，摘要的输出上限取 reserveTokens 的八成。
// 默认的 16384 比一次回复的输出预算和单个大工具结果都小，常在压缩前就超出窗口，所以按百分比换算；
// 仍不低于 16384，小窗口或高阈值时摘要也有足够输出。
export function autoCompactSettings(percent: number, contextWindow = 0) {
  return { compaction: { reserveTokens: Math.max(16384, contextWindow - Math.floor(contextWindow * percent / 100)) } };
}
