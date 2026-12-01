import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { useWorkspaceStore } from "./workspace";
import { useWorldStateStore } from "./worldState";
import { useHarnessStore } from "./harness";
import { modelChoices } from "./settings";
import { readAgentEvents } from "@/components/agent/replyStream";
import type { AgentEvent } from "@toonflow/server/agent/types";
import {
  assertBudget,
  BudgetExceededError,
  estimateTask,
  markDependentsStale,
  type TaskCategory,
} from "@toonflow/harness";
import { diagnose, quickModeLimits } from "@toonflow/contracts";
import type { PipelineArtifact } from "@toonflow/screenplay";
import createRaceGuard from "@/lib/raceGuard";
import useScreenplayDocument from "@/lib/screenplayDocument";
import { translate } from "@toonflow/i18n/vue";

// ACT: 流水线步骤状态管理 —— 文本生成类（Step 1-2）走 agent 流式调用，
// 多模态类（Step 3-7）委托 Harness 执行引擎。
// 每步状态完全由真实数据/运行时驱动，不写死前端完成态。

export type PipelineStepKey =
  | "concept"       // 创意立项
  | "script"        // 剧本大纲
  | "storyboard"    // 分镜脚本
  | "art"           // 美术角色
  | "audio"         // 音频方案
  | "packaging"     // 成片包装
  | "distribution"; // 发行运营

export type StepStatus = "idle" | "generating" | "done" | "failed";

export type OperationKind = "edit" | "optimize" | "redo" | "retry";

export interface StepRun {
  key: PipelineStepKey;
  status: StepStatus;
  runId?: string;
  error?: string;
  progressText?: string;
  /** agent 最后一次完整文本输出，用于 JSON 提取 */
  rawText?: string;
}

const stepOrder: PipelineStepKey[] = ["concept", "script", "storyboard", "art", "audio", "packaging", "distribution"];

const stepDependsOn: Record<PipelineStepKey, PipelineStepKey[]> = {
  concept: [],
  script: ["concept"],
  storyboard: ["script"],
  art: ["storyboard"],
  audio: ["art"],
  packaging: ["audio"],
  distribution: ["packaging"],
};

const stepBudgets: Record<PipelineStepKey, { category: TaskCategory; weight: number }> = {
  concept: { category: "parseScript", weight: 1 },
  script: { category: "screenplay", weight: 1 },
  storyboard: { category: "previs", weight: 2 },
  art: { category: "imageGen", weight: 1 },
  audio: { category: "audioGen", weight: 1 },
  packaging: { category: "exportVideo", weight: 1 },
  distribution: { category: "publish", weight: 1 },
};

interface ProjectSnapshot {
  directory?: string;
  projectName?: string;
}

interface BatchState {
  running: boolean;
  total: number;
  done: number;
  current: number;
  failed: number[];
  seeds: string[];
}

