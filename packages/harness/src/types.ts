import type { WorldState } from "@toonflow/world-state";

// ACT: Harness 声明式调度器核心类型。
// 区别于 DAG 工作流：Task 描述"目标状态是什么"（goal），而非"按什么顺序执行"（step）。
// 降级规划是 Harness 的核心能力：某个 Task 失败时 runtime 从 fallbacks 中选降级方案。

export type TaskStatus = "pending" | "running" | "waiting" | "done" | "failed" | "skipped";
export type ModelTier = "cost" | "high";
export type RouteComplexity = "low" | "high";
export type RouteQuality = "standard" | "4k";

export type TaskCategory =
  | "parseScript"       // 分层剧本解析 + 实体抽取
  | "previs"            // 分镜与预演
  | "imageGen"          // 图像生成
  | "videoGen"          // 视频生成
  | "localInpaint"      // 局部重生成
  | "audioGen"          // TTS 对位
  | "consistencyCheck"  // 三层状态校验
  | "qualityReview"     // 品控 Agent 审查
  | "complianceScan"    // 合规管道
  | "screenplay"        // 剧本改编与分集
  | "review"            // 五视角专业审查
  | "exportVideo"       // 视频导出与封装
  | "publish"           // 平台发布
  | "export";           // 封装 / 发布

export interface DeclarativeTask {
  id: string;
  category: TaskCategory;
  /** 目标状态描述 —— 声明式核心 */
  goal: string;
  /** 依赖的任务 ID（全部 done 才能开始） */
  dependsOn: string[];
  /** 降级候选：主方案失败后依次尝试 */
  fallbacks?: { task: Omit<DeclarativeTask, "id" | "dependsOn" | "fallbacks">; reason: string }[];
  /** 预算权重（算力/时间），用于沙盘估算 */
  weight: number;
  /** 是否允许并发（同类任务可并行） */
  parallelizable: boolean;
  /** 状态 */
  status: TaskStatus;
  /** 执行结果（done / failed 时填写） */
  result?: unknown;
  error?: string;
  /** 模型路由输入；缺省为低复杂度、标准画质 */
  routing?: { complexity: RouteComplexity; quality: RouteQuality };
  /** 每次方案执行前由 routeModel 写入 */
  modelTier?: ModelTier;
  /** 关联的 World State 范围（哪个场景/哪个角色/哪集） */
  scope?: { sceneId?: string; characterId?: string; episode?: number };
}

export interface TaskGraph {
  id: string;
  projectName: string;
  createdAt: number;
  updatedAt: number;
  tasks: DeclarativeTask[];
}

// ========== 预算沙盘 ==========
export interface Budget {
  /** Token 上限（元） */
  maxTokens: number;
  /** 时间上限（分钟） */
  maxMinutes: number;
  /** 当前已消耗 */
  spentTokens: number;
  spentMinutes: number;
}

// ========== Harness 运行时快照 ==========
export interface HarnessSnapshot {
  graph: TaskGraph;
  worldState: WorldState;
  budget: Budget;
  /** 当前可执行任务列表（所有依赖已满足） */
  runnableIds: string[];
  /** 统计 */
  stats: { total: number; done: number; failed: number; pending: number; skipped: number };
}
