import { clampMetric } from "./format";

// ACT: 指标口径跨端共用一份。每个指标必须带公式、单位、来源与可复算标记，
// 禁止用「记录数」冒充真实业务指标（见 REQ-LOOP-FBK-01）。

export type MetricSourceKind = "real" | "manual" | "estimate" | "missing";

export interface MetricResult {
  metricId: string;
  label: string;
  value: number | null;
  unit: string;
  formula: string;
  sourceKind: MetricSourceKind;
  inputs: Record<string, number | null>;
  sampleSize: number;
  /** 输入齐全、可被独立复算 */
  auditable: boolean;
  note?: string;
}

export interface PlaybackInput {
  views?: number | null;
  completedViews?: number | null;
  totalWatchSeconds?: number | null;
  likes?: number | null;
  comments?: number | null;
  shares?: number | null;
  episodeDurationSeconds?: number | null;
  sampleSize?: number;
  sourceKind?: MetricSourceKind;
}

export interface BusinessInput {
  revenue?: number | null;
  cost?: number | null;
  views?: number | null;
  sourceKind?: MetricSourceKind;
}

export interface AudienceInput {
  newFollowers?: number | null;
  participants?: number | null;
  views?: number | null;
  sourceKind?: MetricSourceKind;
}

export interface OpsInput {
  onlineCount?: number | null;
  totalCount?: number | null;
  sourceKind?: MetricSourceKind;
}

type RawInput = Record<string, number | null | undefined>;

function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function ratio(numerator: number | null, denominator: number | null, scale: number): number | null {
  if (numerator === null || denominator === null || denominator === 0) return null;
  return numerator / denominator * scale;
}

function metric(input: {
  metricId: string;
  label: string;
  value: number | null;
  unit: string;
  formula: string;
  sourceKind: MetricSourceKind;
  inputs: RawInput;
  sampleSize: number;
  clamp?: { min: number; max: number };
  note?: string;
}): MetricResult {
  let value = input.value;
  if (value !== null && input.clamp) {
    const clamped = clampMetric(value, input.clamp);
    value = clamped.ok ? clamped.value : null;
  }
  const normalized: Record<string, number | null> = {};
  for (const [key, item] of Object.entries(input.inputs)) normalized[key] = finiteOrNull(item);
  const auditable = value !== null && Object.values(normalized).every(item => item !== null);
  return {
    metricId: input.metricId,
    label: input.label,
    value,
    unit: input.unit,
    formula: input.formula,
    sourceKind: value === null ? "missing" : input.sourceKind,
    inputs: normalized,
    sampleSize: Math.max(0, Math.floor(input.sampleSize)),
    auditable,
    ...(input.note ? { note: input.note } : {}),
  };
}

export function computePlaybackMetrics(input: PlaybackInput): MetricResult[] {
  const views = finiteOrNull(input.views);
  const completed = finiteOrNull(input.completedViews);
  const watchSeconds = finiteOrNull(input.totalWatchSeconds);
  const likes = finiteOrNull(input.likes);
  const comments = finiteOrNull(input.comments);
  const shares = finiteOrNull(input.shares);
  const duration = finiteOrNull(input.episodeDurationSeconds);
  const sourceKind = input.sourceKind ?? "manual";
  const sampleSize = input.sampleSize ?? 0;

  const completionRate = ratio(completed, views, 100);
  const averageWatch = ratio(watchSeconds, views, 1);

  return [
    metric({
      metricId: "playback.views", label: "播放量", value: views, unit: "次",
      formula: "views", sourceKind, inputs: { views }, sampleSize,
    }),
    metric({
      metricId: "playback.completionRate", label: "完播率", value: completionRate, unit: "%",
      formula: "completedViews / views * 100", sourceKind,
      inputs: { completedViews: completed, views }, sampleSize, clamp: { min: 0, max: 100 },
    }),
    metric({
      metricId: "playback.averageWatchSeconds", label: "平均观看时长", value: averageWatch, unit: "秒",
      formula: "totalWatchSeconds / views", sourceKind,
      inputs: { totalWatchSeconds: watchSeconds, views }, sampleSize,
      ...(averageWatch !== null && duration !== null && averageWatch > duration
        ? { note: "平均观看时长超过单集时长，数据可能异常" } : {}),
    }),
    metric({
      metricId: "playback.interactionRate", label: "互动率", value: ratio(
        likes !== null || comments !== null || shares !== null
          ? (likes ?? 0) + (comments ?? 0) + (shares ?? 0) : null,
        views,
        100,
      ), unit: "%",
      formula: "(likes + comments + shares) / views * 100", sourceKind,
      inputs: { likes, comments, shares, views }, sampleSize, clamp: { min: 0, max: 100 },
    }),
  ];
}

export function computeBusinessMetrics(input: BusinessInput): MetricResult[] {
  const revenue = finiteOrNull(input.revenue);
  const cost = finiteOrNull(input.cost);
  const views = finiteOrNull(input.views);
  const sourceKind = input.sourceKind ?? "manual";
  return [
    metric({
      metricId: "business.revenue", label: "收入", value: revenue, unit: "元",
      formula: "revenue", sourceKind, inputs: { revenue }, sampleSize: views ?? 0,
    }),
    metric({
      metricId: "business.cost", label: "成本", value: cost, unit: "元",
      formula: "cost", sourceKind, inputs: { cost }, sampleSize: views ?? 0,
    }),
    metric({
      metricId: "business.roi", label: "ROI", value: ratio(revenue, cost, 1), unit: "倍",
      formula: "revenue / cost", sourceKind, inputs: { revenue, cost }, sampleSize: views ?? 0,
    }),
    metric({
      metricId: "business.perTenThousandViews", label: "万播收益", value: ratio(revenue, views, 10000), unit: "元/万播",
      formula: "revenue / views * 10000", sourceKind, inputs: { revenue, views }, sampleSize: views ?? 0,
    }),
  ];
}

export function computeAudienceMetrics(input: AudienceInput): MetricResult[] {
  const newFollowers = finiteOrNull(input.newFollowers);
  const participants = finiteOrNull(input.participants);
  const views = finiteOrNull(input.views);
  const sourceKind = input.sourceKind ?? "manual";
  return [
    metric({
      metricId: "audience.newFollowerRate", label: "涨粉率", value: ratio(newFollowers, views, 100), unit: "%",
      formula: "newFollowers / views * 100", sourceKind,
      inputs: { newFollowers, views }, sampleSize: views ?? 0, clamp: { min: 0, max: 100 },
    }),
    metric({
      metricId: "audience.participationRate", label: "参与度", value: ratio(participants, views, 100), unit: "%",
      formula: "participants / views * 100", sourceKind,
      inputs: { participants, views }, sampleSize: views ?? 0, clamp: { min: 0, max: 100 },
    }),
  ];
}

export function computeOpsMetrics(input: OpsInput): MetricResult[] {
  const online = finiteOrNull(input.onlineCount);
  const total = finiteOrNull(input.totalCount);
  const sourceKind = input.sourceKind ?? "manual";
  return [
    metric({
      metricId: "ops.onlineCount", label: "上线数", value: online, unit: "部",
      formula: "onlineCount", sourceKind, inputs: { onlineCount: online }, sampleSize: total ?? 0,
    }),
    metric({
      metricId: "ops.onlineRate", label: "上线率", value: ratio(online, total, 100), unit: "%",
      formula: "onlineCount / totalCount * 100", sourceKind,
      inputs: { onlineCount: online, totalCount: total }, sampleSize: total ?? 0, clamp: { min: 0, max: 100 },
    }),
  ];
}