import type { HarnessRuntime } from "./stateMachine";
import type { DeclarativeTask, TaskCategory } from "./types";
import { checkWorldState, collectSceneAnchors, summarizeFreezeState, type WorldState, type AnchorInheritance } from "@toonflow/world-state";
import { runParallelReview, runQuickReview, type ReviewBatch, type ShotPlan } from "./agentCluster";
import { recordFailure, recordRoute, type ProductionArchive } from "./archive";
import { assertBudget, chargeBudget, estimateTask } from "./budget";
import { routeModel, type ModelRoute, type RoutingPolicy } from "./routing";
import type { EditableSurface } from "./surface";
import type { Budget, ModelTier } from "./types";

// ACT: Harness 执行引擎 —— 把声明式 Task 翻译成 canvas.call() 操作序列。
// 和 DAG 的区别：这里每个 Task 是一个目标（goal），
// translate 函数决定"用什么 canvas 操作组合来实现这个目标"，
// 失败时由 executeWithFallback 在同一任务槽位触发降级链。

// ACT: 宽松类型解耦 canvas 包 —— harness 不直接 import canvas，
// 避免 workspace 循环依赖。CanvasCall 的 name 实际值就是 "addNode" / "nodeTools" 等。
export interface CanvasCall {
  name: string;
  args: Record<string, unknown>;
}

export interface ExecuteContext {
  /** 画布操作入口（来自 CanvasContext.call） */
  call: (request: { name: string; args: Record<string, unknown> }, signal?: AbortSignal) => Promise<unknown>;
  worldState: WorldState;
  runtime: HarnessRuntime;
  archive?: ProductionArchive;
  budget?: Budget;
  /** 用户确认后允许本次恢复继续超预算执行 */
  budgetConfirmed?: boolean;
  routingPolicy?: RoutingPolicy;
  precheckRules?: EditableSurface["precheckRules"];
  reviewCriteria?: EditableSurface["reviewCriteria"];
  promptTemplates?: EditableSurface["promptTemplates"];
  signal?: AbortSignal;
}

export interface TaskResult {
  taskId: string;
  success: boolean;
  output?: unknown;
  error?: string;
  attempts?: { reason: string; error?: string; tier?: ModelTier }[];
  route?: ModelRoute;
  needsUserChoice?: boolean;
  /** 生成类任务只创建了节点、需用户在画布手动触发生成时为 true */
  manualGenerationRequired?: boolean;
  /** 等待手动生成的节点清单；nodeType 与画布节点类型一致 */
  pendingNodes?: { nodeType: string; taskId: string; sceneId?: string }[];
}

/**
 * 根据 Task category 翻译出 canvas 操作序列。
 * 某些 category 是本地逻辑（consistencyCheck / complianceScan / export），不走 canvas。
 */
export function translateTask(task: DeclarativeTask, state: WorldState): CanvasCall[] {
  const calls: CanvasCall[] = [];
  const sceneId = task.scope?.sceneId;

  switch (task.category) {
    case "parseScript":
      // 解析剧本 → 就是 TrumanMap 里已经有的场景结构，不再重复跑
      // 这个 Task 主要是"声明一个阶段完成"，不触发新 canvas 操作
      break;

    case "previs":
      // 分镜预演 → 对应 TrumanMap 节点已在画布上，主要做校验
      // 这里声明式留空；TrumanMap 的 scheduleWorldStateSync 已自动同步
      break;

    case "imageGen":
    case "videoGen":
    case "audioGen": {
      const nodeType = task.category === "imageGen" ? "imageGenerationNode"
        : task.category === "videoGen" ? "videoGenerationNode"
        : "audioGenerationNode";
      // ACT: translateTask 只构造 canvas schema 接受的字段（type/position/label）。
      // anchors / generationHints 是 Harness 上层给 World State / 合规管道用的元数据，
      // 不走 canvas.call，由 executeTask 成功后在 runtime.complete 里挂载到 Task result。
      calls.push({
        name: "addNode",
        args: {
          type: nodeType,
          position: { x: 0, y: 0 },
          label: `${task.category === "imageGen" ? "图像" : task.category === "videoGen" ? "视频" : "音频"}-${task.modelTier ?? "cost"}-${sceneId ?? "auto"}`,
        },
      });
      break;
    }

    case "localInpaint":
      // ACT: 局部重生成需要先查画布上已有节点。Canvas 没 findCanvasNodes，这里声明留空。
      // 后续可接 "getCanvas" + 过滤 + 定位 nodeId 再调 "nodeTools"。
      break;

    case "consistencyCheck":
    case "screenplay":
    case "review":
    case "qualityReview":
    case "complianceScan":
    case "publish":
    case "export":
    case "exportVideo":
      break;
  }

  return calls;
}

