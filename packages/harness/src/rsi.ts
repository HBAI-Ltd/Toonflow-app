import type { EditableSurface } from "./surface";

export const rsiStrategies = ["cost", "balanced", "performance"] as const;
export type RsiStrategy = typeof rsiStrategies[number];
export type RsiMetric = "quality" | "cost" | "elapsedMs";

export interface RsiMetrics {
  quality: number;
  cost: number;
  elapsedMs: number;
}

export interface RsiProjectValidation {
  projectId: string;
  passed: boolean;
  before: RsiMetrics;
  after: RsiMetrics;
}

export interface RsiHarnessReplay {
  passed: boolean;
  before: RsiMetrics;
  after: RsiMetrics;
}

export interface RsiStrategyEvidence {
  projectValidations: RsiProjectValidation[];
  harnessReplay?: RsiHarnessReplay;
}

export interface RsiReplayEvidence {
  toonflowRsiReplayEvidence: true;
  strategies: Partial<Record<RsiStrategy, RsiStrategyEvidence>>;
}

export interface RsiRegression {
  metric: RsiMetric;
  before: number;
  after: number;
  changePercent: number;
}

export interface RsiGate {
  level: "project" | "platform" | "harness";
  passed: boolean;
  projectIds: string[];
  harnessReplay?: RsiHarnessReplay;
  improvements: RsiMetric[];
  regressions: RsiRegression[];
  reason: string;
  code?: "RSI_REGRESSION_REJECTED" | "RSI_NO_IMPROVEMENT" | "RSI_EVIDENCE_INSUFFICIENT";
}

export interface RsiPatch {
  promptTemplates?: Record<string, string>;
  routingPolicy?: { failUpgradeThreshold: number };
  precheckRules?: { foreshadowingStaleEpisodes: number };
  reviewCriteria?: { passScore: number };
}

export interface RsiCandidate {
  id: string;
  strategy: RsiStrategy;
  status: "candidate" | "adopted" | "rejected";
  createdAt: number;
  baseSurfaceVersion: number;
  patch: RsiPatch;
  gate: RsiGate;
  decidedAt?: number;
  surfaceVersion?: number;
}

export interface RsiCandidatePool {
  toonflowRsiCandidates: true;
  version: 1;
  generatedAt: number;
  candidates: RsiCandidate[];
}

function isMetrics(value: unknown): value is RsiMetrics {
  if (!value || typeof value !== "object") return false;
  const metrics = value as Partial<RsiMetrics>;
  return ["quality", "cost", "elapsedMs"].every(key => {
    const metric = metrics[key as RsiMetric];
    return typeof metric === "number" && Number.isFinite(metric) && metric >= 0;
  }) && (metrics.quality ?? 0) <= 100;
}

function isReplay(value: unknown): value is RsiHarnessReplay {
  if (!value || typeof value !== "object") return false;
  const replay = value as Partial<RsiHarnessReplay>;
  return typeof replay.passed === "boolean" && isMetrics(replay.before) && isMetrics(replay.after);
}

export function isRsiReplayEvidence(value: unknown): value is RsiReplayEvidence {
  if (!value || typeof value !== "object") return false;
  const evidence = value as Partial<RsiReplayEvidence>;
  if (evidence.toonflowRsiReplayEvidence !== true || !evidence.strategies || typeof evidence.strategies !== "object") return false;
  return Object.values(evidence.strategies).every(strategy => {
    if (!strategy || typeof strategy !== "object" || !Array.isArray(strategy.projectValidations)) return false;
    return strategy.projectValidations.every(project => project && typeof project.projectId === "string"
      && typeof project.passed === "boolean" && isMetrics(project.before) && isMetrics(project.after))
      && (strategy.harnessReplay === undefined || isReplay(strategy.harnessReplay));
  });
}

export function isRsiCandidatePool(value: unknown): value is RsiCandidatePool {
  if (!value || typeof value !== "object") return false;
  const pool = value as Partial<RsiCandidatePool>;
  return pool.toonflowRsiCandidates === true && pool.version === 1 && Number.isFinite(pool.generatedAt)
    && Array.isArray(pool.candidates) && pool.candidates.every(candidate => candidate && typeof candidate.id === "string"
      && rsiStrategies.includes(candidate.strategy) && ["candidate", "adopted", "rejected"].includes(candidate.status)
      && Number.isFinite(candidate.createdAt) && Number.isInteger(candidate.baseSurfaceVersion)
      && candidate.patch && typeof candidate.patch === "object" && candidate.gate && typeof candidate.gate === "object");
}

export function createRsiCandidatePool(): RsiCandidatePool {
  return { toonflowRsiCandidates: true, version: 1, generatedAt: 0, candidates: [] };
}

