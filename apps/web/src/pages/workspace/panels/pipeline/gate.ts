import type { PipelineArtifact } from "@toonflow/screenplay";

export type PipelineStepKey = "concept" | "script" | "storyboard" | "art" | "audio" | "packaging" | "distribution";

export const stepOrder: PipelineStepKey[] = ["concept", "script", "storyboard", "art", "audio", "packaging", "distribution"];

export const stepDependsOn: Record<PipelineStepKey, PipelineStepKey[]> = {
  concept: [],
  script: ["concept"],
  storyboard: ["script"],
  art: ["storyboard"],
  audio: ["art"],
  packaging: ["audio"],
  distribution: ["packaging"],
};

export type GateStatus = "idle" | "generating" | "pendingConfirm" | "confirmed" | "stale" | "failed" | "interrupted";

export type RunBlockReason =
  | "noDirectory"
  | "alreadyGenerating"
  | "batchRunning"
  | "awaitingConfirm"
  | "missingPrerequisite"
  | "noModel"
  | "budgetExceeded"
  | "budgetUnconfirmed"
  | "qualityGate"
  | "snapshotChanged";

export type DraftFields = {
  genre: string;
  genreSource: "ai" | "localRule" | "manual";
  matchedKeyword: string;
  category: string;
  platform: string;
  seriesType: string;
  quickMode: boolean;
  seedText: string;
  seedTruncated: boolean;
};

export type GateStep = {
  key: PipelineStepKey;
  status: string;
  artifact?: PipelineArtifact;
};

export type GateView = {
  status: GateStatus;
  canRun: boolean;
  reason?: RunBlockReason;
  missing: PipelineStepKey[];
};

function hasText(artifact?: PipelineArtifact) {
  return typeof artifact?.text === "string" && artifact.text.trim().length > 0;
}

// 回退开关：默认要求前置已确认；关闭时恢复「有文本即可」的旧行为，仅用于排障。
const prerequisiteRequiresConfirm = true;

export function deriveGateStatus(step: GateStep): GateStatus {
  const artifact = step.artifact;
  if (hasText(artifact)) {
    if (artifact?.stale === true) return "stale";
    if (typeof artifact?.confirmedAt === "number") return "confirmed";
    if (artifact?.status === "interrupted") return "interrupted";
    if (artifact?.status === "failed") return "failed";
    return "pendingConfirm";
  }
  if (step.status === "generating") return "generating";
  if (step.status === "pendingConfirm") return "pendingConfirm";
  if (step.status === "done") return "confirmed";
  if (step.status === "failed") return "failed";
  if (step.status === "interrupted") return "interrupted";
  return "idle";
}

export function missingPrerequisites(steps: Partial<Record<PipelineStepKey, GateStep>>, key: PipelineStepKey): PipelineStepKey[] {
  const missing: PipelineStepKey[] = [];
  for (const dependency of stepDependsOn[key] ?? []) {
    const step = steps[dependency];
    if (!step) {
      missing.push(dependency);
      continue;
    }
    const status = deriveGateStatus(step);
    if (prerequisiteRequiresConfirm) {
      // 前置必须已确认；有文本但未确认不再放行。
      if (status !== "confirmed") missing.push(dependency);
    } else if (status !== "confirmed" && !hasText(step.artifact)) {
      missing.push(dependency);
    }
  }
  return missing;
}

export function canRun(input: {
  steps: Partial<Record<PipelineStepKey, GateStep>>;
  key: PipelineStepKey;
  generatingStep?: PipelineStepKey;
  batchRunning?: boolean;
  hasDirectory?: boolean;
  hasModel?: boolean;
  budgetUnconfirmed?: boolean;
  snapshotChanged?: boolean;
  // 显式重跑当前步骤（重做/重新生成）时，允许覆盖未确认产物；仅推进下一步仍需先确认。
  allowPendingConfirm?: boolean;
}): GateView {
  const missing = missingPrerequisites(input.steps, input.key);
  const current = input.steps[input.key];
  const status = current ? deriveGateStatus(current) : "idle";
  const block = (reason: RunBlockReason): GateView => ({ status, canRun: false, reason, missing });
  if (input.hasDirectory === false) return block("noDirectory");
  if (input.batchRunning === true) return block("batchRunning");
  if (input.generatingStep && input.generatingStep !== input.key) return block("alreadyGenerating");
  // 仅允许显式重跑当前待确认步骤；前置依赖仍须已确认，不能借此跳级。
  if (status === "pendingConfirm" && !input.allowPendingConfirm) return block("awaitingConfirm");
  if (missing.length > 0) return block("missingPrerequisite");
  if (input.hasModel === false) return block("noModel");
  if (input.budgetUnconfirmed === true) return block("budgetUnconfirmed");
  if (input.snapshotChanged === true) return block("snapshotChanged");
  return { status, canRun: true, missing };
}

export function computeConfirmedCount(steps: Partial<Record<PipelineStepKey, GateStep>>): number {
  return stepOrder.filter(key => {
    const step = steps[key];
    if (!step) return false;
    return deriveGateStatus(step) === "confirmed" && hasText(step.artifact);
  }).length;
}

export function downstreamSteps(key: PipelineStepKey): PipelineStepKey[] {
  const index = stepOrder.indexOf(key);
  return index < 0 ? [] : stepOrder.slice(index + 1);
}

export function mergeDraftFields(previous: DraftFields, patch: Partial<DraftFields>): DraftFields {
  return { ...previous, ...patch };
}