/** 本地逻辑类 category 的 handler（不走 canvas） */
export async function runLocalTask(task: DeclarativeTask, ctx: ExecuteContext): Promise<unknown> {
  switch (task.category) {
    case "parseScript":
      return { skipped: "scene structure already in TrumanMap" };

    case "screenplay":
      return { skipped: "screenplay handled by the workspace pipeline" };

    case "exportVideo":
      return { skipped: "video export handled by publish" };

    case "consistencyCheck": {
      const issues = checkWorldState(ctx.worldState, ctx.precheckRules);
      const summary = summarizeFreezeState(ctx.worldState);
      return { issues, freezeSummary: summary };
    }

    case "previs":
      return { skipped: "TrumanMap sync handles previs" };

    case "complianceScan": {
      // ACT: 合规管道 —— 动态 import 保持 harness 与 compliance 解耦。
      const sceneId = task.scope?.sceneId ?? "global";
      const episode = task.scope?.episode;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const mod: any = await import("@toonflow/compliance").catch(() => null);
      const runCompliancePipe = mod?.runCompliancePipe as undefined | ((input: unknown) => Promise<unknown>);
      const quickHash = mod?.quickHash ?? ((s: string) => s.slice(0, 16));
      if (!runCompliancePipe) return { todo: "compliance package not installed" };

      // 从 World State 拼 AIGC 身份 —— 模型 ID / 节点链 / 锚定资产引用
      const modelIds: string[] = []; // ACT: 后续从 ModelCatalog 注入
      const anchorRefs = ctx.worldState.visual.characters
        ? Object.values(ctx.worldState.visual.characters).flatMap(c =>
            c.anchorAssets.map(a => ({ characterId: c.id, assetType: a.type, assetHash: a.sha256 ?? "" })),
          )
        : [];

      const result = (await runCompliancePipe({
        sceneId,
        episode,
        scanInput: {
          prompt: task.goal,
          characterNames: Object.keys(ctx.worldState.visual.characters ?? {}),
        },
        identity: {
          platform: "Toonflow",
          generatedAt: Date.now(),
          modelIds,
          promptHash: quickHash(task.goal),
          nodeChain: ["parseScript", "previs", "imageGen", "complianceScan"],
          projectRef: { name: ctx.worldState.projectName, sceneId, episode },
          anchorRefs: anchorRefs.length > 0 ? anchorRefs : undefined,
        },
      })) as {
        pass: boolean;
        report: { warnings: string[] };
        drawtextFilter: { filterComplex: string };
        manifest: { assertions: unknown[] };
        companionPath?: string;
      };

      // 防撞 block → 返回 fail，HarnessRuntime 自动降级
      if (!result.pass) {
        throw new Error(`防撞筛查未通过：${result.report.warnings.join("; ")}`);
      }
      return {
        compliance: result.report,
        drawtextFilter: result.drawtextFilter.filterComplex,
        manifestAssertions: result.manifest.assertions.length,
        companionPath: result.companionPath,
      };
    }

    case "review":
    case "qualityReview": {
      // ACT: 专家 Agent 并行审查 —— 主控导演 + 6 类专家 + 交叉否决
      const sceneId = task.scope?.sceneId;
      const episode = task.scope?.episode;
      const plan: ShotPlan | undefined = undefined; // ACT: 后续 TrumanMap 同步后注入真实分镜
      const qualityReviewPrompt = ctx.promptTemplates?.qualityReview?.trim();

      const reviewContext = {
        shotPlan: plan,
        worldState: ctx.worldState,
        taskGoal: qualityReviewPrompt ? `${qualityReviewPrompt}\n\n原始目标：${task.goal}` : task.goal,
        sceneId,
        episode,
      };
      const batch: ReviewBatch = await (plan
        ? runParallelReview(reviewContext, { reviewCriteria: ctx.reviewCriteria })
        : runQuickReview(reviewContext, { reviewCriteria: ctx.reviewCriteria }));

      // 交叉否决触发 → throw → executeWithFallback 降级
      if (batch.arbitration?.verdict === "reject") {
        const details = batch.reviews.filter(r => r.verdict === "reject")
          .flatMap(r => r.issues.map(i => `[${r.agent}] ${i}`)).join("; ");
        throw new Error(`专家审查否决: ${batch.arbitration.summary} | ${details}`);
      }

      return {
        elapsedMs: batch.elapsedMs,
        arbitration: batch.arbitration,
        promptTemplateApplied: qualityReviewPrompt ? "qualityReview" : "default",
        reviewGoal: reviewContext.taskGoal,
        perAgent: batch.reviews.map(r => ({ agent: r.agent, verdict: r.verdict, score: r.score, issues: r.issues })),
      };
    }

    case "publish":
    case "export": {
      // ACT: 单平台发布适配器 —— 动态 import 保持 harness 与 publish 解耦。
      // 合规元数据（AIGC 标识 + C2PA manifest）由合规管道提前生成，这里只消费。
      const sceneId = task.scope?.sceneId;
      const episode = task.scope?.episode ?? 1;

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const mod: any = await import("@toonflow/publish").catch(() => null);
      const publish = mod?.publish as undefined | ((raw: unknown) => Promise<unknown>);
      const listPlatforms = mod?.listPlatforms as undefined | (() => string[]);
      if (!publish) return { todo: "publish package not installed" };

      // 选默认平台：优先用户配置，否则选第一个注册平台
      const platforms = listPlatforms?.() ?? [];
      const platform: string = ctx.worldState.projectName ? "douyin" : (platforms[0] ?? "douyin");

      const result = (await publish({
        platform,
        videoPath: `output/ep${episode}${sceneId ? `-scene-${sceneId}` : ""}.mp4`,
        title: `${ctx.worldState.projectName} · 第${episode}集${sceneId ? ` · ${sceneId}` : ""}`,
        description: task.goal,
        tags: ["#漫剧", "#AI生成", "#Toonflow"],
        // ACT: 合规管道（complianceScan）已在前序 Task 生成，后续可通过 World State 挂载点传递
        aigcLabel: "AI生成 · Toonflow",
        // c2paManifestPath / drawtextFilter 后续从 complianceScan 的 result 里挂载
        visibility: "public",
      })) as {
        status: string;
        platformPostId?: string;
        publishUrl?: string;
        compliance: { aigcInjected: boolean; c2paAttached: boolean };
        error?: string;
      };

      if (result.status === "failed") {
        throw new Error(`发布失败: ${result.error ?? "unknown"}`);
      }
      return {
        platform: result,
        status: result.status,
        compliance: result.compliance,
        publishUrl: result.publishUrl,
      };
    }

    case "imageGen":
    case "videoGen":
    case "audioGen":
    case "localInpaint":
      throw new Error(`category ${task.category} 需要 canvas 操作，不该走 runLocalTask`);
  }
}

