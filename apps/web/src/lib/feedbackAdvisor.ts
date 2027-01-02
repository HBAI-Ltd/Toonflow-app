import type { ConsumptionRecord } from "@/lib/consumption";

// ACT: 只做可复算的启发式诊断，不把阈值包装成行业标准。
// 完播/互动与本项目分集中位数比较；留存断点使用固定百分比阈值，并明确标注为规则判断。

export type AdviceKind = "retention" | "completion" | "interaction";
export type AdviceSeverity = "warning" | "info";
export type DataSufficiency = "low" | "medium" | "high";

export interface OptimizationAdvice {
  id: string;
  episodeId: string;
  kind: AdviceKind;
  severity: AdviceSeverity;
  title: string;
  evidence: string;
  action: string;
}

export interface EpisodeDiagnosis {
  episodeId: string;
  views: number;
  completionRate: number | null;
  interactionRate: number | null;
  averageWatchSeconds: number | null;
  recordCount: number;
  dataSufficiency: DataSufficiency;
  advices: OptimizationAdvice[];
}

export interface FeedbackAdviceReport {
  episodes: EpisodeDiagnosis[];
  comparedEpisodes: number;
  totalViews: number;
  skippedRecords: number;
  adviceCount: number;
}

const retentionDropPoints = 20;
const lowCompletionRatio = 0.75;
const lowInteractionRatio = 0.6;

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function formatPercent(value: number | null) {
  return value === null ? "缺失" : `${value.toFixed(1)}%`;
}

function dataSufficiency(views: number): DataSufficiency {
  if (views < 100) return "low";
  if (views < 1000) return "medium";
  return "high";
}

function retentionAdvice(episodeId: string, records: ConsumptionRecord[]): OptimizationAdvice | null {
  const points = new Map<number, { rateWeighted: number; weight: number }>();
  for (const record of records) {
    if (!Array.isArray(record.retention)) continue;
    const views = record.views > 0 ? record.views : 1;
    for (const point of record.retention) {
      if (!point || !finiteNumber(point.second) || !finiteNumber(point.rate)) continue;
      const current = points.get(point.second) ?? { rateWeighted: 0, weight: 0 };
      current.rateWeighted += point.rate * views;
      current.weight += views;
      points.set(point.second, current);
    }
  }
  const series = [...points.entries()]
    .map(([second, value]) => ({ second, rate: value.rateWeighted / value.weight }))
    .sort((left, right) => left.second - right.second);
  if (series.length < 2) return null;

  let largest: { from: number; to: number; drop: number } | null = null;
  for (let index = 1; index < series.length; index++) {
    const previous = series[index - 1];
    const current = series[index];
    const drop = previous.rate - current.rate;
    if (drop > 0 && (!largest || drop > largest.drop)) {
      largest = { from: previous.second, to: current.second, drop };
    }
  }
  if (!largest || largest.drop < retentionDropPoints) return null;

  return {
    id: `${episodeId}:retention`,
    episodeId,
    kind: "retention",
    severity: "warning",
    title: `第 ${largest.from}–${largest.to} 秒出现明显流失`,
    evidence: `相邻留存点下降 ${largest.drop.toFixed(1)} 个百分点（规则阈值 ≥ ${retentionDropPoints}）。`,
    action: "下一集优先检查该时段的节奏、信息密度与钩子位置；先做小范围剪辑对照，不要直接推翻整集结构。",
  };
}

