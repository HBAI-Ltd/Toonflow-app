import { platformCodes, type PlatformCode } from "./types";

// ACT: 消费记录是「发布→消费→反馈」链路的唯一事实来源。
// 缺失字段必须报错，不能补 0（见 REQ-LOOP-CON-02 / REQ-LOOP-CON-06）。

export type ConsumptionSource = "platform" | "file" | "manual";

export interface Interactions {
  likes: number;
  comments: number;
  shares: number;
}

export interface RetentionPoint {
  /** 相对单集开始的时间点（秒） */
  second: number;
  /** 该点仍观看的比例 0–100 */
  rate: number;
}

export interface ConsumptionRecord {
  /** 幂等键，由 consumptionIdempotencyKey 生成 */
  id: string;
  platform: PlatformCode;
  projectId: string;
  episodeId: string;
  source: ConsumptionSource;
  windowStart: number;
  windowEnd: number;
  views: number;
  completedViews: number;
  totalWatchSeconds: number;
  /** 单集时长，用于校验平均观看时长 */
  episodeDurationSeconds?: number;
  interactions: Interactions;
  retention: RetentionPoint[];
  collectedAt: number;
  /** 可选：发布指纹，用于把消费记录关联到发布台账 */
  fingerprint?: string;
  /** 平台原始字段，未映射前保留 */
  sourceRaw?: Record<string, unknown>;
}

export type ConsumptionValidationError = { code: string; message: string };
export type ConsumptionValidation =
  | { ok: true; record: ConsumptionRecord }
  | { ok: false; error: ConsumptionValidationError };

export interface ConsumptionSummary {
  views: number;
  completedViews: number;
  completionRate: number | null;
  totalWatchSeconds: number;
  averageWatchSeconds: number | null;
  interactionRate: number | null;
  sampleSize: number;
  sources: ConsumptionSource[];
  /** 任一条记录来自平台真实数据时为 real，否则按文件/手工推导 */
  sourceKind: "real" | "manual" | "missing";
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function nonNegativeNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function positiveInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;
}

export function consumptionIdempotencyKey(input: {
  platform: PlatformCode;
  projectId: string;
  episodeId: string;
  windowStart: number;
  windowEnd: number;
}): string {
  return [input.platform, input.projectId, input.episodeId, input.windowStart, input.windowEnd]
    .map(part => String(part).replace(/[|\s]/g, "_"))
    .join("|");
}

