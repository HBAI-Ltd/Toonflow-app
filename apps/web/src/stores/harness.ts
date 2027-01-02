import axios from "axios";
import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { useWorldStateStore } from "./worldState";
import { useWorkspaceStore } from "./workspace";
import {
  buildTaskGraph,
  HarnessRuntime,
  executeTask,
  runAll,
  translateTask,
  estimateBudget,
  emptyBudget,
  setBudgetLimits,
  type Budget,
  appendEditableSurface,
  createEditableSurfaceHistory,
  getEditableSurface,
  isEditableSurfaceHistory,
  rollbackEditableSurface,
  type EditableSurfaceHistory,
  createProductionArchive,
  isProductionArchive,
  type ProductionArchive,
  type DeclarativeTask,
  type TaskResult,
  type BudgetEstimate,
} from "@toonflow/harness";
import { assertGenerationAllowed, type WorldState } from "@toonflow/world-state";
import useWorkspaceFiles from "@/lib/workspaceFiles";

// ACT: Harness store —— 声明式调度器在前端的运行入口。
// buildFromWorldState 从 World State 的 scenes/characters 自动构图；
// run() 执行时先跑本地 Task（一致性检查、合规占位），再输出翻译好的 canvas 操作链。
// call 由面板通过 getCanvasContext() 注入；无画布上下文时使用 stub，本地 Task 不受影响。

