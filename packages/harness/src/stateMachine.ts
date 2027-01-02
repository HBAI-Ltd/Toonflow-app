import type { DeclarativeTask, TaskGraph, HarnessSnapshot, TaskStatus } from "./types";
import type { WorldState } from "@toonflow/world-state";

// ACT: Harness 声明式状态机运行时。
// 核心职责：计算 runnable 集合 → 推进状态 → 失败时降级规划。
// 当前版本是纯内存骨架，后续接持久化和实际执行引擎。

export class HarnessRuntime {
  constructor(public graph: TaskGraph, public worldState: WorldState) {}

  /** 所有依赖已满足、可以开始的任务 */
  runnable(): DeclarativeTask[] {
    const doneIds = new Set(this.graph.tasks.filter(t => t.status === "done").map(t => t.id));
    return this.graph.tasks.filter(t => {
      if (t.status !== "pending") return false;
      return t.dependsOn.every(dep => doneIds.has(dep));
    });
  }

  /** 重新执行前把失败或中断的任务放回待执行，已完成的保持不动。 */
  resetFailed(): void {
    for (const task of this.graph.tasks) {
      if (task.status !== "failed" && task.status !== "running") continue;
      task.status = "pending";
      task.error = undefined;
    }
  }

  /** 标记任务开始 */
  start(taskId: string): void {
    const task = this.find(taskId);
    if (task && task.status === "pending") task.status = "running";
  }

  /** 标记任务完成 */
  complete(taskId: string, result?: unknown): void {
    const task = this.find(taskId);
    if (task && task.status === "running") {
      task.status = "done";
      task.result = result;
    }
    this.graph.updatedAt = Date.now();
  }

  /**
   * 标记任务失败 —— 声明式 Harness 的核心能力在这里：
   * 先尝试 fallback 降级，所有降级都失败才真正标记为 failed。
   */
  fail(taskId: string, error: string): { action: "failed" | "fallback"; fallbackTask?: DeclarativeTask } {
    const task = this.find(taskId);
    if (!task) return { action: "failed" };
    task.error = error;

    // 按 fallback 链依次降级
    const fallbackDef = task.fallbacks?.[0];
    if (fallbackDef) {
      const fallbackTask: DeclarativeTask = {
        ...fallbackDef.task,
        id: `${taskId}#fallback`,
        dependsOn: task.dependsOn, // 继承依赖
        status: "pending",
      };
      // 原任务标记为 skipped，fallback 进入图
      task.status = "skipped";
      this.graph.tasks.push(fallbackTask);
      this.graph.updatedAt = Date.now();
      return { action: "fallback", fallbackTask };
    }

    task.status = "failed";
    this.graph.updatedAt = Date.now();
    return { action: "failed" };
  }

  /** 快照：当前可执行集合 + 统计 */
  snapshot(): HarnessSnapshot {
    const statuses = this.graph.tasks.reduce<Record<TaskStatus, number>>(
      (acc, t) => { acc[t.status]++; return acc; },
      { pending: 0, running: 0, waiting: 0, done: 0, failed: 0, skipped: 0 },
    );
    return {
      graph: this.graph,
      worldState: this.worldState,
      budget: { maxTokens: 0, maxMinutes: 0, spentTokens: 0, spentMinutes: 0 },
      runnableIds: this.runnable().map(t => t.id),
      stats: {
        total: this.graph.tasks.length,
        done: statuses.done,
        failed: statuses.failed,
        pending: statuses.pending,
        skipped: statuses.skipped,
      },
    };
  }

  find(id: string): DeclarativeTask | undefined {
    return this.graph.tasks.find(t => t.id === id);
  }
}

