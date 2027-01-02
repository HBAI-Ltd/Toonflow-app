import type { WorldState } from "@toonflow/world-state";
import { z } from "zod";

// ACT: 专家 Agent 集群 —— 文档 4.2 / 4.3 节描述的三层体系。
// 第一层：主控导演 Agent（冲突裁决）
// 第二层：6 类专家 Agent 并行工作，交叉审查，任一否决退回
// 第三层：质量仲裁 Agent（最终判定）
//
// 契约校验：每个 Agent 的输入输出用 Zod schema 定义，缺字段/类型错误在进入下一层前被拦截。
// 并行否决：不是串行审查——串行中后一个 Agent 可能被前一个结论锚定。

export type AgentRole =
  | "director"        // 主控导演
  | "screenwriter"    // 编剧 Agent
  | "playwright"      // 剧评 Agent
  | "style"           // 风格 Agent
  | "beatDirector"    // 节奏导演 Agent
  | "continuity"      // 连续性检查 Agent
  | "performance"     // 表演 Agent
  | "videoCritic";    // 剪辑 Agent

export type Verdict = "pass" | "revise" | "reject";

export interface AgentReview {
  agent: AgentRole;
  verdict: Verdict;
  /** 0-100 评分（质量仲裁 Agent 会参考） */
  score: number;
  /** 具体问题点（否决时必填） */
  issues: string[];
  /** 修改建议（revise 时） */
  suggestions?: string[];
}

export interface ReviewBatch {
  /** 审查对象标识（sceneId + episode） */
  target: string;
  /** 并行审查结果（来自多个专家 Agent） */
  reviews: AgentReview[];
  /** 质量仲裁最终判定 */
  arbitration?: { verdict: Verdict; summary: string };
  /** 总耗时 ms */
  elapsedMs: number;
}

// ========== 契约 Schema ==========

// 分镜 Agent 的输出契约
export const shotPlanSchema = z.object({
  sceneId: z.string(),
  episode: z.number(),
  shots: z.array(z.object({
    shotIndex: z.number().int().min(1),
    shotType: z.enum(["wide", "medium", "closeup", "extremeCloseup", "overShoulder", "establishing"]),
    characters: z.array(z.string()).min(1),
    beat: z.string(),
    durationMs: z.number().int().positive(),
    cameraMove: z.enum(["static", "pan", "tilt", "dolly", "crane", "handheld", "tracking"]),
  })),
  moodCurve: z.array(z.object({ beatIndex: z.number().int().min(1), intensity: z.number().min(0).max(100) })),
});

// 审查结果契约
export const reviewSchema = z.object({
  agent: z.enum(["director", "screenwriter", "playwright", "style", "beatDirector", "continuity", "performance", "videoCritic"]),
  verdict: z.enum(["pass", "revise", "reject"]),
  score: z.number().min(0).max(100),
  issues: z.array(z.string()),
  suggestions: z.array(z.string()).optional(),
});

export type ShotPlan = z.infer<typeof shotPlanSchema>;
export type Review = z.infer<typeof reviewSchema>;

// ========== Agent 审查规则（无 LLM 依赖的确定性检查） ==========
// ACT: Agent 集群当前版本基于规则库实现，后续每个 Agent 可以替换成真正的 LLM 调用。
// 规则库在 harness 层（可版本化 / 可回退），模型权重不可直接学习这些规则。

export interface ReviewContext {
  shotPlan?: ShotPlan;
  worldState: WorldState;
  taskGoal: string;
  sceneId?: string;
  episode?: number;
}