export const useHarnessStore = defineStore("harness", () => {
  const worldStateStore = useWorldStateStore();
  const workspaceStore = useWorkspaceStore();

  const runtime = ref<HarnessRuntime | null>(null);
  const budget = ref<Budget>(emptyBudget());
  const surfaceHistory = ref<EditableSurfaceHistory>(createEditableSurfaceHistory());
  const budgetConfirmed = ref(false);
  const running = ref(false);
  const results = ref<TaskResult[]>([]);
  const logs = ref<string[]>([]);

  const hasGraph = computed(() => runtime.value !== null);
  const taskList = computed(() => runtime.value?.graph.tasks ?? []);
  const runnableIds = computed(() => runtime.value?.snapshot().runnableIds ?? []);
  const stats = computed(() => runtime.value?.snapshot().stats ?? { total: 0, done: 0, failed: 0, pending: 0, skipped: 0 });

  // 预算沙盘：构图后自动预估 Token/时间
  const currentSurface = computed(() => getEditableSurface(surfaceHistory.value));
  const budgetEstimate = computed<BudgetEstimate | null>(() => {
    if (!runtime.value) return null;
    return estimateBudget(runtime.value.graph);
  });

  function log(msg: string) {
    logs.value.push(`[${new Date().toLocaleTimeString()}] ${msg}`);
  }

  async function loadSurface(directory: string) {
    const files = useWorkspaceFiles(directory);
    if (!(await files.exists("editableSurface.json"))) return;
    const saved = await files.readJson<unknown>("editableSurface.json").catch(error => {
      if (axios.isAxiosError(error) && error.response?.status === 404) return null;
      throw error;
    });
    if (!saved) return;
    if (!isEditableSurfaceHistory(saved)) throw new Error("editableSurface.json 结构无效");
    surfaceHistory.value = saved;
  }

  async function reloadSurface() {
    const directory = workspaceStore.project?.directory;
    if (!directory) throw new Error("请先选择工作目录");
    await loadSurface(directory);
  }

  async function saveSurface(next: EditableSurfaceHistory) {
    const directory = workspaceStore.project?.directory;
    if (!directory) throw new Error("请先选择工作目录");
    await useWorkspaceFiles(directory).writeJson("editableSurface.json", next);
    surfaceHistory.value = next;
  }

  // ACT: 只持久化任务运行态与待人工节点，不存整图；状态未变化时不重复写盘。
  const tasksFile = "harnessTasks.json";
  let lastTasksSignature = "";

  interface PersistedTask {
    id: string;
    category: string;
    status: string;
    error?: string;
    /** 任务作用域场景；场景表变化后同名 ID 可能已指向别的场景，恢复时必须比对 */
    sceneId?: string;
    pendingNodes?: { nodeType: string; taskId: string; sceneId?: string }[];
  }

  async function persistTasks(directory: string) {
    // 旧项目结果不写新项目：目录快照不一致直接丢弃。
    if (workspaceStore.project?.directory !== directory) return;
    const tasks = runtime.value?.graph.tasks ?? [];
    if (!tasks.length) return;
    const pendingByTask = new Map(results.value
      .filter(result => result.manualGenerationRequired)
      .map(result => [result.taskId, result.pendingNodes ?? []]));
    const persisted: PersistedTask[] = tasks.map(task => {
      const pending = pendingByTask.get(task.id);
      return {
        id: task.id,
        category: task.category,
        status: task.status,
        ...(task.scope?.sceneId ? { sceneId: task.scope.sceneId } : {}),
        ...(task.error ? { error: task.error } : {}),
        ...(pending && pending.length ? { pendingNodes: pending } : {}),
      };
    });
    const signature = JSON.stringify(persisted);
    if (signature === lastTasksSignature) return;
    if (workspaceStore.project?.directory !== directory) return;
    lastTasksSignature = signature;
    await useWorkspaceFiles(directory).writeJson(tasksFile, { updatedAt: Date.now(), tasks: persisted });
  }

  /** 构图后恢复运行态；解析失败返回空，不覆盖原文件 */
  async function restoreTasks(directory: string) {
    // 项目切换后旧结果不参与恢复；开始时取目录快照，恢复前再比对一次。
    if (workspaceStore.project?.directory !== directory) return;
    const files = useWorkspaceFiles(directory);
    if (!(await files.exists(tasksFile))) return;
    const saved = await files.readJson<{ tasks?: PersistedTask[] }>(tasksFile).catch(() => null);
    if (!saved || !Array.isArray(saved.tasks)) return;
    if (workspaceStore.project?.directory !== directory) return;
    const graph = runtime.value?.graph;
    if (!graph) return;
    let restoredPending = 0;
    for (const task of graph.tasks) {
      const restored = saved.tasks.find(item => item.id === task.id);
      if (!restored) continue;
      // 任务 ID 是位置编号：类别或场景对不上时，旧状态不能套到新任务上。
      if (restored.category !== task.category) continue;
      if (restored.sceneId !== undefined && restored.sceneId !== task.scope?.sceneId) continue;
      task.status = restored.status as typeof task.status;
      if (restored.error) (task as { error?: string }).error = restored.error;
      if (restored.pendingNodes?.length) {
        results.value.push({
          taskId: task.id,
          success: false,
          manualGenerationRequired: true,
          pendingNodes: restored.pendingNodes,
        });
        restoredPending += 1;
      }
    }
    if (restoredPending > 0) log(`已恢复 ${restoredPending} 个待人工节点`);
  }

  /** 从 World State 自动构建 TaskGraph —— 每个 scene = 一组 previs → image → consistency */
  async function buildFromWorldState() {
    // ACT: 健壮性：如果 World State 还没加载（watch 可能因 HMR 时序没触发），先手动 load。
    if (!worldStateStore.hasState) {
      log("World State 未初始化，正在加载...");
      await worldStateStore.load();
    }
    const ws = worldStateStore.state;
    if (!ws) throw new Error("World State 加载失败，请先选择工作目录");
    const directory = workspaceStore.project?.directory;
    if (!directory) throw new Error("请先选择工作目录");
    await loadSurface(directory);

    worldStateStore.runConsistency(currentSurface.value.precheckRules);
    assertGenerationAllowed(ws, currentSurface.value.precheckRules);
    const sceneIds = Object.keys(ws.space.scenes);
    if (sceneIds.length === 0) {
      // 无场景时至少生成一个默认图，方便演示
      runtime.value = new HarnessRuntime(
        buildTaskGraph(ws.projectName, [{ episode: 1, scenes: ["scene-default"] }]),
        ws,
      );
    } else {
      // 每个 scene 当一集（简化：后续可接分镜展开）
      runtime.value = new HarnessRuntime(
        buildTaskGraph(ws.projectName, [{ episode: 1, scenes: sceneIds }]),
        ws,
      );
    }
    budget.value = setBudgetLimits(emptyBudget(), budget.value.maxTokens, budget.value.maxMinutes);
    budgetConfirmed.value = false;
    results.value = [];
    logs.value = [];
    // 任务 ID 按 t1..tN 生成，换项目后可能与本项目签名相同；重建图后必须允许重新写盘。
    lastTasksSignature = "";
    log(`构图完成：${runtime.value.graph.tasks.length} 个 Task，${sceneIds.length} 个场景`);
    await restoreTasks(directory);
  }

  /** 打印所有 Task 翻译后的 canvas 操作计划（不执行） */
  function dryRun() {
    if (!runtime.value) throw new Error("请先 buildFromWorldState");
    const ws = worldStateStore.state!;
    const pending = runtime.value.graph.tasks.filter(t => t.status === "pending" || t.status === "running");
    const plans: Record<string, { goal: string; operations: { name: string; args: Record<string, unknown> }[] }> = {};
    for (const task of pending) {
      const calls = translateTask(task, ws);
      plans[task.id] = { goal: task.goal, operations: calls };
      log(`${task.id} (${task.category}): ${calls.length} 个 canvas 操作，goal="${task.goal.slice(0, 50)}..."`);
    }
    return plans;
  }

  /**
   * 执行所有 runnable Task。
   * @param canvasContextCall 画布操作入口 —— 从 CanvasContext.call 拿到后传入，Harness 就能真跑。
   */
  async function run(canvasContextCall?: (request: { name: string; args: Record<string, unknown> }, signal?: AbortSignal) => Promise<unknown>, signal?: AbortSignal) {
    if (!runtime.value) throw new Error("请先 buildFromWorldState");
    if (running.value) return;

    const ws = worldStateStore.state!;
    const directory = workspaceStore.project?.directory;
    if (!directory) throw new Error("请先选择工作目录");
    const files = useWorkspaceFiles(directory);
    await loadSurface(directory);
    // ACT: 每次执行前重新校验，覆盖 graph 已构建后 World State 新增红灯的重复执行路径。
    assertGenerationAllowed(ws, currentSurface.value.precheckRules);
    const savedArchive = await files.readJson<unknown>("productionArchive.json").catch(error => {
      if (axios.isAxiosError(error) && error.response?.status === 404) return null;
      throw error;
    });
    let archive: ProductionArchive = createProductionArchive(directory);
    if (savedArchive) {
      if (!isProductionArchive(savedArchive)) throw new Error("productionArchive.json 结构无效");
      archive = savedArchive;
    }

    let callCount = 0;
    const ctx = {
      worldState: ws as unknown as WorldState,
      runtime: runtime.value,
      archive,
      budget: budget.value,
      budgetConfirmed: budgetConfirmed.value,
      routingPolicy: currentSurface.value.routingPolicy,
      precheckRules: currentSurface.value.precheckRules,
      reviewCriteria: currentSurface.value.reviewCriteria,
      promptTemplates: currentSurface.value.promptTemplates,
      ...(signal ? { signal } : {}),
      call: async (request: { name: string; args: Record<string, unknown> }, signal?: AbortSignal) => {
        callCount++;
        if (canvasContextCall) {
          // ACT: 真实调用 —— 走 CanvasContext.call
          log(`  [canvas] ${request.name}(${JSON.stringify(request.args).slice(0, 80)})`);
          return canvasContextCall(request, signal);
        }
        // ACT: 降级 stub —— 没有画布上下文时继续跑（本地 Task 不受影响）
        log(`  [stub] canvas.${request.name} (无画布上下文，跳过)`);
        return { nodeId: crypto.randomUUID(), ...request.args };
      },
    };

    running.value = true;
    // 每次执行重新记录本轮结果，避免旧任务的待人工项混入本次统计。
    results.value = [];
    // 失败或上次中断的任务重新排队，否则重试会直接跳过。
    runtime.value.resetFailed();
    try {
      const summary = await runAll(ctx, (result) => {
        results.value.push(result);
        if (result.route) log(`[路由] ${result.taskId} ${result.route.tier}：${result.route.reason}`);
        const fallbacks = (result.attempts?.length ?? 1) - 1;
        if (fallbacks > 0) log(`${result.taskId} 经 ${fallbacks} 次降级${result.success ? "成功" : "仍失败"}`);
        log(`${result.success ? "✅" : "❌"} ${result.taskId} (${result.success ? "done" : result.error ?? "failed"})`);
      });
      log(`执行完成：${summary.done} done / ${summary.failed} failed；canvas.call 共 ${callCount} 次`);
    } finally {
      try {
        if (ctx.archive !== archive) await files.writeJson("productionArchive.json", ctx.archive);
      } finally {
        running.value = false;
      }
      // 运行结束写一次任务运行态；写入失败不阻断本次结果展示。
      await persistTasks(directory).catch(() => undefined);
    }
  }

  /** 重置 TaskGraph 状态但保留图结构 */
  function reset() {
    if (!runtime.value) return;
    for (const task of runtime.value.graph.tasks) {
      task.status = "pending";
      task.result = undefined;
      task.error = undefined;
    }
    budget.value = setBudgetLimits(emptyBudget(), budget.value.maxTokens, budget.value.maxMinutes);
    budgetConfirmed.value = false;
    results.value = [];
    log("图已重置");
  }

  async function appendRoutingPolicy(failUpgradeThreshold: number) {
    const current = currentSurface.value;
    const next = appendEditableSurface(surfaceHistory.value, {
      promptTemplates: current.promptTemplates,
      routingPolicy: { failUpgradeThreshold: Math.max(1, Math.floor(failUpgradeThreshold)) },
      precheckRules: current.precheckRules,
      reviewCriteria: current.reviewCriteria,
    });
    await saveSurface(next);
  }

  async function rollbackSurface(version: number) {
    await saveSurface(rollbackEditableSurface(surfaceHistory.value, version));
  }

  function setBudget(maxTokens: number, maxMinutes: number) {
    budget.value = setBudgetLimits(budget.value, maxTokens, maxMinutes);
    budgetConfirmed.value = false;
  }

  function confirmBudget() {
    budgetConfirmed.value = true;
  }

  return {
    // state
    runtime, running, results, logs, budget, surfaceHistory, budgetConfirmed,
    // computed
    hasGraph, taskList, runnableIds, stats, budgetEstimate, currentSurface,
    // actions
    log, buildFromWorldState, dryRun, run, reset, setBudget, confirmBudget, appendRoutingPolicy, rollbackSurface, reloadSurface, persistTasks, restoreTasks,
  };
});