/** 声明式构建任务图 —— 按 goal 描述而非 step。 */
export function buildTaskGraph(
  projectName: string,
  segments: { episode: number; scenes: string[] }[],
): TaskGraph {
  const tasks: DeclarativeTask[] = [];
  let seq = 0;
  const id = () => `t${++seq}`;

  // 每集：parseScript → 每场景 previs → scene级qualityReview → imageGen → scene级qualityReview
  //      → 集级 expert qualityReview（6专家并行）→ consistencyCheck → complianceScan → export
  let prevEpisodeParseId: string | undefined;
  for (const seg of segments) {
    const parseId = id();
    tasks.push({
      id: parseId, category: "parseScript",
      goal: `解析第 ${seg.episode} 集剧本，提取角色、场景、伏笔`,
      dependsOn: prevEpisodeParseId ? [prevEpisodeParseId] : [],
      weight: 1, parallelizable: false,
      status: "pending",
      scope: { episode: seg.episode },
    });

    // 每场景：previs → previsReview → imageGen → imageReview
    let sceneFinalId: string = parseId;
    for (const sceneId of seg.scenes) {
      const previsId = id();
      tasks.push({
        id: previsId, category: "previs",
        goal: `场景 ${sceneId} 分镜与预演，建立空间坐标`,
        dependsOn: [sceneFinalId],
        weight: 2, parallelizable: true,
        status: "pending",
        scope: { sceneId, episode: seg.episode },
      });

      // 🔸 场景级：previs 后插入 qualityReview（快速审查分镜）
      const previsReviewId = id();
      tasks.push({
        id: previsReviewId, category: "qualityReview",
        goal: `场景 ${sceneId} 分镜预演审查（beatDirector + continuity + style 快速审查）`,
        dependsOn: [previsId],
        weight: 1, parallelizable: true,
        // 否决时降级：退回跑 quickReview（只有 continuity + performance + style）
        fallbacks: [{
          reason: "分镜审查未通过，降级只跑 World State 一致性快检",
          task: { category: "qualityReview", goal: `场景 ${sceneId} World State 一致性快检`, weight: 1, parallelizable: true, status: "pending" },
        }],
        status: "pending",
        scope: { sceneId, episode: seg.episode },
      });

      const imageId = id();
      tasks.push({
        id: imageId, category: "imageGen",
        goal: `场景 ${sceneId} 关键帧图像生成，挂载角色冻结资产`,
        // 硬依赖 previsReview 通过 —— 交叉否决时不继续
        dependsOn: [previsReviewId],
        weight: 4, parallelizable: true,
        status: "pending",
        scope: { sceneId, episode: seg.episode },
      });

      // 🔸 场景级：imageGen 后再插入 qualityReview（关键帧视觉审查）
      const imageReviewId = id();
      tasks.push({
        id: imageReviewId, category: "qualityReview",
        goal: `场景 ${sceneId} 关键帧视觉审查（playwright + style + performance + continuity）`,
        dependsOn: [imageId],
        weight: 1, parallelizable: true,
        fallbacks: [{
          reason: "关键帧审查未通过，降级跳过（标记待用户确认）",
          task: { category: "qualityReview", goal: `场景 ${sceneId} 关键帧审查跳过（待用户确认）`, weight: 1, parallelizable: true, status: "pending" },
        }],
        status: "pending",
        scope: { sceneId, episode: seg.episode },
      });

      sceneFinalId = imageReviewId;
    }

    // 🔸 集级：所有场景完成后 → 完整 6 专家 Agent 集群审查
    const epExpertReviewId = id();
    tasks.push({
      id: epExpertReviewId, category: "qualityReview",
      goal: `第 ${seg.episode} 集全镜头专家审查（7类Agent并行：playwright + beatDirector + style + continuity + performance + videoCritic + screenwriter + 主控导演仲裁）`,
      dependsOn: [sceneFinalId],
      weight: 2, parallelizable: false,
      // 否决时降级：退回跑 continuity + consistencyCheck 双保险
      fallbacks: [
        {
          reason: "专家否决超过1个，先跑 continuity + consistencyCheck 缩小问题范围",
          task: { category: "qualityReview", goal: `第 ${seg.episode} 集 continuity + consistency 降级审查`, weight: 1, parallelizable: false, status: "pending" },
        },
      ],
      status: "pending",
      scope: { episode: seg.episode },
    });

    const epConsistencyId = id();
    tasks.push({
      id: epConsistencyId, category: "consistencyCheck",
      goal: `第 ${seg.episode} 集跨文件一致性检查（红黄绿分级）`,
      // 硬依赖专家审查通过
      dependsOn: [epExpertReviewId],
      weight: 1, parallelizable: false,
      // ACT: 主方案是三层全量校验；降级只跑视觉层快检
      fallbacks: [{
        reason: "红灯过多阻断，先跑视觉层快检",
        task: { category: "consistencyCheck", goal: `第 ${seg.episode} 集视觉一致性快检`, weight: 1, parallelizable: false, status: "pending" },
      }],
      status: "pending",
      scope: { episode: seg.episode },
    });

    const epComplianceId = id();
    tasks.push({
      id: epComplianceId, category: "complianceScan",
      goal: `第 ${seg.episode} 集成品合规管道（AIGC 标识 + 防撞）`,
      dependsOn: [epConsistencyId],
      weight: 1, parallelizable: false,
      status: "pending",
      scope: { episode: seg.episode },
    });

    prevEpisodeParseId = epComplianceId;
  }

  const exportId = id();
  tasks.push({
    id: exportId, category: "export",
    goal: `全剧封装发布，AIGC 标识注入 + C2PA manifest`,
    dependsOn: prevEpisodeParseId ? [prevEpisodeParseId] : [],
    weight: 1, parallelizable: false,
    status: "pending",
  });

  return {
    id: `graph-${Date.now()}`,
    projectName,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    tasks,
  };
}
