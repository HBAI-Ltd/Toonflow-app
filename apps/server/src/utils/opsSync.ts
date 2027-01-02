import type { Request } from "express";
import { readFile } from "@toonflow/file";
import { parseBusinessEnvelope } from "@toonflow/contracts";
import conf from "@/utils/conf";
import { resolveWorkspaceFile } from "@/utils/workspace/files";

// ACT: 运营同步默认关闭。未授权时不发任何网络请求、不写账号字段，
// 只返回 OPS_SYNC_UNAVAILABLE；平台 provider 待 ASM-L0-03 确认后接入。

const accountFile = "business/accountMatrix.json";

export interface OpsSyncInput {
  platform: string;
  accountRef: string;
}

export interface OpsSyncProvider {
  sync(input: OpsSyncInput, record: Record<string, unknown>): Promise<{
    fans?: number;
    verified?: string;
    health?: string;
    syncedAt: number;
  }>;
}

function unavailable() {
  return Object.assign(new Error("OPS_SYNC_UNAVAILABLE：运营同步未授权或未启用"), {
    status: 409,
    code: "OPS_SYNC_UNAVAILABLE",
  });
}

export function isOpsSyncEnabled() {
  const settings = conf.get("settings", {}) as { ops?: { syncEnabled?: unknown } };
  return settings.ops?.syncEnabled === true;
}

async function readAccountRecords(req: Request, directory: string) {
  const { path } = await resolveWorkspaceFile(req, directory, accountFile);
  try {
    const text = await readFile(path, "utf8");
    const parsed = parseBusinessEnvelope(JSON.parse(text) as unknown);
    if (!parsed.ok) return { records: [], corrupt: true };
    return { records: parsed.records, corrupt: false };
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return { records: [], corrupt: false };
    return { records: [], corrupt: true };
  }
}

export async function assertOpsAccountExists(req: Request, directory: string, input: OpsSyncInput) {
  const { records, corrupt } = await readAccountRecords(req, directory);
  if (corrupt) {
    throw Object.assign(new Error("账号数据损坏，未执行同步"), { status: 400, code: "OPS_DATA_CORRUPT" });
  }
  return records.some(record =>
    record.fields.platform === input.platform && record.fields.accountRef === input.accountRef);
}

export async function syncOpsAccount(req: Request, directory: string, input: OpsSyncInput) {
  if (!isOpsSyncEnabled()) throw unavailable();
  const exists = await assertOpsAccountExists(req, directory, input);
  if (!exists) {
    throw Object.assign(new Error("账号不存在"), { status: 404, code: "OPS_ACCOUNT_NOT_FOUND" });
  }
  // 默认 provider 未接入平台，仍然返回不可用；不写任何账号字段。
  throw unavailable();
}