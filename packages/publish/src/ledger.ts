import type { PlatformCode } from "./types";

export type PublishLedgerStatus = "draft" | "filed" | "online";

export interface PublishHistoryEntry {
  status: PublishLedgerStatus;
  at: number;
}

export interface PublishRecord {
  projectRef: string;
  fingerprint: string;
  platform: PlatformCode;
  status: PublishLedgerStatus;
  createdAt: number;
  updatedAt: number;
  simulated?: boolean;
  platformPostId?: string;
  publishUrl?: string;
  history: PublishHistoryEntry[];
}

export interface PublishLedger {
  toonflowPublishLedger: true;
  version: 1;
  records: PublishRecord[];
}

export interface UpsertPublishResult {
  record: PublishRecord;
  existed: boolean;
}

const statusOrder: Record<PublishLedgerStatus, number> = { draft: 0, filed: 1, online: 2 };

export function createPublishLedger(records: PublishRecord[] = []): PublishLedger {
  return { toonflowPublishLedger: true, version: 1, records };
}

export function publishIdempotencyKey(input: Pick<PublishRecord, "projectRef" | "fingerprint" | "platform">) {
  return [input.projectRef, input.fingerprint, input.platform].join("::");
}

export function findPublishRecord(records: readonly PublishRecord[], input: Pick<PublishRecord, "projectRef" | "fingerprint" | "platform">) {
  const key = publishIdempotencyKey(input);
  return records.find(record => publishIdempotencyKey(record) === key);
}

export function upsertPublishRecord(
  records: readonly PublishRecord[],
  input: Pick<PublishRecord, "projectRef" | "fingerprint" | "platform"> & { status?: PublishLedgerStatus },
): UpsertPublishResult {
  const existing = findPublishRecord(records, input);
  if (existing) return { record: existing, existed: true };
  const now = Date.now();
  const status = input.status ?? "draft";
  return {
    existed: false,
    record: {
      projectRef: input.projectRef,
      fingerprint: input.fingerprint,
      platform: input.platform,
      status,
      createdAt: now,
      updatedAt: now,
      history: [{ status, at: now }],
    },
  };
}

export function advancePublishStatus(record: PublishRecord, next: PublishLedgerStatus): PublishRecord {
  const current = statusOrder[record.status];
  const target = statusOrder[next];
  if (target !== current + 1) {
    throw Object.assign(new Error(`发布状态不能从 ${record.status} 变更为 ${next}，只允许 draft→filed→online`), {
      code: "PUBLISH_BLOCKED",
      status: 409,
    });
  }
  const at = Date.now();
  return {
    ...record,
    status: next,
    updatedAt: at,
    history: [...record.history, { status: next, at }],
  };
}