export const usePipelineStore = defineStore("pipeline", () => {
  const workspace = useWorkspaceStore();
  const worldState = useWorldStateStore();
  const harness = useHarnessStore();
  const guard = createRaceGuard();

  const steps = ref<Record<PipelineStepKey, StepRun>>({
    concept:      { key: "concept",      status: "idle" },
    script:       { key: "script",       status: "idle" },
    storyboard:   { key: "storyboard",   status: "idle" },
    art:          { key: "art",          status: "idle" },
    audio:        { key: "audio",        status: "idle" },
    packaging:    { key: "packaging",    status: "idle" },
    distribution: { key: "distribution", status: "idle" },
  });

  const quickMode = ref(false);
  const artifacts = ref<Partial<Record<PipelineStepKey, PipelineArtifact>>>({});
  const batch = ref<BatchState>({ running: false, total: 0, done: 0, current: 0, failed: [], seeds: [] });

  const anyGenerating = computed(() => Object.values(steps.value).some(s => s.status === "generating"));

  // ACT: M7 操作密度保护。10 分钟窗口内累计 12 次修改类操作且含 3 次重做/重试时，
  // 只在界面给出一次非阻塞的直通模式建议。阈值固定、不持久化、不预判意图；用户忽略后本会话不再提示。
  const densityWindowMs = 10 * 60 * 1000;
  const densityEventThreshold = 12;
  const densityRedoThreshold = 3;
  const operationEvents = ref<{ kind: OperationKind; at: number }[]>([]);
  const directModeDismissed = ref(false);

  const directModeSuggestion = computed(() => {
    if (directModeDismissed.value) return false;
    const recent = operationEvents.value.filter(event => event.at >= Date.now() - densityWindowMs);
    const redoCount = recent.filter(event => event.kind === "redo" || event.kind === "retry").length;
    return recent.length >= densityEventThreshold && redoCount >= densityRedoThreshold;
  });

  function recordOperation(kind: OperationKind) {
    const now = Date.now();
    operationEvents.value = operationEvents.value.filter(event => event.at >= now - densityWindowMs);
    operationEvents.value.push({ kind, at: now });
  }

  function dismissDirectModeSuggestion() {
    directModeDismissed.value = true;
  }

  function setStatus(key: PipelineStepKey, status: StepStatus, extra: Partial<StepRun> = {}) {
    steps.value[key] = { ...steps.value[key], status, ...extra };
  }

  function scopeOf(key: PipelineStepKey) {
    return `pipeline:${key}`;
  }

  function projectSnapshot(): ProjectSnapshot {
    return { directory: workspace.project?.directory, projectName: workspace.project?.name };
  }

  function snapshotChanged(snapshot: ProjectSnapshot) {
    return workspace.project?.directory !== snapshot.directory || workspace.project?.name !== snapshot.projectName;
  }

  function isAbortError(error: unknown) {
    return error instanceof Error && error.name === "AbortError";
  }

  function hasArtifact(key: PipelineStepKey) {
    return !!artifacts.value[key]?.text.trim();
  }

  function assertStepBudget(key: PipelineStepKey) {
    assertBudget(harness.budget, estimateTask(stepBudgets[key]), harness.budgetConfirmed);
  }

  function chargeStepBudget(key: PipelineStepKey) {
    const spent = estimateTask(stepBudgets[key]);
    harness.budget = {
      ...harness.budget,
      spentTokens: harness.budget.spentTokens + spent.tokenYuan,
      spentMinutes: harness.budget.spentMinutes + spent.seconds / 60,
    };
  }

  function quickPromptTail() {
    if (!quickMode.value) return "";
    return `\n\n快速模式：压缩输出，包装段不超过 ${quickModeLimits.package} 字，发行段不超过 ${quickModeLimits.release} 字，只保留可执行要点。`;
  }

  /** 只注入本步依赖的前置产物；未完成或空产物不进入上下文。 */
  function buildStepContext(key: PipelineStepKey, limit = quickMode.value ? 200 : 1200) {
    const sources: string[] = [];
    const chunks: string[] = [];
    for (const dependency of stepDependsOn[key]) {
      const artifact = artifacts.value[dependency];
      if (!artifact?.text.trim()) continue;
      sources.push(dependency);
      chunks.push(`【${dependency}·来源 ${artifact.source}${artifact.quick ? "·快速模式" : ""}】\n${artifact.text.slice(0, limit)}`);
    }
    return { text: chunks.join("\n\n"), sources };
  }

  function artifactOf(key: PipelineStepKey, text: string, status: PipelineArtifact["status"] = "done"): PipelineArtifact {
    const limited = key === "packaging"
      ? text.slice(0, quickModeLimits.package)
      : key === "distribution"
        ? text.slice(0, quickModeLimits.release)
        : text;
    return {
      stepKey: key,
      status,
      text: limited,
      source: "ai",
      quick: quickMode.value && (key === "packaging" || key === "distribution"),
      at: Date.now(),
    };
  }

  async function persistArtifact(key: PipelineStepKey, artifact: PipelineArtifact) {
    artifacts.value[key] = artifact;
    const directory = workspace.project?.directory;
    if (!directory) return;
    try {
      await useScreenplayDocument(directory).update(document => {
        document.projectName = worldState.state?.projectName || document.projectName || workspace.project?.name || "";
        document.pipelineArtifacts = { ...document.pipelineArtifacts, [key]: artifact };
        document.updatedAt = Date.now();
        return document;
      });
    } catch (error) {
      // 保存失败不回滚内存产物，界面可见并提示重试保存。
      ElMessage.error(`${translate("产物保存失败")}：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function loadFromWorkspace() {
    const directory = workspace.project?.directory;
    if (!directory) return;
    const loaded = await useScreenplayDocument(directory).read();
    const record = loaded.data.pipelineArtifacts ?? {};
    for (const key of stepOrder) {
      const artifact = record[key];
      if (!artifact || !artifact.text.trim()) continue;
      artifacts.value[key] = artifact;
      steps.value[key] = {
        ...steps.value[key],
        status: artifact.status === "failed" ? "failed" : "done",
        rawText: artifact.text,
        progressText: artifact.status === "interrupted" ? "生成已中断（已保留增量文本）" : steps.value[key].progressText,
      };
    }
  }

  async function archiveAlternatives(keys: PipelineStepKey[]) {
    const directory = workspace.project?.directory;
    if (!directory || !keys.length) return;
    await useScreenplayDocument(directory).update(document => {
      for (const key of keys) {
        const artifact = artifacts.value[key];
        if (!artifact) continue;
        document.pipelineArtifacts = {
          ...document.pipelineArtifacts,
          [`${key}:alternate:${Date.now()}`]: artifact,
        };
      }
      document.updatedAt = Date.now();
      return document;
    });
  }

  /** 修改或重新生成某步后按 regenerationMap 重置下游；人工已改产物时由用户选择覆盖或并列保存。 */
  async function resetDependents(key: PipelineStepKey) {
    const staleNumbers = markDependentsStale(String(stepOrder.indexOf(key) + 1));
    const staleKeys = staleNumbers
      .map(number => stepOrder[Number(number) - 1])
      .filter((value): value is PipelineStepKey => !!value);
    const affected = staleKeys.filter(candidate => hasArtifact(candidate) || steps.value[candidate].status === "done");
    if (!affected.length) return;

    const conflict = diagnose("PIPELINE_WRITE_CONFLICT");
    const overwrite = await ElMessageBox.confirm(
      translate("下游步骤已有产物。覆盖会清空这些产物；并列保存会保留旧产物副本。"),
      translate("联动重生成"),
      {
        confirmButtonText: translate("覆盖"),
        cancelButtonText: translate("并列保存"),
        distinguishCancelAndClose: true,
        type: "warning",
      },
    ).then(() => true).catch(() => false);

    if (!overwrite) await archiveAlternatives(staleKeys);
    for (const candidate of staleKeys) {
      steps.value[candidate] = { key: candidate, status: "idle" };
      delete artifacts.value[candidate];
    }
  }

  // ACT: 中断只作用于有 AbortSignal 的 agent 文本步骤；harness 步骤当前没有取消入口。
  function stopGeneration(key?: PipelineStepKey) {
    if (key) { guard.cancel(scopeOf(key)); return; }
    for (const candidate of stepOrder) guard.cancel(scopeOf(candidate));
  }

  function setQuickMode(value: boolean) {
    quickMode.value = value;
  }

  // ============ Step 1: 创意立项 ============
  async function runConcept(promptSeed?: string) {
    if (!worldState.hasState) {
      await worldState.load();
    }
    const ws = worldState.state;
    if (!ws) { ElMessage.error("World State 未加载"); return; }
    const snapshot = projectSnapshot();
    if (!snapshot.directory) { ElMessage.error("请先选择工作目录"); return; }

    const token = guard.begin(scopeOf("concept"));
    const step = steps.value.concept;
    step.status = "generating";
    step.error = undefined;
    step.progressText = "正在构思创意立项...";
    step.rawText = "";
    let streamed = "";

    try {
      assertStepBudget("concept");
      const result = await callAgentForStructuredOutput(
        `${buildConceptPrompt(ws.projectName, promptSeed)}${quickPromptTail()}`,
        {
          signal: token.signal,
          onDelta: delta => { streamed += delta; step.rawText = streamed; },
        },
      );
      if (!token.isCurrent() || snapshotChanged(snapshot)) return;
      const parsed = parseConceptResult(result.text);

      // 写回 World State
      const sb = ws.narrative.storyBible;
      if (parsed.worldRules?.length) sb.worldRules.push(...parsed.worldRules.filter(r => !sb.worldRules.includes(r)));
      if (parsed.visualMotifs?.length) sb.visualMotifs.push(...parsed.visualMotifs.filter(m => !sb.visualMotifs.includes(m)));
      if (parsed.forbiddenChanges?.length) sb.forbiddenChanges.push(...parsed.forbiddenChanges.filter(f => !sb.forbiddenChanges.includes(f)));
      if (parsed.characterArcs) Object.assign(sb.characterArcs, parsed.characterArcs);
      if (parsed.foreshadowing?.length) {
        for (const f of parsed.foreshadowing) {
          worldState.addForeshadowing(f.description, f.plantedEpisode, f.plannedPayoffEpisode);
        }
      }

      worldState.runConsistency();
      worldState.scheduleSave();
      chargeStepBudget("concept");
      step.status = "done";
      step.progressText = `✅ 创意立项完成：${sb.worldRules.length} 条世界规则，${Object.keys(sb.characterArcs).length} 个角色弧光`;
      await persistArtifact("concept", artifactOf("concept", result.text));
      ElMessage.success("创意立项已写入 World State");
    } catch (err) {
      await handleStepFailure("concept", step, err, streamed, snapshot);
    }
  }

  // ============ Step 2: 剧本大纲 ============
  async function runScript(promptSeed?: string) {
    if (!worldState.hasState) { await worldState.load(); }
    const ws = worldState.state;
    if (!ws) { ElMessage.error("World State 未加载"); return; }
    const snapshot = projectSnapshot();
    if (!snapshot.directory) { ElMessage.error("请先选择工作目录"); return; }

    const token = guard.begin(scopeOf("script"));
    const step = steps.value.script;
    step.status = "generating";
    step.error = undefined;
    step.progressText = "正在展开剧本大纲...";
    step.rawText = "";
    let streamed = "";

    try {
      assertStepBudget("script");
      const context = buildStepContext("script");
      const contextBlock = context.text ? `\n\n【前置步骤产物】\n${context.text}` : "";
      const result = await callAgentForStructuredOutput(
        `${buildScriptPrompt(ws, promptSeed)}${contextBlock}${quickPromptTail()}`,
        {
          signal: token.signal,
          onDelta: delta => { streamed += delta; step.rawText = streamed; },
        },
      );
      if (!token.isCurrent() || snapshotChanged(snapshot)) return;
      const parsed = parseScriptResult(result.text);

      // 写回 World State —— 场景
      for (const scene of (parsed.scenes ?? [])) {
        const id = scene.id ?? crypto.randomUUID();
        if (!ws.space.scenes[id]) {
          worldState.addScene(id, scene.name, { x: 0, y: 0, z: 0 });
        }
      }
      // 写回 World State —— 伏笔
      if (parsed.foreshadowing?.length) {
        for (const f of parsed.foreshadowing) {
          worldState.addForeshadowing(f.description, f.plantedEpisode, f.plannedPayoffEpisode);
        }
      }
      // 写回 World State —— 角色
      if (parsed.characters?.length) {
        for (const char of parsed.characters) {
          const id = char.id ?? crypto.randomUUID();
          if (!ws.space.characters[id]) {
            const firstScene = Object.keys(ws.space.scenes)[0] ?? crypto.randomUUID();
            worldState.upsertCharacter(id, char.name, firstScene);
          }
        }
      }

      worldState.runConsistency();
      worldState.scheduleSave();
      chargeStepBudget("script");
      step.status = "done";
      step.progressText = `✅ 剧本大纲完成：${Object.keys(ws.space.scenes).length} 个场景，${ws.narrative.foreshadowing.length} 条伏笔`;
      await persistArtifact("script", artifactOf("script", result.text));
      ElMessage.success("剧本大纲已写入 World State");
    } catch (err) {
      await handleStepFailure("script", step, err, streamed, snapshot);
    }
  }

  // ============ Step 3: 分镜脚本（AI 驱动镜头时间轴 → TrumanMap timeline）============
  async function runStoryboard(promptSeed?: string) {
    if (!worldState.hasState) { await worldState.load(); }
    const ws = worldState.state;
    if (!ws) { ElMessage.error("World State 未加载"); return; }
    const snapshot = projectSnapshot();
    if (!snapshot.directory) { ElMessage.error("请先选择工作目录"); return; }

    const sceneIds = Object.keys(ws.space.scenes);
    if (!sceneIds.length) {
      ElMessage.warning("还没有场景数据，请先完成「剧本大纲」步骤");
      steps.value.storyboard.status = "failed";
      steps.value.storyboard.error = "缺少场景数据";
      return;
    }

    const token = guard.begin(scopeOf("storyboard"));
    const step = steps.value.storyboard;
    step.status = "generating";
    step.error = undefined;
    step.progressText = "正在编排分镜时间轴...";
    step.rawText = "";
    let streamed = "";

    try {
      assertStepBudget("storyboard");
      const context = buildStepContext("storyboard");
      const contextBlock = context.text ? `\n\n【前置步骤产物】\n${context.text}` : "";
      const result = await callAgentForStructuredOutput(
        `${buildStoryboardPrompt(ws, promptSeed)}${contextBlock}${quickPromptTail()}`,
        {
          signal: token.signal,
          onDelta: delta => { streamed += delta; step.rawText = streamed; },
        },
      );
      if (!token.isCurrent() || snapshotChanged(snapshot)) return;
      const parsed = parseStoryboardResult(result.text, sceneIds);

      // 按场景分组，前缀累计镜头时长得到每镜起始秒数，写入 timeline
      let totalShots = 0;
      const sceneIdsInShots = [...new Set(parsed.shots.map(s => s.sceneId))];
      for (const sceneId of sceneIdsInShots) {
        const ordered = parsed.shots.filter(s => s.sceneId === sceneId);
        const starts: number[] = [];
        let cursor = 0;
        for (const s of ordered) {
          starts.push(cursor);
          cursor += Math.max(0.2, s.durationSeconds);
        }
        worldState.syncSceneTimeline(sceneId, starts);
        totalShots += ordered.length;
      }

      worldState.runConsistency();
      worldState.scheduleSave();
      chargeStepBudget("storyboard");
      step.status = "done";
      step.progressText = `✅ 分镜完成：${totalShots} 个镜头写入 timeline，可驱动 TrumanMap 预演`;
      await persistArtifact("storyboard", artifactOf("storyboard", result.text));
      ElMessage.success("分镜时间轴已写入 World State timeline");
    } catch (err) {
      await handleStepFailure("storyboard", step, err, streamed, snapshot);
    }
  }

  // ============ Step 3-7: Harness 委托 ============
  async function runHarnessStep(stepKey: PipelineStepKey) {
    const snapshot = projectSnapshot();
    if (!snapshot.directory) { ElMessage.error("请先选择工作目录"); return; }
    const token = guard.begin(scopeOf(stepKey));
    const step = steps.value[stepKey];
    step.status = "generating";
    step.error = undefined;
    step.progressText = "正在执行 Harness...";
    let streamed = "";

    try {
      assertStepBudget(stepKey);
      if (!harness.runtime?.graph) {
        await harness.buildFromWorldState();
      }
      if (!token.isCurrent()) return;
      await harness.run();
      if (!token.isCurrent() || snapshotChanged(snapshot)) return;
      chargeStepBudget(stepKey);
      step.status = "done";
      step.progressText = `✅ Harness 执行完成：${harness.stats.done}/${harness.taskList.length}`;
      const brief = `Harness ${harness.stats.done}/${harness.taskList.length} 完成。${harness.results.slice(0, 20).map(result => `${result.taskId}:${result.success ? "成功" : "失败"}`).join("；")}`;
      await persistArtifact(stepKey, artifactOf(stepKey, brief));
    } catch (err) {
      await handleStepFailure(stepKey, step, err, streamed, snapshot);
    }
  }

  async function runStep(key: PipelineStepKey, seed?: string) {
    if (key === "concept") await runConcept(seed);
    else if (key === "script") await runScript(seed);
    else if (key === "storyboard") await runStoryboard(seed);
    else await runHarnessStep(key);
  }

  async function handleStepFailure(
    key: PipelineStepKey,
    step: StepRun,
    error: unknown,
    streamed: string,
    snapshot: ProjectSnapshot,
  ) {
    if (snapshotChanged(snapshot)) return;
    if (isAbortError(error)) {
      if (streamed.trim()) {
        step.status = "done";
        step.progressText = "生成已中断（已保留增量文本）";
        await persistArtifact(key, artifactOf(key, streamed, "interrupted"));
      } else {
        step.status = "failed";
        step.error = "生成已中断";
      }
      return;
    }
    if (error instanceof BudgetExceededError) {
      const diagnosis = diagnose("BUDGET_EXCEEDED");
      step.status = "failed";
      step.error = "BUDGET_EXCEEDED";
      ElMessageBox.confirm(`${error.message}\n${translate(diagnosis.cause)}。${translate(diagnosis.suggestion)}`, translate("预算超限"), {
        confirmButtonText: translate("确认继续"),
        cancelButtonText: translate("取消"),
      }).then(async () => {
        harness.confirmBudget();
        await runStep(key);
      }).catch(() => { ElMessage.warning(translate("已取消，未调用模型")); });
      return;
    }
    const diagnosis = diagnose("PIPELINE_STEP_FAILED");
    step.status = "failed";
    step.error = error instanceof Error ? error.message : String(error);
    ElMessage.error(`${translate("生成步骤失败")}：${step.error}。${translate(diagnosis.suggestion)}`);
  }

  /** 依赖图驱动：先按依赖顺序补齐缺失前置，已完成且有产物的步骤不重复调用模型。 */
  async function runFromStep(key: PipelineStepKey, options: { seed?: string; regenerate?: boolean } = {}) {
    for (const dependency of stepDependsOn[key]) {
      if (hasArtifact(dependency)) continue;
      await runStep(dependency);
      if (steps.value[dependency].status !== "done") return;
    }
    if (options.regenerate ?? steps.value[key].status === "done") await resetDependents(key);
    await runStep(key, options.seed);
  }

  /** 一键执行前面所有未完成的步骤（串行） */
  async function runAllPrior(untilStep: PipelineStepKey) {
    const index = stepOrder.indexOf(untilStep);
    for (const key of stepOrder.slice(0, index)) {
      if (hasArtifact(key)) continue;
      await runStep(key);
      if (steps.value[key].status !== "done") return;
    }
  }

  async function runBatchCreative(seeds: string[]) {
    if (batch.value.running || !seeds.length) return;
    batch.value = { running: true, total: seeds.length, done: 0, current: 0, failed: [], seeds: [...seeds] };
    try {
      for (let index = 0; index < seeds.length; index++) {
        batch.value.current = index;
        steps.value.concept = { key: "concept", status: "idle" };
        delete artifacts.value.concept;
        await runStep("concept", seeds[index]);
        if (steps.value.concept.status !== "done") batch.value.failed.push(index);
        batch.value.done += 1;
      }
    } finally {
      batch.value.running = false;
    }
  }

  async function retryBatchItem(index: number) {
    const seed = batch.value.seeds[index];
    if (seed === undefined) return;
    batch.value.failed = batch.value.failed.filter(item => item !== index);
    steps.value.concept = { key: "concept", status: "idle" };
    delete artifacts.value.concept;
    await runStep("concept", seed);
    if (steps.value.concept.status !== "done") batch.value.failed.push(index);
  }

  return {
    steps, anyGenerating, quickMode, artifacts, batch,
    setStatus, setQuickMode, stopGeneration,
    runConcept, runScript, runStoryboard, runHarnessStep, runStep, runFromStep, runAllPrior,
    loadFromWorkspace, buildStepContext, resetDependents,
    runBatchCreative, retryBatchItem,
    directModeSuggestion, recordOperation, dismissDirectModeSuggestion,
  };
});

// ============ Agent 流式调用工具 ============

interface AgentCallOptions {
  signal?: AbortSignal;
  onDelta?: (delta: string) => void;
}

async function callAgentForStructuredOutput(prompt: string, options: AgentCallOptions = {}): Promise<{ text: string }> {
  const directory = (() => {
    const ps = useWorkspaceStore();
    return ps.project?.directory;
  })();
  if (!directory) throw new Error("请先选择工作目录");

  // ACT: 从 settings store 的 modelChoices 取第一个可用模型。
  // 用户在对话面板选过的模型会存在这里；如果还没加载或列表为空，抛错引导用户去设置。
  const models = modelChoices.value;
  const first = models[0];
  if (!first) throw new Error("没有可用的 AI 模型，请先在设置中配置或在对话面板选择一个模型");
  const providerId = first.providerId;
  const modelId = first.modelId;

  const runId = crypto.randomUUID();
  const response = await fetch("/api/agent", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-toonflow-workspace": "1" },
    signal: options.signal,
    body: JSON.stringify({
      prompt, directory, runId,
      providerId, modelId,
    }),
  });

  let fullText = "";
  let thinkingText = "";
  for await (const event of readAgentEvents<AgentEvent>(response, options.signal ?? new AbortController().signal)) {
    if (event.type === "text") {
      const delta = event.delta ?? "";
      fullText += delta;
      options.onDelta?.(delta);
    } else if (event.type === "thinking") {
      thinkingText += event.delta ?? "";
    }
  }

  if (!fullText.trim()) {
    throw new Error("AI 未返回任何文本内容");
  }
  return { text: fullText };
}

// ============ Prompt 构建 ============

function buildConceptPrompt(projectName: string, seed?: string): string {
  return [
    `你是一位资深的漫剧策划，请为项目《${projectName}》完成创意立项。`,
    seed ? `用户特别提到：${seed}` : "",
    `请用中文思考，然后输出一个合法的 JSON 对象，包含以下字段（不要输出其他内容，不要用 markdown 代码块包裹）：`,
    `{
  "worldRules": ["世界规则1", "世界规则2"],
  "visualMotifs": ["视觉母题1", "视觉母题2"],
  "forbiddenChanges": ["禁止变化1"],
  "characterArcs": {
    "char-protagonist": { "target": "最终状态", "currentProgress": 0 },
    "char-antagonist": { "target": "最终状态", "currentProgress": 0 }
  },
  "foreshadowing": [
    { "description": "伏笔描述", "plantedEpisode": 1, "plannedPayoffEpisode": 5 }
  ]
}`,
    `请直接输出 JSON，不要任何前缀、解释或 markdown 包裹。`,
  ].filter(Boolean).join("\n\n");
}

function buildScriptPrompt(ws: ReturnType<typeof useWorldStateStore>["state"] & object, seed?: string): string {
  const sb = (ws as { narrative?: { storyBible?: { worldRules?: string[]; characterArcs?: Record<string, unknown> } } })?.narrative?.storyBible;
  const rules = sb?.worldRules?.join("；") ?? "（尚未设定）";
  const arcs = Object.keys(sb?.characterArcs ?? {}).join(", ") || "（尚未设定）";

  return [
    `你是一位资深的漫剧编剧，请基于已有的创意立项展开剧本大纲。`,
    `\n已有世界规则：${rules}`,
    `已有角色弧光：${arcs}`,
    seed ? `\n用户特别提到：${seed}` : "",
    `\n请输出一个合法的 JSON 对象（不要 markdown 包裹），包含：`,
    `{
  "scenes": [
    { "id": "scene-001", "name": "场景名称", "description": "一句话描述" }
  ],
  "characters": [
    { "id": "char-protagonist", "name": "角色名" }
  ],
  "foreshadowing": [
    { "description": "新伏笔描述", "plantedEpisode": 1, "plannedPayoffEpisode": 3 }
  ]
}`,
    `场景建议 3-6 个，角色 2-5 个，伏笔 1-4 条。`,
  ].join("\n");
}

// ============ JSON 提取与解析 ============

interface ConceptResult {
  worldRules?: string[];
  visualMotifs?: string[];
  forbiddenChanges?: string[];
  characterArcs?: Record<string, { target: string; currentProgress: number }>;
  foreshadowing?: { description: string; plantedEpisode: number; plannedPayoffEpisode?: number }[];
}

interface ScriptResult {
  scenes?: { id?: string; name: string; description?: string }[];
  characters?: { id?: string; name: string }[];
  foreshadowing?: { description: string; plantedEpisode: number; plannedPayoffEpisode?: number }[];
}

function parseJsonFromText(text: string): Record<string, unknown> {
  // ACT: AI 返回的 JSON 可能被 markdown ```json ``` 包裹，也可能前后有废话。
  // 策略：先尝试直接 JSON.parse，失败则用正则提取最外层 { ... } 块。
  const trimmed = text.trim();

  // 1. 直接解析
  try { return JSON.parse(trimmed); } catch { /* fallthrough */ }

  // 2. 提取 markdown 代码块
  const codeBlockMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (codeBlockMatch) {
    try { return JSON.parse(codeBlockMatch[1]!.trim()); } catch { /* fallthrough */ }
  }

  // 3. 提取第一个 { ... } 块（贪婪匹配到最后一个 }）
  const braceMatch = trimmed.match(/\{[\s\S]*\}/);
  if (braceMatch) {
    try { return JSON.parse(braceMatch[0]!); } catch { /* fallthrough */ }
  }

  throw new Error("无法从 AI 输出中提取有效的 JSON");
}

function parseConceptResult(text: string): ConceptResult {
  const raw = parseJsonFromText(text);
  const result: ConceptResult = {};
  if (Array.isArray(raw.worldRules)) result.worldRules = raw.worldRules.filter((v): v is string => typeof v === "string");
  if (Array.isArray(raw.visualMotifs)) result.visualMotifs = raw.visualMotifs.filter((v): v is string => typeof v === "string");
  if (Array.isArray(raw.forbiddenChanges)) result.forbiddenChanges = raw.forbiddenChanges.filter((v): v is string => typeof v === "string");
  if (raw.characterArcs && typeof raw.characterArcs === "object") {
    const arcs: Record<string, { target: string; currentProgress: number }> = {};
    for (const [k, v] of Object.entries(raw.characterArcs)) {
      if (v && typeof v === "object" && typeof (v as { target?: unknown }).target === "string") {
        arcs[k] = { target: (v as { target: string }).target, currentProgress: Number((v as { currentProgress?: unknown }).currentProgress ?? 0) };
      }
    }
    if (Object.keys(arcs).length) result.characterArcs = arcs;
  }
  if (Array.isArray(raw.foreshadowing)) {
    result.foreshadowing = raw.foreshadowing
      .filter((v): v is Record<string, unknown> => !!v && typeof v === "object")
      .map((v) => ({
        description: String(v.description ?? ""),
        plantedEpisode: Number(v.plantedEpisode ?? 1),
        plannedPayoffEpisode: v.plannedPayoffEpisode != null ? Number(v.plannedPayoffEpisode) : undefined,
      }))
      .filter((f) => f.description.length > 0);
  }
  return result;
}

function parseScriptResult(text: string): ScriptResult {
  const raw = parseJsonFromText(text);
  const result: ScriptResult = {};
  if (Array.isArray(raw.scenes)) {
    result.scenes = raw.scenes
      .filter((v): v is Record<string, unknown> => !!v && typeof v === "object")
      .map((v) => ({
        id: typeof v.id === "string" ? v.id : undefined,
        name: String(v.name ?? "未命名场景"),
        description: typeof v.description === "string" ? v.description : undefined,
      }));
  }
  if (Array.isArray(raw.characters)) {
    result.characters = raw.characters
      .filter((v): v is Record<string, unknown> => !!v && typeof v === "object")
      .map((v) => ({
        id: typeof v.id === "string" ? v.id : undefined,
        name: String(v.name ?? "未命名角色"),
      }));
  }
  if (Array.isArray(raw.foreshadowing)) {
    result.foreshadowing = raw.foreshadowing
      .filter((v): v is Record<string, unknown> => !!v && typeof v === "object")
      .map((v) => ({
        description: String(v.description ?? ""),
        plantedEpisode: Number(v.plantedEpisode ?? 1),
        plannedPayoffEpisode: v.plannedPayoffEpisode != null ? Number(v.plannedPayoffEpisode) : undefined,
      }))
      .filter((f) => f.description.length > 0);
  }
  return result;
}

// ============ Step 3: 分镜脚本 ============

interface StoryboardShot {
  sceneId: string;
  /** 镜号描述：景别·运镜·画面内容 */
  description: string;
  /** 镜头时长（秒），0.2-30 之间 */
  durationSeconds: number;
}

interface StoryboardResult {
  shots: StoryboardShot[];
}

function buildStoryboardPrompt(ws: { space: { scenes: Record<string, { name: string }>; characters: Record<string, { name: string }> }; narrative: { storyBible: { worldRules: string[] } } }, seed?: string): string {
  const sceneList = Object.entries(ws.space.scenes)
    .map(([id, scene]) => `${id}（${scene.name}）`)
    .join("、");
  const charList = Object.values(ws.space.characters).map(c => c.name).join("、") || "（无角色数据）";
  const rules = ws.narrative.storyBible.worldRules.join("；") || "（尚未设定）";

  return [
    `你是一位资深的漫剧分镜师，请为以下场景编排分镜脚本（镜头时间轴）。`,
    `\n可用场景（必须使用这些 sceneId）：${sceneList}`,
    `出场角色：${charList}`,
    `世界规则：${rules}`,
    seed ? `\n用户特别提到：${seed}` : "",
    `\n请输出一个合法的 JSON 对象（不要 markdown 包裹），包含：`,
    `{
  "shots": [
    { "sceneId": "场景ID", "description": "景别·运镜·画面内容·对白", "durationSeconds": 4 }
  ]
}`,
    `要求：每个场景 3-6 个镜头，镜头按叙事顺序排列，时长 1-8 秒；景别用远景/全景/中景/近景/特写，运镜用固定/推/拉/摇/移/跟。`,
  ].filter(Boolean).join("\n");
}

function parseStoryboardResult(text: string, validSceneIds: string[]): StoryboardResult {
  const raw = parseJsonFromText(text);
  if (!Array.isArray(raw.shots) || !raw.shots.length) {
    throw new Error("AI 未返回有效的 shots 镜头列表");
  }
  const shots = (raw.shots as unknown[])
    .filter((v): v is Record<string, unknown> => !!v && typeof v === "object")
    .map((v) => ({
      sceneId: String(v.sceneId ?? ""),
      description: String(v.description ?? ""),
      durationSeconds: Number(v.durationSeconds ?? 3),
    }))
    .filter(s => validSceneIds.includes(s.sceneId))
    .map(s => ({ ...s, durationSeconds: Math.min(30, Math.max(0.2, Number.isFinite(s.durationSeconds) ? s.durationSeconds : 3)) }));
  if (!shots.length) {
    throw new Error("AI 返回的镜头未匹配任何已有场景，请重试");
  }
  return { shots };
}