export function buildFeedbackAdvice(records: ConsumptionRecord[]): FeedbackAdviceReport {
  const groups = new Map<string, ConsumptionRecord[]>();
  let skippedRecords = 0;
  for (const record of records) {
    if (!record || typeof record.episodeId !== "string" || !record.episodeId.trim()
      || !finiteNumber(record.views) || !finiteNumber(record.completedViews)
      || !finiteNumber(record.totalWatchSeconds)) {
      skippedRecords += 1;
      continue;
    }
    const episodeId = record.episodeId.trim();
    const group = groups.get(episodeId) ?? [];
    group.push(record);
    groups.set(episodeId, group);
  }

  const aggregated = [...groups.entries()].map(([episodeId, episodeRecords]) => {
    const views = episodeRecords.reduce((sum, record) => sum + record.views, 0);
    const completedViews = episodeRecords.reduce((sum, record) => sum + record.completedViews, 0);
    const totalWatchSeconds = episodeRecords.reduce((sum, record) => sum + record.totalWatchSeconds, 0);
    const interactionsAvailable = episodeRecords.every(record => record.interactions
      && finiteNumber(record.interactions.likes)
      && finiteNumber(record.interactions.comments)
      && finiteNumber(record.interactions.shares));
    const interactions = episodeRecords.reduce((sum, record) => sum
      + (record.interactions?.likes ?? 0)
      + (record.interactions?.comments ?? 0)
      + (record.interactions?.shares ?? 0), 0);
    return {
      episodeId,
      records: episodeRecords,
      views,
      completionRate: views > 0 ? completedViews / views * 100 : null,
      interactionRate: views > 0 && interactionsAvailable ? interactions / views * 100 : null,
      averageWatchSeconds: views > 0 ? totalWatchSeconds / views : null,
    };
  });

  // 低于 100 播放的分集不进入对比基线，避免小样本中位数反过来误导改稿。
  const comparable = aggregated.filter(item => item.views >= 100);
  const completionMedian = median(comparable
    .filter(item => item.completionRate !== null)
    .map(item => item.completionRate as number));
  const interactionMedian = median(comparable
    .filter(item => item.interactionRate !== null)
    .map(item => item.interactionRate as number));
  const comparedEpisodes = comparable.filter(item => item.completionRate !== null).length;

  const episodes: EpisodeDiagnosis[] = aggregated.map(item => {
    const advices: OptimizationAdvice[] = [];
    const retention = retentionAdvice(item.episodeId, item.records);
    if (retention) advices.push(retention);

    if (item.completionRate !== null && completionMedian !== null && comparedEpisodes >= 2
      && completionMedian > 0 && item.completionRate < completionMedian * lowCompletionRatio) {
      advices.push({
        id: `${item.episodeId}:completion`,
        episodeId: item.episodeId,
        kind: "completion",
        severity: "warning",
        title: "完播率低于本项目常见水平",
        evidence: `本集 ${formatPercent(item.completionRate)}，项目分集中位数 ${formatPercent(completionMedian)}，低于中位数的 ${lowCompletionRatio * 100}%。`,
        action: "下一集在前 30 秒明确核心冲突，并检查中段是否存在重复对话或无效铺垫；优先验证开场钩子与单集结尾悬念。",
      });
    }

    if (item.interactionRate !== null && interactionMedian !== null && comparedEpisodes >= 2
      && interactionMedian > 0 && item.interactionRate < interactionMedian * lowInteractionRatio) {
      advices.push({
        id: `${item.episodeId}:interaction`,
        episodeId: item.episodeId,
        kind: "interaction",
        severity: "info",
        title: "互动率有提升空间",
        evidence: `本集 ${formatPercent(item.interactionRate)}，项目分集中位数 ${formatPercent(interactionMedian)}，低于中位数的 ${lowInteractionRatio * 100}%。`,
        action: "可在结尾加入与剧情选择相关的讨论问题，或测试角色向评论引导；不要用与剧情无关的诱导互动。",
      });
    }

    if (dataSufficiency(item.views) === "low" && advices.length) {
      for (const advice of advices) {
        advice.evidence += " 当前播放样本少于 100，建议积累更多数据后再决定是否改稿。";
      }
    }

    return {
      episodeId: item.episodeId,
      views: item.views,
      completionRate: item.completionRate,
      interactionRate: item.interactionRate,
      averageWatchSeconds: item.averageWatchSeconds,
      recordCount: item.records.length,
      dataSufficiency: dataSufficiency(item.views),
      advices,
    };
  });

  episodes.sort((left, right) => right.views - left.views || left.episodeId.localeCompare(right.episodeId));
  const adviceCount = episodes.reduce((sum, episode) => sum + episode.advices.length, 0);
  return {
    episodes,
    comparedEpisodes,
    totalViews: episodes.reduce((sum, episode) => sum + episode.views, 0),
    skippedRecords,
    adviceCount,
  };
}
