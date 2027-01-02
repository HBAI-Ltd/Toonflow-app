import type { Request } from "express";
import { mkdir, readFile, writeAtomic } from "@toonflow/file";
import { dirname } from "node:path";
import {
  buildBusinessEnvelope,
  computeAudienceMetrics,
  computeBusinessMetrics,
  computePlaybackMetrics,
  parseBusinessEnvelope,
  type BusinessRecordShape,
  type MetricResult,
} from "@toonflow/contracts";
import { aggregateConsumption, validateConsumption, type ConsumptionRecord } from "@toonflow/publish";
import { lockWorkspaceFiles, resolveWorkspaceFile } from "@/utils/workspace/files";
import { readPublishLedger } from "@/utils/publishLedger";

// ACT: 反馈快照是 insight 的唯一写入方。源缺失写入 missingSources，不伪造 0 指标。
// 快照以单条记录覆盖 business/insight.json，不删除其它业务记录。

const insightFile = "business/insight.json";
const snapshotRecordId = "feedback-snapshot";

export interface FeedbackSnapshot {
  toonflowFeedback: true;
  version: 1;
  projectRef: string;
  generatedAt: number;
  window: { start?: number; end?: number };
  consumption: MetricResult[];
  business: MetricResult[];
  audience: MetricResult[];
  ops: MetricResult[];
  publishStatus: { online: number; filed: number; draft: number };
  inspection: { connectedSources: number; missingSources: number };
  missingSources: string[];
  sourceKinds: Record<string, string>;
}

interface ReadResult {
  records: BusinessRecordShape[];
  missing: boolean;
  corrupt: boolean;
}

async function readBusinessRecords(req: Request, directory: string, file: string): Promise<ReadResult> {
  const { path } = await resolveWorkspaceFile(req, directory, file);
  try {
    const parsed = parseBusinessEnvelope(JSON.parse(await readFile(path, "utf8")) as unknown);
    if (!parsed.ok) return { records: [], missing: false, corrupt: true };
    return { records: parsed.records, missing: false, corrupt: false };
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return { records: [], missing: true, corrupt: false };
    if (error instanceof SyntaxError) return { records: [], missing: false, corrupt: true };
    throw error;
  }
}

function sumField(records: BusinessRecordShape[], field: string) {
  return records.reduce((sum, record) => {
    const value = record.fields[field];
    return sum + (typeof value === "number" && Number.isFinite(value) ? value : 0);
  }, 0);
}

function opsMetrics(active: number, total: number, sourceKind: "real" | "manual" | "missing"): MetricResult[] {
  return [
    {
      metricId: "ops.activeAccounts", label: "活跃账号数", value: total ? active : null, unit: "个",
      formula: "accountMatrix(status=opened)", sourceKind, inputs: { active: total ? active : null }, sampleSize: total, auditable: total > 0,
    },
    {
      metricId: "ops.activeRate", label: "活跃账号率", value: total ? active / total * 100 : null, unit: "%",
      formula: "activeAccounts / totalAccounts * 100", sourceKind,
      inputs: { active: total ? active : null, total: total || null }, sampleSize: total, auditable: total > 0,
    },
  ];
}