function compareMetrics(before: RsiMetrics, after: RsiMetrics): { improvements: RsiMetric[]; regressions: RsiRegression[] } {
  const improvements: RsiMetric[] = [];
  const regressions: RsiRegression[] = [];
  for (const metric of ["quality", "cost", "elapsedMs"] as const) {
    const higherIsBetter = metric === "quality";
    const improved = higherIsBetter ? after[metric] > before[metric] : after[metric] < before[metric];
    if (improved) improvements.push(metric);
    const degraded = higherIsBetter ? after[metric] < before[metric] : after[metric] > before[metric];
    if (!degraded) continue;
    const difference = higherIsBetter ? before[metric] - after[metric] : after[metric] - before[metric];
    const changePercent = before[metric] === 0 ? 100 : difference / Math.abs(before[metric]) * 100;
    if (changePercent > 5) regressions.push({ metric, before: before[metric], after: after[metric], changePercent });
  }
  return { improvements, regressions };
}

function gateResult(level: RsiGate["level"], projectIds: string[], evidence: RsiStrategyEvidence | undefined, reason: string, code?: RsiGate["code"]): RsiGate {
  return {
    level,
    passed: false,
    projectIds,
    harnessReplay: evidence?.harnessReplay,
    improvements: [],
    regressions: [],
    reason,
    code,
  };
}

export function evaluateRsiEvidence(evidence: RsiReplayEvidence | null, strategy: RsiStrategy): RsiGate {
  const strategyEvidence = evidence?.strategies[strategy];
  if (!strategyEvidence) return gateResult("project", [], undefined, "缺少该策略的项目级真实回放证据", "RSI_EVIDENCE_INSUFFICIENT");
  const passedProjects = strategyEvidence.projectValidations.filter(project => project.passed);
  const projectIds = [...new Set(passedProjects.map(project => project.projectId))];
  if (projectIds.length === 0) return gateResult("project", projectIds, strategyEvidence, "没有通过的项目级回放证据", "RSI_EVIDENCE_INSUFFICIENT");

  const projectComparisons = passedProjects.map(project => compareMetrics(project.before, project.after));
  const projectRegressions = projectComparisons.flatMap(result => result.regressions);
  if (projectRegressions.length > 0) {
    return { ...gateResult("project", projectIds, strategyEvidence, "项目级回放存在超过 5% 的指标退化", "RSI_REGRESSION_REJECTED"), regressions: projectRegressions };
  }
  const projectImprovements = [...new Set(projectComparisons.flatMap(result => result.improvements))];
  if (projectImprovements.length === 0) return { ...gateResult("project", projectIds, strategyEvidence, "项目级回放没有任何指标提升", "RSI_NO_IMPROVEMENT"), improvements: [] };
  if (projectIds.length < 2) return { ...gateResult("platform", projectIds, strategyEvidence, "进入平台级至少需要两个不同项目的通过证据", "RSI_EVIDENCE_INSUFFICIENT"), improvements: projectImprovements };

  const replay = strategyEvidence.harnessReplay;
  if (!replay || !replay.passed) return { ...gateResult("harness", projectIds, strategyEvidence, "缺少独立且通过的 Harness 级回放证据", "RSI_EVIDENCE_INSUFFICIENT"), improvements: projectImprovements };
  const comparison = compareMetrics(replay.before, replay.after);
  const improvements = [...new Set([...projectImprovements, ...comparison.improvements])];
  const regressions = [...projectRegressions, ...comparison.regressions];
  if (regressions.length > 0) return { level: "harness", passed: false, projectIds, harnessReplay: replay, improvements, regressions, reason: "回放存在超过 5% 的指标退化", code: "RSI_REGRESSION_REJECTED" };
  if (comparison.improvements.length === 0) return { level: "harness", passed: false, projectIds, harnessReplay: replay, improvements, regressions, reason: "Harness 独立回放没有任何指标提升", code: "RSI_NO_IMPROVEMENT" };
  return { level: "harness", passed: true, projectIds, harnessReplay: replay, improvements, regressions, reason: "项目、平台与 Harness 逐级回放均通过" };
}

function createPatch(surface: EditableSurface, strategy: RsiStrategy): RsiPatch {
  const prompts = {
    cost: "成本优先：保持剧情、合规与冻结资产约束，优先给出无需升档即可执行的审查和修改建议。",
    balanced: "均衡审查：同时核对剧情、风格、表演、节奏、连续性与剪辑，并说明质量、成本和耗时取舍。",
    performance: "质量优先：细化表演、连续性与镜头衔接审查；证据支持时才建议升档，不得修改合规或冻结规则。",
  };
  return {
    promptTemplates: { qualityReview: prompts[strategy] },
    routingPolicy: { failUpgradeThreshold: strategy === "cost" ? surface.routingPolicy.failUpgradeThreshold + 1 : strategy === "performance" ? Math.max(1, surface.routingPolicy.failUpgradeThreshold - 1) : surface.routingPolicy.failUpgradeThreshold },
    precheckRules: { ...surface.precheckRules },
    reviewCriteria: { passScore: strategy === "performance" ? Math.min(100, surface.reviewCriteria.passScore + 2) : surface.reviewCriteria.passScore },
  };
}