// 每个 Agent 的规则函数 —— 输入上下文 → 输出 AgentReview
export const agentRules: Record<Exclude<AgentRole, "director">, (ctx: ReviewContext) => AgentReview> = {

  // 剧评 Agent：节奏 / 冲突密度 / 角色弧光
  playwright: (ctx) => {
    const issues: string[] = [];
    let score = 85;

    if (ctx.shotPlan) {
      const sp = ctx.shotPlan;
      // 检查镜头时长合理分布
      const avgDuration = sp.shots.reduce((s: number, sh) => s + sh.durationMs, 0) / sp.shots.length;
      if (avgDuration > 8000) issues.push(`平均镜头时长 ${(avgDuration / 1000).toFixed(1)}s 偏长，漫剧节奏建议 2-5s`);
      if (avgDuration < 800) issues.push(`平均镜头时长 ${(avgDuration / 1000).toFixed(2)}s 太短，观众可能读不完信息`);

      // 情绪曲线必须有起伏
      if (sp.moodCurve.length >= 2) {
        const deltas = sp.moodCurve.slice(1).map((m, i: number) => Math.abs(m.intensity - sp.moodCurve[i].intensity));
        const avgDelta = deltas.reduce((s: number, d: number) => s + d, 0) / deltas.length;
        if (avgDelta < 15) issues.push(`情绪曲线起伏过小 (平均变化 ${avgDelta.toFixed(0)})，可能节奏平`);
      }
    }

    score -= issues.length * 10;
    return {
      agent: "playwright",
      verdict: issues.length === 0 ? "pass" : issues.length > 2 ? "reject" : "revise",
      score: Math.max(0, Math.min(100, score)),
      issues,
      suggestions: issues.length > 0 ? ["调整镜头时长分布", "强化情绪曲线起伏"] : undefined,
    };
  },

  // 风格 Agent：和项目设定一致性
  style: (ctx) => {
    const issues: string[] = [];
    let score = 90;

    if (ctx.worldState.narrative.storyBible) {
      // ACT: 后续接 World State 里的风格指南（当前 storyBible 无 styleGuide 字段）
    }
    if (ctx.shotPlan && ctx.shotPlan.shots.length === 0) {
      issues.push("分镜为空，无内容可审查");
      score -= 50;
    }

    return {
      agent: "style",
      verdict: issues.length === 0 ? "pass" : issues.length > 1 ? "reject" : "revise",
      score: Math.max(0, score),
      issues,
    };
  },

  // 节奏导演 Agent：节拍密度
  beatDirector: (ctx) => {
    const issues: string[] = [];
    let score = 88;

    if (ctx.shotPlan) {
      // 连续 3 个以上同类型镜头 = 节奏单调
      for (let i = 2; i < ctx.shotPlan.shots.length; i++) {
        const a = ctx.shotPlan.shots[i - 2];
        const b = ctx.shotPlan.shots[i - 1];
        const c = ctx.shotPlan.shots[i];
        if (a.shotType === b.shotType && b.shotType === c.shotType) {
          issues.push(`连续 3 个 ${c.shotType} 镜头 (index ${i - 1}/${i}/${i + 1})，建议穿插其他景别`);
          score -= 15;
          break; // 只报第一个
        }
      }

      // 检查主要角色是否出现在大部分镜头
      const mainChars = new Set(ctx.worldState.space.characters ? Object.values(ctx.worldState.space.characters).map(c => c.id) : []);
      if (mainChars.size > 0) {
        const charFreq = new Map<string, number>();
        for (const sh of ctx.shotPlan.shots) {
          for (const c of sh.characters) charFreq.set(c, (charFreq.get(c) ?? 0) + 1);
        }
        for (const ch of mainChars) {
          const freq = charFreq.get(ch) ?? 0;
          if (freq === 0) issues.push(`角色 ${ch} 未出现在任何镜头中`);
        }
      }
    }

    return {
      agent: "beatDirector",
      verdict: issues.length === 0 ? "pass" : issues.length > 1 ? "reject" : "revise",
      score: Math.max(0, score),
      issues,
    };
  },

  // 连续性检查 Agent：和三层 World State 的一致性
  continuity: (ctx) => {
    const issues: string[] = [];
    let score = 95;

    if (ctx.shotPlan) {
      const sceneId = ctx.shotPlan.sceneId;
      // 检查镜头里的角色是否都在 World State 里存在
      const knownChars = new Set(ctx.worldState.space.characters ? Object.keys(ctx.worldState.space.characters) : []);
      const knownScenes = new Set(ctx.worldState.space.scenes ? Object.keys(ctx.worldState.space.scenes) : []);

      if (!knownScenes.has(sceneId)) {
        issues.push(`sceneId "${sceneId}" 不在 World State 空间层中`);
        score -= 30;
      }

      for (const sh of ctx.shotPlan.shots) {
        for (const charId of sh.characters) {
          if (!knownChars.has(charId)) {
            issues.push(`镜头 ${sh.shotIndex} 引用了不存在的角色 "${charId}"`);
            score -= 20;
          }
        }
      }
    }

    return {
      agent: "continuity",
      verdict: issues.length === 0 ? "pass" : issues.length > 0 ? "reject" : "pass",
      score: Math.max(0, score),
      issues,
    };
  },

  // 表演 Agent：角色微表情 / 姿态约束
  performance: (ctx) => {
    // ACT: 当前版本只做冻结资产引用检查
    // 后续可扩展：FACS 微表情评分、情绪梯度合理性
    const issues: string[] = [];
    let score = 92;

    const frozenChars = ctx.worldState.visual?.characters
      ? Object.values(ctx.worldState.visual.characters).filter(c => c.frozen)
      : [];
    if (frozenChars.length === 0) {
      issues.push("无已冻结角色，表演审查基线为空");
      score -= 20;
    }

    return {
      agent: "performance",
      verdict: issues.length === 0 ? "pass" : "revise",
      score: Math.max(0, score),
      issues,
      suggestions: ["建议先冻结主要角色定妆"],
    };
  },

  // 剪辑 Agent：镜头衔接 / 转场逻辑
  videoCritic: (ctx) => {
    const issues: string[] = [];
    let score = 90;

    if (ctx.shotPlan && ctx.shotPlan.shots.length >= 2) {
      // 检查越轴（连续正反打但未保持 180° 规则的简单代理）
      // ACT: 真实越轴检查需要 TrumanMap 的 3D 坐标，这里用简化规则
      for (let i = 1; i < ctx.shotPlan.shots.length; i++) {
        const prev = ctx.shotPlan.shots[i - 1];
        const curr = ctx.shotPlan.shots[i];
        // 正反打：镜头 A 和 B 都包含相同角色 + shotType 接近 + cameraMove 不同
        const shared = prev.characters.filter((c: string) => curr.characters.includes(c));
        if (shared.length >= 2 && prev.shotType === "closeup" && curr.shotType === "closeup" && prev.cameraMove !== curr.cameraMove) {
          // 可能是对话正反打，合法；暂不标记
        }
      }
    }

    return {
      agent: "videoCritic",
      verdict: issues.length === 0 ? "pass" : "revise",
      score: Math.max(0, score),
      issues,
    };
  },

  // 编剧 Agent：生成结构化剧本（当前版本留占位）
  screenwriter: (_ctx) => ({
    agent: "screenwriter",
    verdict: "pass",
    score: 95,
    issues: [],
    suggestions: ["剧本生成已由 TrumanMap 场景解析替代"],
  }),
};