/**
 * 执行单个方案：翻译 → 跑 canvas 操作链 → 回写 Task 状态。
 * 降级由 executeWithFallback 统一编排，避免单方案执行时另建任务 ID。
 */
export async function executeTask(task: DeclarativeTask, ctx: ExecuteContext): Promise<TaskResult> {
  const { runtime, call, signal } = ctx;
  // 中断后不再启动新任务：本地逻辑类（审查/合规/发布）不会自己检查 signal，必须在入口拦截。
  signal?.throwIfAborted();
  runtime.start(task.id);

  try {
    // 本地逻辑类直接跑
    const localCategories: TaskCategory[] = [
      "parseScript",
      "consistencyCheck",
      "previs",
      "complianceScan",
      "qualityReview",
      "screenplay",
      "review",
      "publish",
      "exportVideo",
      "export",
    ];
    if (localCategories.includes(task.category)) {
      const result = await runLocalTask(task, ctx);
      runtime.complete(task.id, result);
      return { taskId: task.id, success: true, output: result };
    }

    // Canvas 操作类
    const calls = translateTask(task, ctx.worldState);
    if (calls.length === 0) {
      if (task.category === "localInpaint") {
        // ACT: 局部重生成需要画布定位能力，当前无法自动触发节点生成，明确要求用户手动执行。
        const output = { skipped: "local inpainting requires manual generation" };
        runtime.complete(task.id, output);
        return {
          taskId: task.id,
          success: true,
          output,
          manualGenerationRequired: true,
          pendingNodes: [{ nodeType: "localInpaint", taskId: task.id, sceneId: task.scope?.sceneId }],
        };
      }
      runtime.complete(task.id, { skipped: "no canvas calls generated" });
      return { taskId: task.id, success: true, output: { skipped: true } };
    }

    const results: unknown[] = [];
    let lastAddedNodeId: string | undefined;

    for (const op of calls) {
      signal?.throwIfAborted();
      let args = { ...op.args };
      // 把 translateTask 里的 TO_FILL_AFTER_ADD 占位替换成实际 nodeId
      if (op.name === "nodeTools" && args.nodeId === "TO_FILL_AFTER_ADD" && lastAddedNodeId) {
        args.nodeId = lastAddedNodeId;
      }

      const result = await call({ name: op.name, args }, signal);
      results.push(result);

      // addNode 返回 { node: { id, ... } }
      if (op.name === "addNode" && result && typeof result === "object") {
        const r = result as { node?: { id?: string }; id?: string };
        const maybeId = r.node?.id ?? r.id;
        if (maybeId) lastAddedNodeId = maybeId;
      }
    }

    runtime.complete(task.id, results);
    const generationCategories: TaskCategory[] = ["imageGen", "videoGen", "audioGen"];
    const manualGenerationRequired = generationCategories.includes(task.category)
      && calls.every(op => op.name === "addNode");
    return {
      taskId: task.id,
      success: true,
      output: results,
      manualGenerationRequired: manualGenerationRequired || undefined,
      pendingNodes: manualGenerationRequired
        ? [{ nodeType: String(calls[0]?.args.type ?? task.category), taskId: task.id, sceneId: task.scope?.sceneId }]
        : undefined,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    task.status = "failed";
    task.error = message;
    runtime.graph.updatedAt = Date.now();
    return { taskId: task.id, success: false, error: message };
  }
}

/** 在同一任务槽位按主方案 → fallbacks 顺序执行，成功后下游依赖继续满足。 */
export async function executeWithFallback(task: DeclarativeTask, ctx: ExecuteContext): Promise<TaskResult> {
  const attempts = [{ task, reason: "primary" }, ...task.fallbacks ?? []];
  const history: { reason: string; error?: string; tier?: ModelTier }[] = [];
  let lastError = "unknown";
  let lastRoute: ModelRoute | undefined;

  for (const [index, attempt] of attempts.entries()) {
    task.category = attempt.task.category;
    task.goal = attempt.task.goal;
    task.weight = attempt.task.weight;
    task.parallelizable = attempt.task.parallelizable;
    task.status = "pending";
    task.result = undefined;
    task.error = undefined;

    const generation = task.category === "imageGen" || task.category === "videoGen" || task.category === "audioGen";
    const route = generation ? routeModel(
      task.routing?.complexity ?? "low",
      task.routing?.quality ?? "standard",
      index,
      ctx.routingPolicy,
    ) : undefined;
    task.modelTier = route?.tier;
    lastRoute = route;

    const estimate = estimateTask(attempt.task);
    if (ctx.budget) assertBudget(ctx.budget, estimate, ctx.budgetConfirmed);
    const result = await executeTask(task, ctx);
    if (ctx.budget) Object.assign(ctx.budget, chargeBudget(ctx.budget, estimate));
    if (ctx.archive && route) ctx.archive = recordRoute(ctx.archive, task.id, `attempt-${index}`, route);
    const record = { reason: attempt.reason, error: result.error, tier: route?.tier };
    history.push(record);
    if (result.success) return { ...result, route, attempts: history };

    lastError = result.error ?? "unknown";
    if (ctx.archive) ctx.archive = recordFailure(ctx.archive, task.id, `attempt-${index}`, lastError);
  }

  return {
    taskId: task.id,
    success: false,
    error: lastError,
    needsUserChoice: attempts.length > 1,
    route: lastRoute,
    attempts: history,
  };
}

/**
 * 简易调度器：跑所有 runnable 任务，直到全部 done/failed。
 * 当前版本是串行 loop；后续可扩展为并行执行同 parallelizable 任务。
 */
export async function runAll(ctx: ExecuteContext, onResult?: (result: TaskResult) => void): Promise<{ done: number; failed: number }> {
  let safety = 0;
  const maxIter = ctx.runtime.graph.tasks.length * 3; // 留够 fallback 轮次
  while (safety++ < maxIter) {
    const runnable = ctx.runtime.runnable();
    if (runnable.length === 0) break;
    // 串行（安全优先）；parallelizable 标记留给未来并行化
    for (const task of runnable) {
      const result = await executeWithFallback(task, ctx);
      onResult?.(result);
      if (!result.success) break; // 失败时先停，让 fallback 有机会跑
    }
  }
  const stats = ctx.runtime.snapshot().stats;
  return { done: stats.done, failed: stats.failed };
}
