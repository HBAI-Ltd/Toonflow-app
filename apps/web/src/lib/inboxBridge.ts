import useBusinessDocument from "@/lib/businessDocument";
import type { BusinessModuleKey, BusinessRecord } from "@/lib/businessRecords";

export const inboxTargets = ["storyboard", "director", "audio", "release", "schedule", "traffic", "crisis"] as const;
export type InboxTarget = typeof inboxTargets[number];

export interface InboxArtifact {
  title: string;
  module?: BusinessModuleKey;
  status?: string;
  fields?: Record<string, unknown>;
}

export interface DispatchResult {
  target: InboxTarget;
  ok: boolean;
  id?: string;
  error?: string;
}

export interface DispatchInboxResult {
  results: DispatchResult[];
  partial: boolean;
  code?: "DISPATCH_PARTIAL";
  pendingCount: number;
}

function targetLabel(target: InboxTarget) {
  const labels: Record<InboxTarget, string> = {
    storyboard: "分镜", director: "导演中枢", audio: "音频", release: "发布",
    schedule: "档期", traffic: "投流", crisis: "舆情",
  };
  return labels[target];
}

export async function dispatchInbox(input: {
  directory: string;
  projectName?: string;
  artifacts: InboxArtifact[];
  targets: readonly InboxTarget[];
}): Promise<DispatchInboxResult> {
  const results: DispatchResult[] = [];
  let pendingCount = 0;
  for (const target of input.targets) {
    try {
      const document = useBusinessDocument(input.directory, target);
      const records = await document.readAll();
      const now = Date.now();
      const archived = records.map(record => record.status === "new"
        ? { ...record, status: "archived", updatedAt: now }
        : record);
      const record: BusinessRecord = {
        id: crypto.randomUUID(),
        title: `${input.projectName?.trim() || "未命名项目"} · ${targetLabel(target)}`,
        status: "new",
        createdAt: now,
        updatedAt: now,
        fields: { target, artifacts: input.artifacts },
      };
      await document.write([...archived, record]);
      results.push({ target, ok: true, id: record.id });
      pendingCount += 1;
    } catch (error) {
      results.push({ target, ok: false, error: error instanceof Error ? error.message : "分发失败" });
    }
  }
  const failed = results.filter(result => !result.ok).length;
  return {
    results,
    partial: failed > 0 && failed < results.length,
    ...(failed > 0 ? { code: "DISPATCH_PARTIAL" as const } : {}),
    pendingCount,
  };
}

export async function latestInbox(directory: string, target: InboxTarget): Promise<BusinessRecord | undefined> {
  try {
    const records = await useBusinessDocument(directory, target).readAll();
    return records.filter(record => record.status === "new").at(-1);
  } catch {
    return undefined;
  }
}

export async function pendingInboxCount(directory: string, target: InboxTarget): Promise<number> {
  try {
    const records = await useBusinessDocument(directory, target).readAll();
    return records.filter(record => record.status === "new").length;
  } catch {
    return 0;
  }
}

export async function markInboxRead(directory: string, target: InboxTarget, id: string): Promise<boolean> {
  const document = useBusinessDocument(directory, target);
  const records = await document.readAll();
  const index = records.findIndex(record => record.id === id);
  if (index < 0) return false;
  const next = [...records];
  next[index] = { ...next[index]!, status: "read", updatedAt: Date.now() };
  await document.write(next);
  return true;
}