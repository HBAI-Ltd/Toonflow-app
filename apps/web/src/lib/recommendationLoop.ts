import type { BusinessRecord } from "@/lib/businessRecords";
import type { ConsumptionRecord } from "@/lib/consumption";
import { buildFeedbackAdvice } from "@/lib/feedbackAdvisor";
import { recommendGenres, type GenreRecommendation } from "@/lib/genrePreference";

// ACT: P2 推荐闭环。链路为「推荐 → 采纳/放弃（EMA 偏好）→ 真实投放结果（完播/留存/互动）
// 回灌到下一次推荐排序与创意提示」。全部为本地可复算规则，不引入远程训练或黑盒模型。

export interface FeedbackHint {
  label: string;
  detail: string;
}

export interface OutcomeSignal {
  /** -1 ~ 1 的真实结果信号；0 表示没有足够的投放样本。 */
  label: number;
  completionRate: number | null;
  interactionRate: number | null;
  sampleEpisodes: number;
  adviceCount: number;
  hints: FeedbackHint[];
}

export interface RecommendationLoopStats {
  learnedDecisions: number;
  recommendedSamples: number;
  recommendedApproved: number;
  recommendedDropped: number;
  /** 推荐来源中已终态样本的立项占比；无终态样本时为 null。 */
  hitRate: number | null;
  sampleEpisodes: number;
  outcomeLabel: number;
  outcomeAdjusted: number;
}

export interface LoopRecommendation extends GenreRecommendation {
  outcomeAdjusted: boolean;
}

export interface RecommendationLoopResult {
  items: LoopRecommendation[];
  outcome: OutcomeSignal;
  stats: RecommendationLoopStats;
}

// 完播参考线只用于把结果折算成 -1~1 的软信号，不是行业标准；样本不足时信号固定为 0。
const referenceCompletionRate = 25;
const outcomeWeight = 8;
const hintLimit = 3;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function isRecommendationRecord(record: BusinessRecord) {
  return record.fields.source === "recommendation"
    || (!!record.fields.recommendation && typeof record.fields.recommendation === "object");
}

/** 把真实投放记录折算成可解释的结果信号与下一条创作提示。 */
export function summarizeOutcome(records: ConsumptionRecord[]): OutcomeSignal {
  const report = buildFeedbackAdvice(records);
  const episodes = report.episodes.filter(episode => episode.completionRate !== null);
  const eligible = episodes.filter(episode => episode.views >= 100);
  const completionRate = median(eligible.map(episode => episode.completionRate as number));
  const interactionRate = median(eligible
    .filter(episode => episode.interactionRate !== null)
    .map(episode => episode.interactionRate as number));

  const hints: FeedbackHint[] = [];
  const seen = new Set<string>();
  for (const episode of report.episodes) {
    for (const advice of episode.advices) {
      if (hints.length >= hintLimit) break;
      if (seen.has(advice.title)) continue;
      seen.add(advice.title);
      hints.push({
        label: `${episode.episodeId} · ${advice.title}`,
        detail: `${episode.episodeId}：${advice.title}（${advice.evidence}）→ ${advice.action}`,
      });
    }
    if (hints.length >= hintLimit) break;
  }

  const label = completionRate === null
    ? 0
    : clamp((completionRate - referenceCompletionRate) / referenceCompletionRate, -1, 1);

  return {
    label: Math.round(label * 100) / 100,
    completionRate,
    interactionRate,
    sampleEpisodes: episodes.length,
    adviceCount: report.adviceCount,
    hints,
  };
}

/** 汇总「推荐 → 决策 → 结果」的闭环样本量，供界面显示学习进度。 */
export function summarizeLoopStats(records: BusinessRecord[], outcome: OutcomeSignal): RecommendationLoopStats {
  const recommended = records.filter(isRecommendationRecord);
  const terminal = recommended.filter(record => record.status === "approved" || record.status === "dropped");
  const approved = terminal.filter(record => record.status === "approved").length;
  const dropped = terminal.length - approved;
  return {
    learnedDecisions: records.filter(record => record.status === "approved" || record.status === "dropped").length,
    recommendedSamples: recommended.length,
    recommendedApproved: approved,
    recommendedDropped: dropped,
    hitRate: terminal.length ? Math.round(approved / terminal.length * 1000) / 10 : null,
    sampleEpisodes: outcome.sampleEpisodes,
    outcomeLabel: outcome.label,
    outcomeAdjusted: 0,
  };
}

/**
 * 生成闭环推荐：先按立项/放弃记录递归学习偏好，再用真实投放结果给已立项题材做软加权。
 * 结果只改排序与理由，不伪造新题材；未验证题材不会被单个项目的结果外推。
 */
export function buildRecommendationLoop(input: {
  records: BusinessRecord[];
  consumption: ConsumptionRecord[];
  text?: string;
  limit?: number;
}): RecommendationLoopResult {
  const limit = input.limit ?? 5;
  const outcome = summarizeOutcome(input.consumption);
  const base = recommendGenres({ records: input.records, text: input.text, limit: Math.max(limit, 10) });
  let adjustedCount = 0;
  const items = base.map(item => {
    if (item.approved <= 0 || outcome.label === 0) return { ...item, outcomeAdjusted: false };
    const adjusted = clamp(item.score + outcome.label * outcomeWeight, 0, 100);
    const changed = Math.round(adjusted) !== item.score;
    if (changed) adjustedCount += 1;
    return {
      ...item,
      score: Math.round(adjusted),
      outcomeAdjusted: changed,
      reason: [item.reason, outcome.label > 0 ? "真实投放反馈偏正" : "真实投放反馈偏弱"].filter(Boolean).join(" · "),
    };
  }).sort((left, right) => right.score - left.score
    || right.samples - left.samples
    || left.genre.localeCompare(right.genre))
    .slice(0, limit);

  const stats = summarizeLoopStats(input.records, outcome);
  stats.outcomeAdjusted = adjustedCount;
  return { items, outcome, stats };
}

/** 把真实结果信号压缩成可注入提示词的一段话；没有样本时返回空串。 */
export function formatOutcomeHint(outcome: OutcomeSignal) {
  if (!outcome.hints.length) return "";
  const summary = outcome.sampleEpisodes
    ? `已接入 ${outcome.sampleEpisodes} 集真实投放数据，完播率中位数 ${outcome.completionRate?.toFixed(1) ?? "缺失"}%`
    : "";
  return [summary, ...outcome.hints.map(hint => hint.detail)].filter(Boolean).join("；");
}