export async function buildFeedbackSnapshot(
  req: Request,
  directory: string,
  input: { projectRef: string; window?: { start?: number; end?: number } },
): Promise<FeedbackSnapshot> {
  const missingSources: string[] = [];
  const sourceKinds: Record<string, string> = {};

  const consumptionRead = await readBusinessRecords(req, directory, "business/consumption.json");
  if (consumptionRead.missing) missingSources.push("consumption");
  if (consumptionRead.corrupt) {
    throw Object.assign(new Error("消费数据损坏，未生成反馈快照"), { status: 400, code: "FEEDBACK_SOURCE_CORRUPT" });
  }
  const consumption: ConsumptionRecord[] = [];
  for (const item of consumptionRead.records) {
    const validated = validateConsumption(item.fields);
    if (validated.ok) consumption.push(validated.record);
  }
  const summary = aggregateConsumption(consumption, input.window ?? {});
  sourceKinds.consumption = summary.sourceKind;

  const bizRead = await readBusinessRecords(req, directory, "business/biz.json");
  if (bizRead.missing) missingSources.push("biz");
  const revenue = sumField(bizRead.records, "revenue");
  const cost = sumField(bizRead.records, "cost");
  sourceKinds.biz = bizRead.records.length ? "manual" : "missing";

  const fansRead = await readBusinessRecords(req, directory, "business/fans.json");
  if (fansRead.missing) missingSources.push("fans");
  const newFollowers = sumField(fansRead.records, "fansGain");
  sourceKinds.fans = fansRead.records.length ? "manual" : "missing";

  const accountsRead = await readBusinessRecords(req, directory, "business/accountMatrix.json");
  if (accountsRead.missing) missingSources.push("accountMatrix");
  const activeAccounts = accountsRead.records.filter(record => record.status === "opened").length;
  sourceKinds.accounts = accountsRead.records.length ? "manual" : "missing";

  const scheduleRead = await readBusinessRecords(req, directory, "business/schedule.json");
  if (scheduleRead.missing) missingSources.push("schedule");
  sourceKinds.schedule = scheduleRead.records.length ? "manual" : "missing";

  let ledger = { records: [] as { status: string }[] };
  try {
    ledger = await readPublishLedger(req, directory);
  } catch (cause) {
    // readPublishLedger 对文件不存在返回空账本，能到这里说明文件损坏。
    throw Object.assign(new Error("发布台账损坏，未生成反馈快照"), {
      status: 400,
      code: "FEEDBACK_SOURCE_CORRUPT",
      cause,
    });
  }
  const publishStatus = {
    online: ledger.records.filter(record => record.status === "online").length,
    filed: ledger.records.filter(record => record.status === "filed").length,
    draft: ledger.records.filter(record => record.status === "draft").length,
  };
  sourceKinds.publish = ledger.records.length ? "real" : "missing";

  const consumptionMetrics = computePlaybackMetrics({
    views: summary.views,
    completedViews: summary.completedViews,
    totalWatchSeconds: summary.totalWatchSeconds,
    sourceKind: summary.sourceKind === "real" ? "real" : summary.sampleSize ? "manual" : "missing",
    sampleSize: summary.sampleSize,
  });
  const businessMetrics = computeBusinessMetrics({
    revenue: bizRead.records.length ? revenue : null,
    cost: bizRead.records.length ? cost : null,
    views: summary.views || null,
    sourceKind: sourceKinds.biz === "manual" ? "manual" : "missing",
  });
  const audienceMetrics = computeAudienceMetrics({
    newFollowers: fansRead.records.length ? newFollowers : null,
    views: summary.views || null,
    sourceKind: sourceKinds.fans === "manual" ? "manual" : "missing",
  });

  return {
    toonflowFeedback: true,
    version: 1,
    projectRef: input.projectRef,
    generatedAt: Date.now(),
    window: input.window ?? {},
    consumption: consumptionMetrics,
    business: businessMetrics,
    audience: audienceMetrics,
    ops: opsMetrics(activeAccounts, accountsRead.records.length, sourceKinds.accounts === "manual" ? "manual" : "missing"),
    publishStatus,
    inspection: {
      connectedSources: 6 - missingSources.length,
      missingSources: missingSources.length,
    },
    missingSources,
    sourceKinds,
  };
}

export async function refreshFeedback(
  req: Request,
  directory: string,
  input: { projectRef: string; window?: { start?: number; end?: number } },
): Promise<{ snapshot: FeedbackSnapshot; written: true }> {
  const snapshot = await buildFeedbackSnapshot(req, directory, input);
  const { path } = await resolveWorkspaceFile(req, directory, insightFile);
  await mkdir(dirname(path), { recursive: true });
  const now = snapshot.generatedAt;
  const envelope = buildBusinessEnvelope([{
    id: snapshotRecordId,
    title: "反馈快照",
    status: "generated",
    createdAt: now,
    updatedAt: now,
    fields: snapshot as unknown as Record<string, unknown>,
  }]);
  const release = lockWorkspaceFiles([path]);
  try {
    await writeAtomic(path, JSON.stringify(envelope, null, 2));
  } catch (cause) {
    throw Object.assign(new Error("反馈快照写入失败"), { status: 500, code: "FEEDBACK_WRITE_FAILED", cause });
  } finally {
    release();
  }
  return { snapshot, written: true };
}

export async function readFeedbackSnapshot(
  req: Request,
  directory: string,
): Promise<{ snapshot: FeedbackSnapshot | null; missing: string[] }> {
  const read = await readBusinessRecords(req, directory, insightFile);
  if (read.missing) return { snapshot: null, missing: ["not-generated"] };
  if (read.corrupt) {
    throw Object.assign(new Error("反馈快照数据损坏"), { status: 400, code: "FEEDBACK_SOURCE_CORRUPT" });
  }
  const record = read.records.find(item => item.id === snapshotRecordId);
  if (!record) return { snapshot: null, missing: ["not-generated"] };
  return { snapshot: record.fields as unknown as FeedbackSnapshot, missing: [] };
}

export { insightFile };