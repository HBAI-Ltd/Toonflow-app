import http from "@/lib/http";

// ACT: 智能驾驶舱只读反馈快照；刷新由服务端写入 business/insight.json。

export interface FeedbackMetric {
  metricId: string;
  label: string;
  value: number | null;
  unit: string;
  formula: string;
  sourceKind: "real" | "manual" | "estimate" | "missing";
  sampleSize: number;
  auditable: boolean;
}

export interface FeedbackSnapshot {
  toonflowFeedback: true;
  version: 1;
  projectRef: string;
  generatedAt: number;
  window: { start?: number; end?: number };
  consumption: FeedbackMetric[];
  business: FeedbackMetric[];
  audience: FeedbackMetric[];
  ops: FeedbackMetric[];
  publishStatus: { online: number; filed: number; draft: number };
  inspection: { connectedSources: number; missingSources: number };
  missingSources: string[];
  sourceKinds: Record<string, string>;
}

export async function getFeedbackSnapshot(directory: string) {
  return http<{ snapshot: FeedbackSnapshot | null; missing: string[] }>({
    method: "GET",
    url: "/api/feedback/snapshot",
    params: { directory },
  });
}

export async function refreshFeedback(directory: string, projectRef: string) {
  return http<{ snapshot: FeedbackSnapshot; written: true }>({
    method: "POST",
    url: "/api/feedback/refresh",
    data: { directory, projectRef },
  });
}