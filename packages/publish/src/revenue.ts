// ACT: 收益沙盘（spec 5.10.1）。制作前输出四出口收益预期对比，迫使创作者在投入算力前面对经济事实。
// 计算为确定性经验模型，参数为占位经验值，结果仅供决策参照，绝不构成收益承诺（spec 5.10.1.6）。

export const revenueOutlets = ["国内分账", "海外订阅", "角色商业", "配方撮合"] as const;
export type RevenueOutlet = typeof revenueOutlets[number];

export interface RevenueEstimate {
  outlet: RevenueOutlet;
  /** 每万次播放/使用的收益预期（元） */
  expectedPerWan: number;
  /** 预期总成本（元） */
  expectedCost: number;
  /** 预估回收周期（天）；收益为 0 时为 -1 */
  paybackPeriodDays: number;
  /** 收益口径说明 */
  basis: string;
  note: "决策参照，非收益承诺";
}

export interface RevenueSandbox {
  projectName: string;
  estimates: RevenueEstimate[];
  generatedAt: number;
  note: "决策参照，非收益承诺";
}

export interface RevenuePlanInput {
  /** 集数 */
  episodes: number;
  /** 预期单集播放/使用量（万），默认 5 */
  expectedViewsPerEpisode?: number;
}

// 经验占位参数（非真实报价，后续接真实分账/订阅数据校准）。
const perWanBase: Record<RevenueOutlet, { rate: number; basis: string }> = {
  "国内分账": { rate: 30, basis: "按国内平台分账单价 × 总播放量估算" },
  "海外订阅": { rate: 55, basis: "按海外订阅转化单价 × 总播放量估算" },
  "角色商业": { rate: 12, basis: "按角色 IP 授权/周边的预期调用量估算" },
  "配方撮合": { rate: 8, basis: "按配方/模板被撮合复用的预期次数估算" },
};
const costPerEpisode = 200; // 单集综合成本（算力 + 制作，元，占位）

/** 输出四出口收益沙盘对比，每项标注"决策参照，非收益承诺"。 */
export function estimateRevenue(projectName: string, plan: RevenuePlanInput): RevenueSandbox {
  const episodes = Math.max(1, Math.floor(plan.episodes));
  const viewsPerEpisode = plan.expectedViewsPerEpisode ?? 5;
  const totalViewsWan = episodes * viewsPerEpisode;
  const expectedCost = episodes * costPerEpisode;

  const estimates = revenueOutlets.map(outlet => {
    const { rate, basis } = perWanBase[outlet];
    const revenue = rate * totalViewsWan;
    // 假设收益按 30 天周期均匀到账，回收周期 = 成本 / 日均收益
    const paybackPeriodDays = revenue > 0 ? Math.ceil(expectedCost / (revenue / 30)) : -1;
    return { outlet, expectedPerWan: rate, expectedCost, paybackPeriodDays, basis, note: "决策参照，非收益承诺" as const };
  });

  return { projectName, estimates, generatedAt: Date.now(), note: "决策参照，非收益承诺" };
}
