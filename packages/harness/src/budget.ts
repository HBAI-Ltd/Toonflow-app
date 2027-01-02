import type { TaskGraph, Budget, DeclarativeTask } from "./types";

// ACT: 预算沙盘 —— 把 TaskGraph 的 weight 汇总成 Token/时间预估。
// 设计文档 1.2 节"自动化不牺牲可干预性"的量化前提：
// 用户在投入算力之前就能看到"大概要花多少 Token、多长时间"。

// ========== 算力成本基线（文档 8.1 节水位） ==========

// 每个 Task category 的单位成本（以 Task.weight 为基数）
// weight=1 → 基础消耗；weight=N → 基础 × N
// 单位成本是估算基线，真实消耗取决于模型路由策略（文档 6.2 节"按镜头分级的模型路由"）

export interface CategoryRate {
  /** Token 单价（元 / unit weight） */
  tokenYuan: number;
  /** 时间单价（秒 / unit weight） */
  seconds: number;
}

// ACT: 当前基线是粗略估值，后续由 recursive self-improvement（文档 10 章）从真实执行数据中学习
export const categoryRates: Record<string, CategoryRate> = {
  parseScript:       { tokenYuan: 0.05, seconds: 30 },   // 剧本解析，文本量小
  previs:            { tokenYuan: 0.20, seconds: 120 },   // 分镜预演
  imageGen:          { tokenYuan: 2.50, seconds: 180 },   // 图像生成（权重 × 4，最贵）
  videoGen:          { tokenYuan: 8.00, seconds: 600 },  // 视频生成（还没接）
  localInpaint:      { tokenYuan: 1.00, seconds: 90 },    // 局部重生成
  audioGen:          { tokenYuan: 0.30, seconds: 20 },    // TTS
  consistencyCheck:  { tokenYuan: 0.01, seconds: 10 },    // 三层校验，本地逻辑
  qualityReview:      { tokenYuan: 0.02, seconds: 15 },   // Agent 审查，规则库跑
  complianceScan:    { tokenYuan: 0.01, seconds: 5 },     // 合规管道
  screenplay:        { tokenYuan: 0.06, seconds: 40 },    // 剧本改编与分集
  review:            { tokenYuan: 0.02, seconds: 20 },    // 五视角专业审查
  exportVideo:       { tokenYuan: 0.80, seconds: 120 },   // 视频导出与封装
  publish:           { tokenYuan: 0.10, seconds: 60 },    // 平台发布
  export:            { tokenYuan: 0.10, seconds: 60 },   // 封装发布
};

/**
 * 计算 TaskGraph 的预算预估 —— 汇总所有 Task 的 weight × 单位成本。
 * 产出：总 Token 元数 + 总耗时秒数 + 每 category 分项。
 */
export function estimateBudget(graph: TaskGraph): BudgetEstimate {
  const byCategory: Record<string, { count: number; weight: number; tokenYuan: number; seconds: number }> = {};
  let totalWeight = 0;

  for (const t of graph.tasks) {
    const rate = categoryRates[t.category] ?? { tokenYuan: 0.5, seconds: 30 };
    const tokenYuan = rate.tokenYuan * t.weight;
    const seconds = rate.seconds * t.weight;

    totalWeight += t.weight;
    const bucket = byCategory[t.category] ??= { count: 0, weight: 0, tokenYuan: 0, seconds: 0 };
    bucket.count += 1;
    bucket.weight += t.weight;
    bucket.tokenYuan += tokenYuan;
    bucket.seconds += seconds;
  }

  const tokenYuan = Object.values(byCategory).reduce((s, b) => s + b.tokenYuan, 0);
  const seconds = Object.values(byCategory).reduce((s, b) => s + b.seconds, 0);

  // 并行化修正：标记了 parallelizable=true 的同类 Task 假设同时跑
  // 简单修正：并行组按 √N 折算（N 个并行任务的实际耗时 ≈ 最长那个 × √N）
  const parallelFactor = computeParallelFactor(graph);
  const wallClockSeconds = Math.round(seconds * parallelFactor);

  return {
    totalTasks: graph.tasks.length,
    totalWeight,
    tokenYuan: Math.round(tokenYuan * 100) / 100,
    seconds: Math.round(seconds),
    wallClockSeconds,
    parallelFactor: Math.round(parallelFactor * 100) / 100,
    byCategory: Object.entries(byCategory).map(([category, b]) => ({
      category,
      count: b.count,
      weight: b.weight,
      tokenYuan: Math.round(b.tokenYuan * 100) / 100,
      seconds: Math.round(b.seconds),
    })),
  };
}

