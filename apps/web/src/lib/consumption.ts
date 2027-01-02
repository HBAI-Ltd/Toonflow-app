import http from "@/lib/http";

// ACT: 前端消费看板数据入口。统一复用 @/lib/http，不直接拼 /api/consumption。
// 类型在此本地声明，避免让前端对 @toonflow/publish 产生运行时依赖。

export interface ConsumptionRecord {
  id: string;
  platform: string;
  projectId: string;
  episodeId: string;
  source: string;
  windowStart: number;
  windowEnd: number;
  views: number;
  completedViews: number;
  totalWatchSeconds: number;
  collectedAt: number;
  linked?: boolean;
  interactions?: { likes: number; comments: number; shares: number };
  retention?: { second: number; rate: number }[];
  episodeDurationSeconds?: number;
  [key: string]: unknown;
}

export interface ConsumptionQuery {
  directory: string;
  projectRef?: string;
  platform?: string;
  episodeId?: string;
  start?: number;
  end?: number;
}

export interface ConsumptionListResult {
  records: ConsumptionRecord[];
  metrics: unknown[];
  missing: string[];
  sources: string[];
  sampleSize: number;
}

export async function listConsumption(query: ConsumptionQuery): Promise<ConsumptionListResult> {
  return http<ConsumptionListResult>({ method: "GET", url: "/api/consumption/list", params: query });
}

export interface ConsumptionImportInput {
  directory: string;
  projectRef: string;
  source: "file" | "manual";
  rows: Record<string, unknown>[];
  fingerprint?: string;
}

export async function importConsumption(input: ConsumptionImportInput) {
  return http<{ committed: number; updated: number; rejected: unknown[] }>({
    method: "POST",
    url: "/api/consumption/import",
    data: input,
  });
}

export interface ConsumptionBackfillInput {
  directory: string;
  projectRef: string;
  fingerprint?: string;
  rows: Record<string, unknown>[];
}

export async function backfillConsumption(input: ConsumptionBackfillInput) {
  return http<{ committed: number; updated: number; rejected: unknown[] }>({
    method: "POST",
    url: "/api/consumption/backfill",
    data: input,
  });
}