// ========== 主控导演 Agent：冲突裁决 ==========

export function arbitrateByDirector(reviews: AgentReview[], _ctx: ReviewContext, passScore = 80): { verdict: Verdict; summary: string } {
  const passes = reviews.filter(r => r.verdict === "pass").length;
  const revises = reviews.filter(r => r.verdict === "revise").length;
  const rejects = reviews.filter(r => r.verdict === "reject").length;
  const avgScore = reviews.reduce((s, r) => s + r.score, 0) / reviews.length;

  // 任一 reject → reject（交叉否决权）
  if (rejects > 0) {
    const rejectReasons = reviews.filter(r => r.verdict === "reject").flatMap(r => [`[${r.agent}] ${r.issues.join("; ")}`]);
    return {
      verdict: "reject",
      summary: `交叉否决触发：${rejects} 个专家否决（${rejectReasons.slice(0, 3).join(" | ")}）`,
    };
  }
  // revise 多于 pass → revise
  if (revises > passes) {
    return {
      verdict: "revise",
      summary: `${revises} 个专家建议修改，平均分 ${avgScore.toFixed(0)}`,
    };
  }
  // 全 pass + 高分 → pass
  if (avgScore >= passScore) {
    return {
      verdict: "pass",
      summary: `全部专家通过，平均分 ${avgScore.toFixed(0)}`,
    };
  }
  // pass 但分低 → revise
  return {
    verdict: "revise",
    summary: `全部专家通过但平均分偏低 ${avgScore.toFixed(0)}，建议优化后再审`,
  };
}

// ========== 并行审查入口 ==========

export interface ReviewOptions {
  /** 参与审查的专家子集（默认全部） */
  agents?: Exclude<AgentRole, "director">[];
  /** 是否触发质量仲裁（默认 true） */
  arbitrate?: boolean;
  reviewCriteria?: { passScore: number };
}

/**
 * 并行审查——多个专家 Agent 同时跑，互不串行依赖。
 * 任一否决触发交叉否决权。
 */
export async function runParallelReview(ctx: ReviewContext, options: ReviewOptions = {}): Promise<ReviewBatch> {
  const start = Date.now();
  const agents = options.agents ?? (Object.keys(agentRules) as Exclude<AgentRole, "director">[]);

  // 并行执行所有 Agent
  const reviews = await Promise.all(agents.map(async (role) => agentRules[role](ctx)));

  // 契约校验：每个 review 必须符合 schema
  for (const r of reviews) {
    const parse = reviewSchema.safeParse(r);
    if (!parse.success) {
      throw new Error(`Agent ${r.agent} 输出不符合契约: ${parse.error.message}`);
    }
  }

  let arbitration: ReviewBatch["arbitration"];
  if (options.arbitrate !== false) {
    arbitration = arbitrateByDirector(reviews, ctx, options.reviewCriteria?.passScore);
  }

  return {
    target: `${ctx.sceneId ?? "global"}@ep${ctx.episode ?? "?"}`,
    reviews,
    arbitration,
    elapsedMs: Date.now() - start,
  };
}

// ========== 快速审查：不传 shotPlan 时只做 World State 一致性检查 ==========

export async function runQuickReview(ctx: ReviewContext, options: Pick<ReviewOptions, "reviewCriteria"> = {}): Promise<ReviewBatch> {
  // 快速审查只跑连续性 + 风格 + 表演 3 个轻量 Agent
  return runParallelReview(ctx, {
    agents: ["continuity", "style", "performance"],
    reviewCriteria: options.reviewCriteria,
  });
}