function computeParallelFactor(graph: TaskGraph): number {
  // 分组：同 category 的 parallelizable Task 算一组
  const groups = new Map<string, number>();
  for (const t of graph.tasks) {
    if (t.parallelizable) {
      groups.set(t.category, (groups.get(t.category) ?? 0) + 1);
    }
  }
  if (groups.size === 0) return 1.0;

  // 并行修正因子：所有并行组的 (1 - 1/√N) 平均
  // 解释：如果某类任务有 4 个并行，实际耗时 ≈ 不并行的 1/2 → 因子 0.5
  let totalReduction = 0;
  for (const n of groups.values()) {
    if (n > 1) totalReduction += 1 - 1 / Math.sqrt(n);
  }
  const avgReduction = totalReduction / groups.size;
  return 1 - avgReduction;
}

// ========== 预算 vs 执行对比（文档 10 章递归学习的反馈来源） ==========

export interface BudgetEstimate {
  totalTasks: number;
  totalWeight: number;
  tokenYuan: number;
  seconds: number;
  /** 实际墙钟时间修正后的秒数 */
  wallClockSeconds: number;
  /** 并行修正因子（1.0 = 完全串行，0.5 = 约一半时间） */
  parallelFactor: number;
  byCategory: { category: string; count: number; weight: number; tokenYuan: number; seconds: number }[];
}

export interface BudgetActual {
  tokenYuan: number;
  seconds: number;
}

export interface BudgetDelta {
  estimate: BudgetEstimate;
  actual: BudgetActual;
  tokenDeltaPct: number;   // 正数=超支，负数=省钱
  timeDeltaPct: number;
}

/** 预算预估 vs 实际执行的 delta —— 递归学习的训练数据来源 */
export function compareBudget(estimate: BudgetEstimate, actual: BudgetActual): BudgetDelta {
  const tokenDeltaPct = estimate.tokenYuan > 0
    ? Math.round((actual.tokenYuan - estimate.tokenYuan) / estimate.tokenYuan * 100)
    : 0;
  const timeDeltaPct = estimate.seconds > 0
    ? Math.round((actual.seconds - estimate.seconds) / estimate.seconds * 100)
    : 0;
  return { estimate, actual, tokenDeltaPct, timeDeltaPct };
}

// ========== Budget 类型辅助 ==========

export function emptyBudget(): Budget {
  return { maxTokens: 0, maxMinutes: 0, spentTokens: 0, spentMinutes: 0 };
}

export function setBudgetLimits(budget: Budget, maxTokens: number, maxMinutes: number): Budget {
  return { ...budget, maxTokens, maxMinutes };
}

export function estimateTask(task: Pick<DeclarativeTask, "category" | "weight">): BudgetActual {
  const rate = categoryRates[task.category] ?? { tokenYuan: 0.5, seconds: 30 };
  return { tokenYuan: rate.tokenYuan * task.weight, seconds: rate.seconds * task.weight };
}

export class BudgetExceededError extends Error {
  readonly code = "BUDGET_EXCEEDED";

  constructor(readonly budget: Budget, readonly required: BudgetActual) {
    super(`预算超限：本次需要 ¥${required.tokenYuan.toFixed(2)} / ${(required.seconds / 60).toFixed(1)} 分钟，`
      + `当前上限 ¥${budget.maxTokens.toFixed(2)} / ${budget.maxMinutes.toFixed(1)} 分钟；请确认后继续`);
    this.name = "BudgetExceededError";
  }
}

/** 0 表示不限制；未经确认时，预计消耗加上已消耗不能超过任一上限。 */
export function assertBudget(budget: Budget, estimate: BudgetActual, confirmed = false): void {
  if (confirmed) return;
  const tokenExceeded = budget.maxTokens > 0 && budget.spentTokens + estimate.tokenYuan > budget.maxTokens;
  const minutesExceeded = budget.maxMinutes > 0 && budget.spentMinutes + estimate.seconds / 60 > budget.maxMinutes;
  if (tokenExceeded || minutesExceeded) throw new BudgetExceededError(budget, estimate);
}

export function chargeBudget(budget: Budget, actual: BudgetActual): Budget {
  return {
    ...budget,
    spentTokens: budget.spentTokens + actual.tokenYuan,
    spentMinutes: budget.spentMinutes + actual.seconds / 60,
  };
}