export function validateConsumption(input: unknown): ConsumptionValidation {
  if (!isObject(input)) {
    return { ok: false, error: { code: "CONSUMPTION_NOT_OBJECT", message: "消费记录不是对象" } };
  }
  const platform = platformCodes.safeParse(input.platform);
  if (!platform.success) {
    return { ok: false, error: { code: "CONSUMPTION_PLATFORM_INVALID", message: "平台代码不在支持列表" } };
  }
  const projectId = typeof input.projectId === "string" ? input.projectId.trim() : "";
  const episodeId = typeof input.episodeId === "string" ? input.episodeId.trim() : "";
  if (!projectId || !episodeId) {
    return { ok: false, error: { code: "CONSUMPTION_SUBJECT_MISSING", message: "缺少项目或单集标识" } };
  }
  const source = input.source;
  if (source !== "platform" && source !== "file" && source !== "manual") {
    return { ok: false, error: { code: "CONSUMPTION_SOURCE_INVALID", message: "来源必须是平台、文件或手工" } };
  }
  const views = positiveInteger(input.views);
  const completedViews = positiveInteger(input.completedViews);
  const totalWatchSeconds = nonNegativeNumber(input.totalWatchSeconds);
  const windowStart = nonNegativeNumber(input.windowStart);
  const windowEnd = nonNegativeNumber(input.windowEnd);
  const collectedAt = nonNegativeNumber(input.collectedAt);
  if (views === undefined || completedViews === undefined || totalWatchSeconds === undefined
    || windowStart === undefined || windowEnd === undefined || collectedAt === undefined) {
    return { ok: false, error: { code: "CONSUMPTION_FIELD_MISSING", message: "播放、观看时长、窗口或采集时间缺失或为负" } };
  }
  if (completedViews > views) {
    return { ok: false, error: { code: "CONSUMPTION_COMPLETION_EXCEEDS_VIEWS", message: "完播数不能大于播放量" } };
  }
  if (views > 0 && completedViews / views * 100 > 100) {
    return { ok: false, error: { code: "CONSUMPTION_COMPLETION_OUT_OF_RANGE", message: "完播率需在 0–100 之间" } };
  }
  if (windowEnd <= windowStart) {
    return { ok: false, error: { code: "CONSUMPTION_WINDOW_INVALID", message: "窗口结束必须晚于开始" } };
  }
  if (windowEnd > collectedAt) {
    return { ok: false, error: { code: "CONSUMPTION_WINDOW_AFTER_COLLECT", message: "窗口结束不能晚于采集时间" } };
  }
  const duration = input.episodeDurationSeconds === undefined ? undefined : nonNegativeNumber(input.episodeDurationSeconds);
  if (views > 0 && duration !== undefined && duration > 0 && totalWatchSeconds / views > duration) {
    return { ok: false, error: { code: "CONSUMPTION_WATCH_EXCEEDS_DURATION", message: "平均观看时长超过单集时长" } };
  }
  const rawInteractions = isObject(input.interactions) ? input.interactions : {};
  const likes = positiveInteger(rawInteractions.likes);
  const comments = positiveInteger(rawInteractions.comments);
  const shares = positiveInteger(rawInteractions.shares);
  if (likes === undefined || comments === undefined || shares === undefined) {
    return { ok: false, error: { code: "CONSUMPTION_INTERACTION_INVALID", message: "互动数据缺失或为负" } };
  }
  const retention: RetentionPoint[] = [];
  if (input.retention !== undefined) {
    if (!Array.isArray(input.retention)) {
      return { ok: false, error: { code: "CONSUMPTION_RETENTION_INVALID", message: "留存曲线必须是数组" } };
    }
    for (const point of input.retention) {
      if (!isObject(point)) {
        return { ok: false, error: { code: "CONSUMPTION_RETENTION_INVALID", message: "留存在点必须是对象" } };
      }
      const second = nonNegativeNumber(point.second);
      const rate = nonNegativeNumber(point.rate);
      if (second === undefined || rate === undefined || rate > 100) {
        return { ok: false, error: { code: "CONSUMPTION_RETENTION_INVALID", message: "留存时间点或比例不合法" } };
      }
      retention.push({ second, rate });
    }
  }
  return {
    ok: true,
    record: {
      id: consumptionIdempotencyKey({ platform: platform.data, projectId, episodeId, windowStart, windowEnd }),
      platform: platform.data,
      projectId,
      episodeId,
      source,
      windowStart,
      windowEnd,
      views,
      completedViews,
      totalWatchSeconds,
      ...(duration !== undefined ? { episodeDurationSeconds: duration } : {}),
      interactions: { likes, comments, shares },
      retention,
      collectedAt,
      ...(typeof input.fingerprint === "string" && input.fingerprint ? { fingerprint: input.fingerprint } : {}),
      ...(isObject(input.sourceRaw) ? { sourceRaw: input.sourceRaw } : {}),
    },
  };
}

export function aggregateConsumption(
  records: ConsumptionRecord[],
  range: { start?: number; end?: number } = {},
): ConsumptionSummary {
  const filtered = records.filter(record =>
    (range.start === undefined || record.windowStart >= range.start)
    && (range.end === undefined || record.windowEnd <= range.end));
  const views = filtered.reduce((sum, record) => sum + record.views, 0);
  const completedViews = filtered.reduce((sum, record) => sum + record.completedViews, 0);
  const totalWatchSeconds = filtered.reduce((sum, record) => sum + record.totalWatchSeconds, 0);
  const interactions = filtered.reduce(
    (sum, record) => sum + record.interactions.likes + record.interactions.comments + record.interactions.shares,
    0,
  );
  const sources = Array.from(new Set(filtered.map(record => record.source)));
  const sourceKind = sources.includes("platform") ? "real" : filtered.length ? "manual" : "missing";
  return {
    views,
    completedViews,
    completionRate: views > 0 ? completedViews / views * 100 : null,
    totalWatchSeconds,
    averageWatchSeconds: views > 0 ? totalWatchSeconds / views : null,
    interactionRate: views > 0 ? interactions / views * 100 : null,
    sampleSize: filtered.length,
    sources,
    sourceKind,
  };
}