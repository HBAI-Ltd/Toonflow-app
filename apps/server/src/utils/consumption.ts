import type { Request } from "express";
import { mkdir, readFile } from "@toonflow/file";
import { dirname } from "node:path";
import { buildBusinessEnvelope, parseBusinessEnvelope } from "@toonflow/contracts";
import { validateConsumption, type ConsumptionRecord } from "@toonflow/publish";
import { lockWorkspaceFiles, resolveWorkspaceFile, writeWorkspaceFile } from "@/utils/workspace/files";
import { findPublishInLedger } from "@/utils/publishLedger";

// ACT: 消费记录统一存放 business/consumption.json，外层复用 business 信封，
// 单条记录的 fields 即 ConsumptionRecord。读取损坏文件返回 400，不静默覆盖。

const consumptionFile = "business/consumption.json";
const maxImportRows = 5000;

export type StoredConsumption = ConsumptionRecord & { linked?: boolean };

export interface ConsumptionReadResult {
  records: StoredConsumption[];
  missing: boolean;
  invalidCount: number;
}

export interface ConsumptionUpsertResult {
  committed: number;
  updated: number;
  rejected: { index: number; code: string; message: string }[];
  linked: number;
  records: StoredConsumption[];
}

function isNotFound(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === "ENOENT";
}

function corruptError(cause?: unknown) {
  return Object.assign(new Error("消费数据结构损坏，未覆盖原文件"), {
    status: 400,
    code: "CONSUMPTION_DATA_CORRUPT",
    cause,
  });
}

export async function readConsumption(req: Request, directory: string): Promise<ConsumptionReadResult> {
  const { path } = await resolveWorkspaceFile(req, directory, consumptionFile);
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (isNotFound(error)) return { records: [], missing: true, invalidCount: 0 };
    throw error;
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw corruptError(error);
  }
  const parsed = parseBusinessEnvelope(raw);
  if (!parsed.ok) throw corruptError(parsed.error);

  const records: StoredConsumption[] = [];
  let invalidCount = 0;
  for (const item of parsed.records) {
    const validated = validateConsumption(item.fields);
    if (!validated.ok) {
      // 旧记录或半成品不参与聚合，但保留在原文件中，不删除、不覆盖。
      invalidCount += 1;
      continue;
    }
    records.push(validated.record);
  }
  return { records, missing: false, invalidCount };
}

export async function writeConsumption(req: Request, directory: string, records: ConsumptionRecord[]): Promise<void> {
  const { path } = await resolveWorkspaceFile(req, directory, consumptionFile);
  await mkdir(dirname(path), { recursive: true });
  const envelope = buildBusinessEnvelope(records.map(record => ({
    id: record.id,
    title: `${record.projectId} / ${record.episodeId}`,
    status: record.source,
    createdAt: record.collectedAt,
    updatedAt: record.collectedAt,
    fields: record as unknown as Record<string, unknown>,
  })));
  const release = lockWorkspaceFiles([path]);
  try {
    await writeWorkspaceFile(path, JSON.stringify(envelope, null, 2));
  } finally {
    release();
  }
}

async function hasLinkedPublish(req: Request, directory: string, record: ConsumptionRecord) {
  if (!record.fingerprint) return false;
  const found = await findPublishInLedger(req, directory, {
    projectRef: record.projectId,
    fingerprint: record.fingerprint,
    platform: record.platform,
  });
  return !!found;
}

export async function annotateConsumption(req: Request, directory: string, records: ConsumptionRecord[]): Promise<StoredConsumption[]> {
  const result: StoredConsumption[] = [];
  for (const record of records) {
    result.push(await hasLinkedPublish(req, directory, record) ? { ...record, linked: true } : record);
  }
  return result;
}

export async function upsertConsumption(
  req: Request,
  directory: string,
  rows: unknown[],
): Promise<ConsumptionUpsertResult> {
  if (rows.length > maxImportRows) {
    throw Object.assign(new Error(`单次最多导入 ${maxImportRows} 行消费记录`), {
      status: 400,
      code: "CONSUMPTION_DATA_INVALID",
    });
  }
  const current = await readConsumption(req, directory);
  const existing = new Map(current.records.map(record => [record.id, record]));
  const rejected: ConsumptionUpsertResult["rejected"] = [];
  let committed = 0;
  let updated = 0;

  rows.forEach((row, index) => {
    const validated = validateConsumption(row);
    if (!validated.ok) {
      rejected.push({ index, code: validated.error.code, message: validated.error.message });
      return;
    }
    if (existing.has(validated.record.id)) updated += 1;
    else committed += 1;
    existing.set(validated.record.id, validated.record);
  });

  const records = [...existing.values()];
  if (committed || updated) await writeConsumption(req, directory, records);
  const annotated = await annotateConsumption(req, directory, records);
  return {
    committed,
    updated,
    rejected,
    linked: annotated.filter(record => record.linked).length,
    records: annotated,
  };
}