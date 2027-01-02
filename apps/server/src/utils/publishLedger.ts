import type { Request } from "express";
import { readFile } from "@toonflow/file";
import {
  advancePublishStatus, createPublishLedger, findPublishRecord, upsertPublishRecord,
  type PlatformCode, type PublishLedger, type PublishLedgerStatus, type PublishRecord,
} from "@toonflow/publish";
import { lockWorkspaceFiles, resolveWorkspaceFile, writeWorkspaceFile } from "@/utils/workspace/files";

const ledgerFile = "publishLedger.json";

function isNotFound(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === "ENOENT" || (error as { status?: number })?.status === 404;
}

function isValidLedger(value: unknown): value is PublishLedger {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Partial<PublishLedger>;
  return record.toonflowPublishLedger === true && record.version === 1 && Array.isArray(record.records);
}

export type PublishKey = Pick<PublishRecord, "projectRef" | "fingerprint" | "platform">;

export async function readPublishLedger(req: Request, directory: string): Promise<PublishLedger> {
  const { path } = await resolveWorkspaceFile(req, directory, ledgerFile);
  try {
    const text = await readFile(path, "utf8");
    const raw = JSON.parse(text) as unknown;
    return isValidLedger(raw) ? raw : createPublishLedger();
  } catch (error) {
    if (isNotFound(error)) return createPublishLedger();
    throw Object.assign(new Error("发布账本读取失败，请先修复 publishLedger.json"), { status: 400, cause: error });
  }
}

async function writePublishLedger(req: Request, directory: string, ledger: PublishLedger) {
  const { path } = await resolveWorkspaceFile(req, directory, ledgerFile);
  const release = lockWorkspaceFiles([path]);
  try {
    await writeWorkspaceFile(path, JSON.stringify(ledger, null, 2));
  } finally {
    release();
  }
}

export async function upsertPublishInLedger(
  req: Request,
  directory: string,
  input: PublishKey & { status?: PublishLedgerStatus; simulated?: boolean; platformPostId?: string; publishUrl?: string },
) {
  const ledger = await readPublishLedger(req, directory);
  const result = upsertPublishRecord(ledger.records, input);
  if (result.existed) return result;
  const record: PublishRecord = {
    ...result.record,
    ...(input.simulated ? { simulated: true } : {}),
    ...(input.platformPostId ? { platformPostId: input.platformPostId } : {}),
    ...(input.publishUrl ? { publishUrl: input.publishUrl } : {}),
  };
  await writePublishLedger(req, directory, { ...ledger, records: [...ledger.records, record] });
  return { record, existed: false };
}

export async function advancePublishInLedger(req: Request, directory: string, key: PublishKey, next: PublishLedgerStatus) {
  const ledger = await readPublishLedger(req, directory);
  const record = findPublishRecord(ledger.records, key);
  if (!record) throw Object.assign(new Error("发布记录不存在"), { status: 404 });
  const advanced = advancePublishStatus(record, next);
  await writePublishLedger(req, directory, {
    ...ledger,
    records: ledger.records.map(item => item === record ? advanced : item),
  });
  return advanced;
}

export async function findPublishInLedger(req: Request, directory: string, key: PublishKey) {
  const ledger = await readPublishLedger(req, directory);
  return findPublishRecord(ledger.records, key);
}

export type { PublishLedgerStatus, PlatformCode };