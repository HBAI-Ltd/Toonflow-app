// ACT: 步骤状态的唯一派生纯函数。模板、进度条、门控与跳转都复用它，
// 避免「界面显示完成、门控仍未确认」的双轨。不 import store、无副作用。

export type StageKind = "text" | "asset" | "video";

export type StageState =
  | "idle"
  | "running"
  | "pendingConfirm"
  | "confirmed"
  | "blocked"
  | "stale"
  | "failed";

export type TextStepStatus = "idle" | "generating" | "pendingConfirm" | "done" | "failed" | "interrupted";
export type ShotVideoStatus = "pending" | "generating" | "generated" | "failed" | "stale";

export interface StageDeriveInput {
  key: string;
  kind: StageKind;
  textStatus?: TextStepStatus;
  textConfirmed?: boolean;
  /** 服务端资产门控结果；undefined 表示尚未判定 */
  gateResult?: { decision: "allow" | "block"; reasonCodes: string[] };
  /** 资产锁定是否已确认 */
  assetLocked?: boolean;
  shotVideos?: { status: ShotVideoStatus }[];
}

export interface StageDerived {
  state: StageState;
  reason?: string;
}

export function deriveStageState(input: StageDeriveInput): StageDerived {
  if (input.kind === "text") {
    if (input.textStatus === "generating") return { state: "running" };
    if (input.textStatus === "failed") return { state: "failed", reason: "TEXT_STEP_FAILED" };
    if (input.textStatus === "interrupted") return { state: "pendingConfirm", reason: "TEXT_STEP_INTERRUPTED" };
    if (input.textStatus === "pendingConfirm") return { state: "pendingConfirm", reason: "TEXT_STEP_UNCONFIRMED" };
    if (input.textStatus === "done") {
      return input.textConfirmed ? { state: "confirmed" } : { state: "pendingConfirm", reason: "TEXT_STEP_UNCONFIRMED" };
    }
    return { state: "idle" };
  }

  if (input.kind === "asset") {
    if (!input.gateResult) return { state: "idle", reason: "ASSET_GATE_NOT_EVALUATED" };
    if (input.gateResult.decision === "block") {
      return { state: "blocked", reason: input.gateResult.reasonCodes[0] ?? "ASSET_GATE_BLOCKED" };
    }
    if (input.assetLocked) return { state: "confirmed" };
    return { state: "pendingConfirm", reason: "ASSET_LOCK_UNCONFIRMED" };
  }

  const videos = input.shotVideos ?? [];
  if (!videos.length) return { state: "idle", reason: "NO_SHOT_VIDEOS" };
  if (videos.some(video => video.status === "stale")) return { state: "stale", reason: "SHOT_VIDEO_STALE" };
  if (videos.some(video => video.status === "failed")) return { state: "failed", reason: "SHOT_VIDEO_FAILED" };
  if (videos.some(video => video.status === "generating")) return { state: "running" };
  if (videos.every(video => video.status === "generated")) return { state: "confirmed" };
  return { state: "pendingConfirm", reason: "SHOT_VIDEO_PENDING" };
}

/** 只有 confirmed 计入完成；asset/video 未确认不计。 */
export function isStageDone(derived: StageDerived): boolean {
  return derived.state === "confirmed";
}