export function generateRsiCandidates(surface: EditableSurface, evidence: RsiReplayEvidence | null, generatedAt: number): RsiCandidatePool {
  return {
    toonflowRsiCandidates: true,
    version: 1,
    generatedAt,
    candidates: rsiStrategies.map(strategy => ({
      id: `rsi-${strategy}-${generatedAt}`,
      strategy,
      status: "candidate",
      createdAt: generatedAt,
      baseSurfaceVersion: surface.version,
      patch: createPatch(surface, strategy),
      gate: evaluateRsiEvidence(evidence, strategy),
    })),
  };
}

function invalidPatch(message: string, forbidden = false): never {
  throw Object.assign(new Error(message), { status: 409, code: forbidden ? "RSI_FORBIDDEN_SURFACE" : "RSI_PATCH_INVALID" });
}

export function assertRsiPatch(patch: RsiPatch): void {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) invalidPatch("RSI 补丁结构无效");
  const allowed = new Set(["promptTemplates", "routingPolicy", "precheckRules", "reviewCriteria"]);
  for (const key of Object.keys(patch)) if (!allowed.has(key)) invalidPatch(`RSI 补丁包含不可进化字段：${key}`, true);
  if (patch.promptTemplates !== undefined) {
    if (!patch.promptTemplates || typeof patch.promptTemplates !== "object" || Array.isArray(patch.promptTemplates)) invalidPatch("promptTemplates 结构无效");
    for (const [key, value] of Object.entries(patch.promptTemplates)) {
      if (["compliance", "worldState", "modelWeights", "frozenRules"].includes(key)) invalidPatch(`提示词模板不能覆盖不可进化字段：${key}`, true);
      if (typeof value !== "string") invalidPatch("promptTemplates 只接受字符串");
    }
  }
  const nestedRules = [
    ["routingPolicy", ["failUpgradeThreshold"]],
    ["precheckRules", ["foreshadowingStaleEpisodes"]],
    ["reviewCriteria", ["passScore"]],
  ] as const;
  for (const [key, fields] of nestedRules) {
    const value = patch[key];
    if (value === undefined) continue;
    if (!value || typeof value !== "object" || Array.isArray(value)) invalidPatch(`${key} 结构无效`);
    for (const nestedKey of Object.keys(value)) if (!fields.includes(nestedKey as never)) invalidPatch(`${key} 包含不可进化字段：${nestedKey}`, true);
  }
  if (patch.routingPolicy && (!Number.isInteger(patch.routingPolicy.failUpgradeThreshold) || patch.routingPolicy.failUpgradeThreshold < 1)) invalidPatch("failUpgradeThreshold 必须是正整数");
  if (patch.precheckRules && (!Number.isInteger(patch.precheckRules.foreshadowingStaleEpisodes) || patch.precheckRules.foreshadowingStaleEpisodes < 0)) invalidPatch("foreshadowingStaleEpisodes 必须是非负整数");
  if (patch.reviewCriteria && (typeof patch.reviewCriteria.passScore !== "number" || patch.reviewCriteria.passScore < 0 || patch.reviewCriteria.passScore > 100)) invalidPatch("passScore 必须在 0 到 100 之间");
}

export function applyRsiPatch(surface: EditableSurface, patch: RsiPatch): Omit<EditableSurface, "version"> {
  assertRsiPatch(patch);
  return {
    promptTemplates: { ...surface.promptTemplates, ...patch.promptTemplates },
    routingPolicy: { ...surface.routingPolicy, ...patch.routingPolicy },
    precheckRules: { ...surface.precheckRules, ...patch.precheckRules },
    reviewCriteria: { ...surface.reviewCriteria, ...patch.reviewCriteria },
  };
}

export function decideRsiCandidate(pool: RsiCandidatePool, evidence: RsiReplayEvidence | null, input: {
  candidateId: string;
  decision: "adopt" | "reject";
  decidedAt: number;
  surfaceVersion?: number;
}): { pool: RsiCandidatePool; candidate: RsiCandidate; gate: RsiGate } {
  const candidate = pool.candidates.find(item => item.id === input.candidateId);
  if (!candidate) throw Object.assign(new Error("RSI 候选不存在"), { status: 404, code: "RSI_CANDIDATE_NOT_FOUND" });
  if (candidate.status !== "candidate") throw Object.assign(new Error("该候选已经人工处理"), { status: 409, code: "RSI_ALREADY_DECIDED" });
  const gate = evaluateRsiEvidence(evidence, candidate.strategy);
  if (!gate.passed) throw Object.assign(new Error(gate.reason), { status: 409, code: gate.code ?? "RSI_EVIDENCE_INSUFFICIENT", gate });
  if (input.decision === "adopt") {
    assertRsiPatch(candidate.patch);
    if (!Number.isInteger(input.surfaceVersion)) throw Object.assign(new Error("采纳时缺少新表面版本"), { status: 400, code: "RSI_PATCH_INVALID" });
  }
  const decided: RsiCandidate = {
    ...candidate,
    gate,
    status: input.decision === "adopt" ? "adopted" : "rejected",
    decidedAt: input.decidedAt,
    surfaceVersion: input.decision === "adopt" ? input.surfaceVersion : undefined,
  };
  return { pool: { ...pool, candidates: pool.candidates.map(item => item.id === candidate.id ? decided : item) }, candidate: decided, gate };
}
