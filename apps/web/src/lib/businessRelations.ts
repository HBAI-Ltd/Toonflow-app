import type { BusinessRecord } from "@/lib/businessDocument";

// ACT: 运营记录与内容的关联查询。单项目 ≤500 条内存聚合，不新建索引文件。

export interface ContentRef {
  projectRef: string;
  episodeId?: string;
  shotId?: string;
  accountId?: string;
}

function contentRefOf(record: BusinessRecord): Partial<ContentRef> {
  const raw = record.fields.contentRef;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const value = raw as Record<string, unknown>;
  return {
    ...(typeof value.projectRef === "string" ? { projectRef: value.projectRef } : {}),
    ...(typeof value.episodeId === "string" ? { episodeId: value.episodeId } : {}),
    ...(typeof value.shotId === "string" ? { shotId: value.shotId } : {}),
    ...(typeof value.accountId === "string" ? { accountId: value.accountId } : {}),
  };
}

export function byContent(
  recordsByModule: Record<string, BusinessRecord[]>,
  contentRef: ContentRef,
): { module: string; record: BusinessRecord }[] {
  const matches: { module: string; record: BusinessRecord }[] = [];
  for (const [module, records] of Object.entries(recordsByModule)) {
    for (const record of records) {
      const attached = contentRefOf(record);
      if (attached.projectRef !== contentRef.projectRef) continue;
      if (contentRef.episodeId && attached.episodeId && attached.episodeId !== contentRef.episodeId) continue;
      if (contentRef.shotId && attached.shotId && attached.shotId !== contentRef.shotId) continue;
      if (contentRef.accountId && attached.accountId && attached.accountId !== contentRef.accountId) continue;
      matches.push({ module, record });
    }
  }
  return matches;
}

export function staleOf(
  record: BusinessRecord,
  now: number,
  defaultTtlMs: number,
): { stale: boolean; ageMs: number | null; lastSyncedAt: number | null } {
  const synced = typeof record.fields.lastSyncedAt === "number" ? record.fields.lastSyncedAt : null;
  if (synced === null) return { stale: true, ageMs: null, lastSyncedAt: null };
  const ttl = typeof record.fields.staleAfterMs === "number" ? record.fields.staleAfterMs : defaultTtlMs;
  const ageMs = Math.max(0, now - synced);
  return { stale: ageMs > ttl, ageMs, lastSyncedAt: synced };
}

export function scheduleOfRelease(releaseRecord: BusinessRecord, schedules: BusinessRecord[]): BusinessRecord[] {
  const fingerprint = typeof releaseRecord.fields.fingerprint === "string" ? releaseRecord.fields.fingerprint : "";
  const projectRef = contentRefOf(releaseRecord).projectRef;
  return schedules.filter(record => {
    const linkedFingerprint = typeof record.fields.releaseFingerprint === "string" ? record.fields.releaseFingerprint : "";
    if (fingerprint && linkedFingerprint === fingerprint) return true;
    const attached = contentRefOf(record);
    return !!projectRef && attached.projectRef === projectRef;
  });
}