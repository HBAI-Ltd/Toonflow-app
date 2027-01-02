import { defineStore } from "pinia";
import { computed, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { useWorkspaceStore } from "./workspace";
import { useWorldStateStore } from "./worldState";
import { useHarnessStore } from "./harness";
import { ensureModelChoices, modelChoices, masterQualityFlags, readLastTextModel } from "./settings";
import { findNodeModel } from "@toonflow/nodes-scaffold/nodeAi";
import { readAgentEvents } from "@/components/agent/replyStream";
import type { AgentEvent } from "@toonflow/server/agent/types";
import {
  assertBudget,
  BudgetExceededError,
  estimateTask,
  markDependentsStale,
  type TaskCategory,
} from "@toonflow/harness";
import { diagnose, extractJson, quickModeLimits } from "@toonflow/contracts";
import {
  buildInjectionRecord, buildTruthSubset, bumpTruthVersion, CharacterProfileSchema, EpisodePlanSchema,
  shotCardSchema, createDefaultVisualStyle, evaluateShotCardComplete, parseShotCardResult,
  parseVisualStyleResult, evaluateShotCards,
} from "@toonflow/world-state";
import type { PipelineArtifact } from "@toonflow/screenplay";
import createRaceGuard from "@/lib/raceGuard";
import useScreenplayDocument from "@/lib/screenplayDocument";
import { translate } from "@toonflow/i18n/vue";
import { canRun, deriveGateStatus, downstreamSteps, stepDependsOn, stepOrder, type RunBlockReason } from "@/pages/workspace/panels/pipeline/gate";
import createArtifactStore from "@/pages/workspace/panels/pipeline/artifactStore";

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

export type StepStatus = "idle" | "generating" | "pendingConfirm" | "done" | "failed" | "interrupted";

export const serialGateEnabled = true;

export type RunOutcome =
  | { ok: true; key: PipelineStepKey; status: StepStatus }
  | { ok: false; reason: RunBlockReason; missing: PipelineStepKey[]; blockingStep?: PipelineStepKey };

export type OperationKind = "edit" | "optimize" | "redo" | "retry";

export interface StepRun {
  key: PipelineStepKey;
  status: StepStatus;
  runId?: string;
  error?: string;
  /** 失败对应的诊断错误码，供界面渲染四段信息 */
  errorCode?: string;
  progressText?: string;
  /** agent 最后一次完整文本输出，用于 JSON 提取 */
  rawText?: string;
  /** 生成类任务只建节点、待人工生成时记录；不计入完成 */
  manualNodes?: { nodeType: string; taskId: string; sceneId?: string }[];
  /** 分镜步骤镜头完整判定汇总；缺失可见但不阻断文本保存 */
  shotCardIssues?: { shotId: string; field: string; reasonCode: string }[];
}

// 步骤顺序与依赖图统一由 panels/pipeline/gate.ts 提供，避免两处定义漂移。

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
  const artifactStore = createArtifactStore(() => workspace.project?.directory);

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
  // P1: 质量门控默认关闭；开启后红灯连贯性问题会阻止进入包装，视频制作侧读取同一开关。
  const qualityGateBlockEnabled = ref(false);
  const blockingContinuityCount = computed(() => worldState.continuityIssues.filter(issue => issue.level === "blocking").length);
  const artifacts = ref<Partial<Record<PipelineStepKey, PipelineArtifact>>>({});
  const batch = ref<BatchState>({ running: false, total: 0, done: 0, current: 0, failed: [], seeds: [] });

  const anyGenerating = computed(() => Object.values(steps.value).some(s => s.status === "generating"));

const generatingStep = computed<PipelineStepKey | undefined>(() => {
  const entry = Object.values(steps.value).find(step => step.status === "generating");
  return entry?.key;
});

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

  function assertStepBudget(key: PipelineStepKey, autoExtendBudget = false) {
    const estimate = estimateTask(stepBudgets[key]);
    if (autoExtendBudget) {
      const minutesExceeded = harness.budget.maxMinutes > 0
        && harness.budget.spentMinutes + estimate.seconds / 60 > harness.budget.maxMinutes;
      if (minutesExceeded) {
        // ACT: 一句话成片等连续流程耗时超出预设时长限制时自动顺延时间上限，不强制中断；费用上限仍按原规则校验。
        harness.budget = { ...harness.budget, maxMinutes: 0 };
        ElMessage.info(translate("执行耗时超出预设时长限制，已自动顺延，不中断流程"));
      }
    }
    assertBudget(harness.budget, estimate, harness.budgetConfirmed);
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
    const supplement = chunks.join("\n\n");
    const mode = quickMode.value ? "fast" : "full";

    // 质量总开关开启且世界状态已加载时：子集作主上下文，旧摘要降为补充说明。
    if (masterQualityFlags.value.enabled) {
      const state = worldState.state;
      if (state) {
        const subset = buildTruthSubset(state, key, { text: "", quick: quickMode.value });
        const directory = workspace.project?.directory;
        // 生成前先落注入事实；失败不阻断，写入始终固定到发起时目录。
        if (directory) {
          void buildInjectionRecord(subset, { stepKey: key, by: "creator", mode })
            .then(record => artifactStore.appendTruthInjection(key, record, record.by, directory))
            .catch(() => undefined);
        }
        return { text: `${subset.text}\n\n[补充说明]\n${supplement}`, sources: subset.sourceSteps };
      }
    }

    // 关闭总开关：保持既有摘要，并写 mode=legacy 记录。
    if (!masterQualityFlags.value.enabled) {
      const directory = workspace.project?.directory;
      if (directory) {
        void artifactStore.appendTruthInjection(key, {
          stepKey: key,
          subsetKey: `legacy:${key}`,
          fields: sources,
          versions: { storyContract: 0, episodes: 0, visualStyle: 0, shotCards: 0, assetLocks: {} },
          sourceSteps: sources,
          subsetHash: "",
          hashAlgo: "fnv1a32",
          trimmedFields: [],
          mode: "legacy",
          at: Date.now(),
          by: "creator",
        }, "creator", directory).catch(() => undefined);
      }
    }

    return { text: supplement, sources };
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
    if (!directory) throw new Error("请先选择工作目录");
    await artifactStore.save(key, artifact, directory);
  }

  async function saveArtifactText(key: PipelineStepKey, text: string, base?: PipelineArtifact) {
    const directory = workspace.project?.directory;
    if (!directory) throw new Error("请先选择工作目录");
    const existing = artifacts.value[key] ?? base;
    const artifact: PipelineArtifact = {
      stepKey: key,
      status: existing?.status ?? "done",
      text,
      source: existing?.source ?? "localRule",
      quick: existing?.quick ?? false,
      at: base?.at ?? Date.now(),
    };
    // 人工编辑视为待确认：不写 confirmedAt，并把已有下游产物标为待复核。
    artifacts.value[key] = artifact;
    await markDownstreamStale(key, directory);
    await artifactStore.save(key, artifact, directory);
    if (workspace.project?.directory !== directory) return;
    steps.value[key] = { ...steps.value[key], status: "pendingConfirm", rawText: text };
  }

  async function markDownstreamStale(key: PipelineStepKey, directory = workspace.project?.directory) {
    if (!directory) return [];
    const targets = downstreamSteps(key).filter(candidate => !!artifacts.value[candidate]?.text?.trim());
    if (!targets.length) return targets;
    await artifactStore.markStale(targets, directory);
    if (workspace.project?.directory !== directory) return targets;
    for (const candidate of targets) {
      const artifact = artifacts.value[candidate];
      if (artifact) artifact.stale = true;
    }
    return targets;
  }

  async function confirmStep(key: PipelineStepKey): Promise<{ ok: true } | { ok: false; reason: "emptyArtifact" | "notPending" | "manualNodesPending" | "snapshotChanged" | "saveFailed" }> {
    const step = steps.value[key];
    const artifact = artifacts.value[key];
    if (step.status !== "pendingConfirm") return { ok: false, reason: "notPending" };
    if (step.manualNodes?.length) return { ok: false, reason: "manualNodesPending" };
    if (!artifact?.text?.trim()) return { ok: false, reason: "emptyArtifact" };
    const directory = workspace.project?.directory;
    if (!directory) return { ok: false, reason: "saveFailed" };
    try {
      const confirmedAt = Date.now();
      const confirmed = await artifactStore.confirm(key, confirmedAt, artifact);
      if (!confirmed) return { ok: false, reason: "saveFailed" };
      if (workspace.project?.directory !== directory) return { ok: false, reason: "snapshotChanged" };
      if (artifacts.value[key] !== artifact || steps.value[key] !== step) return { ok: false, reason: "saveFailed" };
      artifact.confirmedAt = confirmedAt;
      artifact.stale = false;
      step.status = "done";
      step.progressText = translate("已确认");
      return { ok: true };
    } catch {
      return { ok: false, reason: "saveFailed" };
    }
  }

  let loadSequence = 0;

  async function loadFromWorkspace() {
    const sequence = ++loadSequence;
    const directory = workspace.project?.directory;
    if (!directory) return;
    const record = await artifactStore.readAll();
    if (sequence !== loadSequence || workspace.project?.directory !== directory) return;
    for (const key of stepOrder) {
      const artifact = record[key];
      // screenplay.json 可能被手工修改，缺 text 的条目按无效产物跳过，避免整次恢复中断。
      if (!artifact || typeof artifact.text !== "string" || !artifact.text.trim()) continue;
      artifacts.value[key] = artifact;
      steps.value[key] = {
        ...steps.value[key],
        status: artifact.status === "failed"
          ? "failed"
          : artifact.status === "interrupted"
            ? "interrupted"
            : typeof artifact.confirmedAt === "number" ? "done" : "pendingConfirm",
        rawText: artifact.text,
        progressText: artifact.status === "interrupted" ? "生成已中断（已保留增量文本）" : steps.value[key].progressText,
      };
    }

    // 文本产物恢复后再恢复 Harness 运行态；失败不阻断文本恢复。
    try {
      await harness.buildFromWorldState();
      if (sequence !== loadSequence || workspace.project?.directory !== directory) return;
      // 把恢复出的待人工节点按任务类别映射回流水线步骤，刷新后仍可见。
      const categoryByTask = new Map(harness.runtime?.graph.tasks.map(task => [task.id, task.category]) ?? []);
      const stepByCategory: Record<string, PipelineStepKey> = {
        parseScript: "concept", screenplay: "script", previs: "storyboard",
        imageGen: "art", audioGen: "audio", videoGen: "audio",
        complianceScan: "packaging", exportVideo: "packaging", publish: "distribution", export: "distribution",
      };
      for (const result of harness.results) {
        if (!result.manualGenerationRequired || !result.pendingNodes?.length) continue;
        const category = categoryByTask.get(result.taskId);
        const stepKey = category ? stepByCategory[category] : undefined;
        if (!stepKey) continue;
        const current = steps.value[stepKey];
        steps.value[stepKey] = { ...current, manualNodes: [...(current.manualNodes ?? []), ...result.pendingNodes] };
      }
    } catch (error) {
      console.warn("Harness 任务恢复失败，文本产物已保留", error);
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

  // ACT: 中断作用于所有生成步骤；Harness 在任务边界检查 signal，不会强杀正在执行的单个任务。
  function stopGeneration(key?: PipelineStepKey) {
    const stopped: PipelineStepKey[] = [];
    const targets = key ? [key] : stepOrder;
    for (const candidate of targets) {
      if (steps.value[candidate].status !== "generating") continue;
      guard.cancel(scopeOf(candidate));
      stopped.push(candidate);
    }
    return { stopped };
  }

  function resetForProject() {
    loadSequence++;
    for (const candidate of stepOrder) guard.cancel(scopeOf(candidate));
    for (const candidate of stepOrder) {
      steps.value[candidate] = { key: candidate, status: "idle" };
    }
    artifacts.value = {};
    batch.value = { running: false, total: 0, done: 0, current: 0, failed: [], seeds: [] };
  }

  watch(() => workspace.project?.directory, () => {
    resetForProject();
    if (workspace.project?.directory) {
      void loadFromWorkspace().catch(error => {
        ElMessage.warning(`流水线产物读取失败：${error instanceof Error ? error.message : String(error)}`);
      });
    }
  }, { immediate: true });

  function setQuickMode(value: boolean) {
    quickMode.value = value;
  }

  // ============ Step 1: 创意立项 ============
  async function runConcept(promptSeed?: string, hints?: { genreHint?: string; preferenceHint?: string; feedbackHint?: string; autoExtendBudget?: boolean }) {
    const snapshot = projectSnapshot();
    if (!snapshot.directory) { ElMessage.error("请先选择工作目录"); return; }
    if (!worldState.hasState) {
      await worldState.load();
    }
    if (snapshotChanged(snapshot)) return;
    const ws = worldState.state;
    if (!ws) { ElMessage.error("World State 未加载"); return; }

    const token = guard.begin(scopeOf("concept"));
    const step = steps.value.concept;
    step.status = "generating";
    step.error = undefined;
    step.progressText = "正在构思创意立项...";
    step.rawText = "";
    let streamed = "";

    try {
      assertStepBudget("concept", hints?.autoExtendBudget);
      const result = await callAgentForStructuredOutput(
        `${buildConceptPrompt(ws.projectName, promptSeed, hints)}${quickPromptTail()}`,
        {
          signal: token.signal,
          onDelta: delta => {
            if (!token.isCurrent() || snapshotChanged(snapshot)) return;
            streamed += delta;
            step.rawText = streamed;
          },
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
      if (parsed.genre) sb.genre = parsed.genre;
      if (parsed.conflict) sb.conflict = { ...sb.conflict, ...parsed.conflict };
      if (parsed.targetPlatform) sb.targetPlatform = parsed.targetPlatform;
      if (parsed.seriesType) sb.seriesType = parsed.seriesType;
      if (typeof parsed.episodeTarget === "number") sb.episodeTarget = parsed.episodeTarget;
      if (typeof parsed.episodeDurationSeconds === "number") sb.episodeDurationSeconds = parsed.episodeDurationSeconds;
      if (parsed.foreshadowing?.length) {
        for (const f of parsed.foreshadowing) {
          worldState.addForeshadowing(f.description, f.plantedEpisode, f.plannedPayoffEpisode);
        }
      }
      const conceptVersion = bumpTruthVersion({ version: sb.version, sourceStep: "concept" });
      sb.version = conceptVersion.version;
      sb.sourceStep = conceptVersion.sourceStep;
      sb.updatedAt = conceptVersion.updatedAt;

      worldState.runConsistency();
      worldState.scheduleSave();
      chargeStepBudget("concept");
      step.status = serialGateEnabled ? "pendingConfirm" : "done";
      step.progressText = `✅ 创意立项完成：${sb.worldRules.length} 条世界规则，${Object.keys(sb.characterArcs).length} 个角色弧光`;
      await persistArtifact("concept", artifactOf("concept", result.text));
      ElMessage.success("创意立项已写入 World State");
    } catch (err) {
      await handleStepFailure("concept", step, err, streamed, snapshot);
    }
  }

  // ============ Step 2: 剧本大纲 ============
  async function runScript(promptSeed?: string, feedbackHint?: string, autoExtendBudget = false) {
    const snapshot = projectSnapshot();
    if (!snapshot.directory) { ElMessage.error("请先选择工作目录"); return; }
    if (!worldState.hasState) { await worldState.load(); }
    if (snapshotChanged(snapshot)) return;
    const ws = worldState.state;
    if (!ws) { ElMessage.error("World State 未加载"); return; }

    const token = guard.begin(scopeOf("script"));
    const step = steps.value.script;
    step.status = "generating";
    step.error = undefined;
    step.progressText = "正在展开剧本大纲...";
    step.rawText = "";
    let streamed = "";

    try {
      assertStepBudget("script", autoExtendBudget);
      const context = buildStepContext("script");
      const contextBlock = context.text ? `\n\n【前置步骤产物】\n${context.text}` : "";
      const result = await callAgentForStructuredOutput(
        `${buildScriptPrompt(ws, promptSeed, feedbackHint)}${contextBlock}${quickPromptTail()}`,
        {
          signal: token.signal,
          onDelta: delta => {
            if (!token.isCurrent() || snapshotChanged(snapshot)) return;
            streamed += delta;
            step.rawText = streamed;
          },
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
          if (char.profile) {
            const visualCharacter = ws.visual.characters[id];
            if (visualCharacter) visualCharacter.profile = char.profile;
          }
        }
      }
      // 剧集结构：钩子/反转/情绪曲线落 narrative.episodes；缺字段由 schema 补默认，不凭空生成。
      if (parsed.episodes?.length) {
        ws.narrative.episodes = parsed.episodes;
      }
      const scriptVersion = bumpTruthVersion({ version: ws.narrative.storyBible.version, sourceStep: "script" });
      ws.narrative.storyBible.version = scriptVersion.version;
      ws.narrative.storyBible.sourceStep = scriptVersion.sourceStep;
      ws.narrative.storyBible.updatedAt = scriptVersion.updatedAt;

      worldState.runConsistency();
      worldState.scheduleSave();
      chargeStepBudget("script");
      step.status = serialGateEnabled ? "pendingConfirm" : "done";
      step.progressText = `✅ 剧本大纲完成：${Object.keys(ws.space.scenes).length} 个场景，${ws.narrative.foreshadowing.length} 条伏笔`;
      await persistArtifact("script", artifactOf("script", result.text));
      ElMessage.success("剧本大纲已写入 World State");
    } catch (err) {
      await handleStepFailure("script", step, err, streamed, snapshot);
    }
  }

  // ============ Step 3: 分镜脚本（AI 驱动镜头时间轴 → TrumanMap timeline）============
  async function runStoryboard(promptSeed?: string, autoExtendBudget = false) {
    const snapshot = projectSnapshot();
    if (!snapshot.directory) { ElMessage.error("请先选择工作目录"); return; }
    if (!worldState.hasState) { await worldState.load(); }
    if (snapshotChanged(snapshot)) return;
    const ws = worldState.state;
    if (!ws) { ElMessage.error("World State 未加载"); return; }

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
      assertStepBudget("storyboard", autoExtendBudget);
      const context = buildStepContext("storyboard");
      const contextBlock = context.text ? `\n\n【前置步骤产物】\n${context.text}` : "";
      const result = await callAgentForStructuredOutput(
        `${buildStoryboardPrompt(ws, promptSeed)}${contextBlock}${quickPromptTail()}`,
        {
          signal: token.signal,
          onDelta: delta => {
            if (!token.isCurrent() || snapshotChanged(snapshot)) return;
            streamed += delta;
            step.rawText = streamed;
          },
        },
      );
      if (!token.isCurrent() || snapshotChanged(snapshot)) return;
      const parsed = parseStoryboardResult(result.text, sceneIds);
      if (!parsed.shots.length) throw new Error("分镜结果为空：未解析到有效镜头");

      // 只对缺字段镜头做一次定向补全；失败不回滚已解析分镜，缺字段仍会进入审查清单。
      const incompleteShots = parsed.shots.filter(shot => shot.missingFields.length > 0);
      if (incompleteShots.length > 0 && !token.signal.aborted) {
        step.progressText = `自检发现 ${incompleteShots.length} 个镜头缺字段，正在定向补全...`;
        try {
          const repairResult = await callAgentForStructuredOutput(
            `${buildStoryboardRepairPrompt(incompleteShots)}${quickPromptTail()}`,
            { signal: token.signal },
          );
          if (!token.isCurrent() || snapshotChanged(snapshot)) return;
          applyStoryboardRepair(parsed.shots, parseStoryboardRepairResult(repairResult.text));
        } catch (repairError) {
          if (isAbortError(repairError)) throw repairError;
        }
      }

      // 按场景分组，前缀累计镜头时长得到每镜起始秒数，写入 timeline
      let totalShots = 0;
      const sceneIdsInShots = [...new Set(parsed.shots.map(s => s.sceneId))];
      // ACT: 先构建并校验全部镜头卡，再清理与写入 World State。
      // 否则 AI 返回的字段类型不合法时会在写入中途抛错，留下时间轴已替换、镜头卡只写了一半的脏数据。
      const scenePlans = sceneIdsInShots.map(sceneId => {
        const ordered = parsed.shots.filter(s => s.sceneId === sceneId);
        const cards = ordered.map((shot, index) => {
          const shotId = `${sceneId}#${index}`;
          return shotCardSchema.parse({
            ...(shot.structure ?? {}),
            shotId,
            sceneId,
            shotIndex: index,
            sourceStep: "storyboard",
            version: ((ws.space.shotCards[shotId]?.version) ?? 0) + 1,
            durationSeconds: shot.durationSeconds,
            ...(shot.description ? { narration: shot.description } : {}),
          });
        });
        const starts: number[] = [];
        let cursor = 0;
        for (const shot of ordered) {
          starts.push(cursor);
          cursor += Math.max(0.2, shot.durationSeconds);
        }
        return { sceneId, cards, starts };
      });
      // ACT: 重跑分镜视为整体替换。本次未覆盖的场景清空 timeline 与镜头卡；
      // 已生成的旧镜头视频统一标 stale（文件保留），避免继续冒充新分镜产物。
      const coveredSceneIds = new Set(sceneIdsInShots);
      let clearedScenes = 0;
      let clearedShots = 0;
      for (const sceneId of sceneIds) {
        if (coveredSceneIds.has(sceneId)) continue;
        const prefix = `${sceneId}#`;
        const cardKeys = Object.keys(ws.space.shotCards).filter(key => key.startsWith(prefix));
        const hasTimeline = ws.space.timeline.some(point => point.sceneId === sceneId);
        if (!cardKeys.length && !hasTimeline) continue;
        clearedScenes += 1;
        clearedShots += cardKeys.length;
        for (const key of cardKeys) delete ws.space.shotCards[key];
        worldState.syncSceneTimeline(sceneId, []);
      }
      let staleVideos = 0;
      const staleAt = Date.now();
      for (const record of Object.values(ws.visual.shotVideos)) {
        if (record.status !== "generated") continue;
        record.status = "stale";
        record.updatedAt = staleAt;
        staleVideos += 1;
      }
      for (const plan of scenePlans) {
        const prefix = `${plan.sceneId}#`;
        // 清理该场景超出新镜头数的旧卡片，避免遗留镜头进入连贯性/品质检查。
        for (const key of Object.keys(ws.space.shotCards)) {
          if (!key.startsWith(prefix)) continue;
          const cardIndex = Number(key.slice(prefix.length));
          if (!Number.isInteger(cardIndex) || cardIndex >= plan.cards.length) delete ws.space.shotCards[key];
        }
        worldState.syncSceneTimeline(plan.sceneId, plan.starts);
        plan.cards.forEach((card, index) => {
          ws.space.shotCards[`${plan.sceneId}#${index}`] = card;
        });
        totalShots += plan.cards.length;
      }

      // 镜头完整判定汇总：缺失可见，不阻断文本保存；关闭总开关时不写。
      if (masterQualityFlags.value.enabled) {
        const evaluation = evaluateShotCards(Object.values(ws.space.shotCards), ws.visual.style);
        step.shotCardIssues = evaluation.issues.length ? evaluation.issues : undefined;
      } else {
        step.shotCardIssues = undefined;
      }

      worldState.runConsistency();
      // 分镜结果必须立即落盘：导出接口直接读取 worldState.json，不能等去抖保存。
      await worldState.saveNow();
      // 落盘期间可能切换项目，后续产物写入与提示必须丢弃，避免写进新项目。
      if (snapshotChanged(snapshot)) return;
      chargeStepBudget("storyboard");
      step.status = serialGateEnabled ? "pendingConfirm" : "done";
      const clearedNote = clearedScenes > 0 ? `；清理 ${clearedScenes} 个未覆盖场景的 ${clearedShots} 个旧镜头` : "";
      const staleNote = staleVideos > 0 ? `；${staleVideos} 个旧镜头视频已标记过期（文件保留）` : "";
      step.progressText = `✅ 分镜完成：${totalShots} 个镜头写入 timeline，可驱动 TrumanMap 预演${clearedNote}`;
      await persistArtifact("storyboard", artifactOf("storyboard", result.text));
      if (snapshotChanged(snapshot)) return;
      ElMessage.success(`分镜时间轴已写入 World State timeline${clearedNote}${staleNote}`);
    } catch (err) {
      await handleStepFailure("storyboard", step, err, streamed, snapshot);
    }
  }

  // ============ Step 3-7: Harness 委托 ============
  // ACT: 第 4～7 步共用同一张 Harness 图，执行结果只是任务成败清单；
  // 这里为各步追加一次专家摘要，避免四步产物内容完全相同。
  const stepExpertPrompts: Partial<Record<PipelineStepKey, string>> = {
    art: [
      "你是漫剧美术总监。基于已有立项、剧本与分镜，输出「美术角色方案」，必须包含：",
      "1. 主要角色的外观设定（年龄、体型、发型、服装、标志特征、配色）",
      "2. 主要场景与整体色调",
      "3. 统一视觉风格与跨镜一致性约束",
      "4. 待生成资产清单（角色图、三视图、表情图、场景图）",
      "只输出可执行要点，不要客套和解释。",
    ].join("\n"),
    audio: [
      "你是短剧声音总监。输出「音频合成方案」，必须包含：",
      "1. 角色音色映射（每个角色的音色定位与语速）",
      "2. 对白配音计划（按场次或角色分组）",
      "3. 背景音乐与音效方向",
      "4. 三层混音与响度建议（默认 -14 LUFS）",
      "只输出可执行要点，不要客套和解释。",
    ].join("\n"),
    packaging: [
      "你是成片包装与合规负责人。输出「成片包装方案」，必须包含：",
      "1. AIGC 标识检查项（片头前 5 秒、≥3 秒、居中、不被遮挡、切片保留）",
      "2. 备案与授权材料清单",
      "3. 发布闸门检查项（全部通过才能上线）",
      "4. 封面、标题与简介要点",
      "只输出可执行要点，不要客套和解释。",
    ].join("\n"),
    distribution: [
      "你是短剧发行运营专家。输出「发行运营方案」，必须严格包含以下六段标题，每段 1-3 条可执行建议：",
      "【首发平台】",
      "【适配】",
      "【排播节奏】",
      "【投流建议】",
      "【互动运营】",
      "【舆情预案】",
      "只输出这六段内容，不要客套和解释。",
    ].join("\n"),
  };

  /** 剧本/分镜重跑后场景表可能变化，旧图只覆盖旧场景，必须重新构图再执行。 */
  function harnessGraphCoversScenes() {
    const graph = harness.runtime?.graph;
    const scenes = worldState.state?.space.scenes;
    if (!graph || !scenes) return false;
    const graphScenes = new Set(graph.tasks.map(task => task.scope?.sceneId).filter((id): id is string => !!id));
    const sceneIds = Object.keys(scenes);
    return sceneIds.length > 0
      && sceneIds.every(id => graphScenes.has(id))
      && [...graphScenes].every(id => !!scenes[id]);
  }

  async function runHarnessStep(stepKey: PipelineStepKey, options: {
    canvasCall?: (request: { name: string; args: Record<string, unknown> }, signal?: AbortSignal) => Promise<unknown>;
    autoExtendBudget?: boolean;
  } = {}) {
    const snapshot = projectSnapshot();
    if (!snapshot.directory) { ElMessage.error("请先选择工作目录"); return; }
    const token = guard.begin(scopeOf(stepKey));
    const step = steps.value[stepKey];
    step.status = "generating";
    step.error = undefined;
    step.progressText = "正在执行 Harness...";
    let streamed = "";

    try {
      assertStepBudget(stepKey, options.autoExtendBudget);
      if (!harness.runtime?.graph || !harnessGraphCoversScenes()) {
        await harness.buildFromWorldState();
      }
      if (!token.isCurrent()) return;
      await harness.run(options.canvasCall, token.signal);
      if (!token.isCurrent()) {
        // Harness 内部会吞掉中止错误并返回，这里必须显式结束步骤，避免一直停在 generating。
        if (!snapshotChanged(snapshot)) {
          step.status = "interrupted";
          step.progressText = "生成已中断（Harness 已停止）";
          step.error = undefined;
        }
        return;
      }
      if (snapshotChanged(snapshot)) return;
      chargeStepBudget(stepKey);
      const brief = `Harness ${harness.stats.done}/${harness.taskList.length} 完成。${harness.results.slice(0, 20).map(result => `${result.taskId}:${result.success ? "成功" : "失败"}`).join("；")}`;
      let text = brief;
      const expertPrompt = stepExpertPrompts[stepKey];
      if (expertPrompt) {
        try {
          const context = buildStepContext(stepKey, quickMode.value ? 200 : 800);
          // 顺序：角色说明 → 共享真源 → 本步任务 → Harness 结果；专家提示词只作角色说明。
          const prompt = [
            expertPrompt,
            quickPromptTail(),
            context.text ? `共享真源：\n${context.text}` : "",
            `本步任务：基于共享真源完成 ${stepKey} 阶段产物，不得只复述上一步摘要。`,
            `制作执行结果：${brief}`,
          ].filter(Boolean).join("\n\n");
          const result = await callAgentForStructuredOutput(prompt, { signal: token.signal });
          if (!token.isCurrent() || snapshotChanged(snapshot)) return;
          text = result.text;
        } catch (error) {
          // 摘要生成失败时保留 Harness 结果 brief，不阻断本步完成。
          if (isAbortError(error)) throw error;
        }
      }
      const manualNodes = harness.results
        .filter(result => result.manualGenerationRequired)
        .flatMap(result => result.pendingNodes ?? []);
      step.manualNodes = manualNodes.length ? manualNodes : undefined;
      const hasManual = manualNodes.length > 0;
      const totalTasks = harness.taskList.length;
      const failedTasks = harness.stats.failed;
      const allFailed = totalTasks > 0 && harness.stats.done === 0 && failedTasks > 0;
      // 有待人工生成的节点时不计完成，避免把 stub 当成真实产出。
      step.status = allFailed ? "failed" : hasManual || serialGateEnabled ? "pendingConfirm" : "done";
      step.error = allFailed ? `Harness 执行失败：${failedTasks}/${totalTasks} 个任务失败` : undefined;
      step.errorCode = undefined;
      step.progressText = allFailed
        ? `❌ Harness 执行失败：0/${totalTasks}，${failedTasks} 个任务失败`
        : hasManual
          ? `⏳ ${manualNodes.length} 个生成节点待人工执行（不计完成）`
          : failedTasks > 0
            ? `⚠️ Harness 完成 ${harness.stats.done}/${totalTasks}，${failedTasks} 个任务失败`
            : `✅ Harness 执行完成：${harness.stats.done}/${totalTasks}`;
      let visualDirty = false;
      // 美术步骤解析视觉风格定稿；关闭总开关时不写，缺数值项保持 pendingUserCalibration。
      if (stepKey === "art" && masterQualityFlags.value.enabled) {
        const state = worldState.state;
        if (state) {
          const styleResult = parseVisualStyleResult(text);
          if (!styleResult.missingFields.includes("__parse__")) {
            state.visual.style = styleResult.style;
            visualDirty = true;
          }
        }
      }
      // 四步产物写回：只追加计划，不阻断既有 7 步完成。
      if (masterQualityFlags.value.enabled) {
        const state = worldState.state;
        const entry = { text, sourceStep: stepKey, at: Date.now() };
        if (state && stepKey === "audio") { state.visual.audioPlan.push(entry); visualDirty = true; }
        else if (state && stepKey === "packaging") { state.visual.packagingPlan.push(entry); visualDirty = true; }
        else if (state && stepKey === "distribution") { state.visual.releasePlan.push(entry); visualDirty = true; }
      }
      if (visualDirty) worldState.scheduleSave();
      await persistArtifact(stepKey, artifactOf(stepKey, text));
    } catch (err) {
      await handleStepFailure(stepKey, step, err, streamed, snapshot);
    }
  }

  async function runStep(key: PipelineStepKey, seed?: string, options: {
    canvasCall?: (request: { name: string; args: Record<string, unknown> }, signal?: AbortSignal) => Promise<unknown>;
    genreHint?: string;
    preferenceHint?: string;
    feedbackHint?: string;
    autoExtendBudget?: boolean;
  } = {}) {
    if (key === "concept") await runConcept(seed, options);
    else if (key === "script") await runScript(seed, options.feedbackHint, options.autoExtendBudget);
    else if (key === "storyboard") await runStoryboard(seed, options.autoExtendBudget);
    else await runHarnessStep(key, options);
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
        step.status = "interrupted";
        step.progressText = "生成已中断（已保留增量文本）";
        try {
          await persistArtifact(key, artifactOf(key, streamed, "interrupted"));
        } catch (saveError) {
          if (snapshotChanged(snapshot)) return;
          step.status = "failed";
          step.error = `增量文本保存失败：${saveError instanceof Error ? saveError.message : String(saveError)}`;
          ElMessage.error(step.error);
        }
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
      step.errorCode = "BUDGET_EXCEEDED";
      ElMessageBox.confirm(`${error.message}\n${translate(diagnosis.cause)}。${translate(diagnosis.suggestion)}`, translate("预算超限"), {
        confirmButtonText: translate("确认继续"),
        cancelButtonText: translate("取消"),
      }).then(async () => {
        if (snapshotChanged(snapshot)) {
          ElMessage.warning(translate("项目已切换，请重新执行"));
          return;
        }
        harness.confirmBudget();
        await runStep(key);
      }).catch(() => { ElMessage.warning(translate("已取消，未调用模型")); });
      return;
    }
    const rawCode = (error as { code?: unknown })?.code;
    const errorCode = typeof rawCode === "string" && rawCode ? rawCode : "PIPELINE_STEP_FAILED";
    const diagnosis = diagnose(errorCode);
    step.status = "failed";
    step.error = error instanceof Error ? error.message : String(error);
    step.errorCode = errorCode;
    ElMessage.error(`${translate("生成步骤失败")}：${step.error}。${translate(diagnosis.suggestion)}`);
  }

  const stepLabels: Record<PipelineStepKey, string> = {
    concept: "创意立项",
    script: "剧本大纲",
    storyboard: "分镜脚本",
    art: "美术角色",
    audio: "音频合成",
    packaging: "成片包装",
    distribution: "发行运营",
  };

  function blockReasonText(reason: RunBlockReason) {
    const text: Record<RunBlockReason, string> = {
      noDirectory: "请先选择工作目录",
      alreadyGenerating: "请等待当前步骤完成或停止",
      batchRunning: "批量运行中，完成后可继续",
      awaitingConfirm: "请先确认、重做或放弃当前产物",
      missingPrerequisite: "请先完成前置步骤",
      noModel: "请先配置可用文本模型",
      budgetExceeded: "预算已超限",
      budgetUnconfirmed: "请先确认预算",
      qualityGate: "存在红灯连贯性问题，已按质量门控阻止",
      snapshotChanged: "项目已切换，请重试",
    };
    return translate(text[reason]);
  }

  /** 单步门控：一次动作最多执行当前步骤，缺前置只提示不代跑。 */
  async function runFromStep(key: PipelineStepKey, options: {
    seed?: string;
    regenerate?: boolean;
    allowPendingConfirm?: boolean;
    canvasCall?: (request: { name: string; args: Record<string, unknown> }, signal?: AbortSignal) => Promise<unknown>;
    genreHint?: string;
    preferenceHint?: string;
    feedbackHint?: string;
    autoExtendBudget?: boolean;
  } = {}): Promise<RunOutcome> {
    const snapshot = projectSnapshot();
    // 质量门控只在显式开启时生效，默认不阻断。
    if (qualityGateBlockEnabled.value && key === "packaging" && blockingContinuityCount.value > 0) {
      ElMessage.warning(`${translate("质量门控已开启")}：${translate("存在 {0} 条红灯连贯性问题，请先修复或关闭门控", { 0: blockingContinuityCount.value })}`);
      return { ok: false, reason: "qualityGate", missing: [] };
    }
    if (!serialGateEnabled) {
      for (const dependency of stepDependsOn[key]) {
        if (hasArtifact(dependency)) continue;
        await runStep(dependency, undefined, options);
        if (steps.value[dependency].status !== "done") return { ok: false, reason: "missingPrerequisite", missing: [dependency] };
      }
      if (options.regenerate ?? steps.value[key].status === "done") await resetDependents(key);
      if (snapshotChanged(snapshot)) return { ok: false, reason: "snapshotChanged", missing: [] };
      await runStep(key, options.seed, options);
      if (snapshotChanged(snapshot)) return { ok: false, reason: "snapshotChanged", missing: [] };
      return { ok: true, key, status: steps.value[key].status };
    }
    const gateSteps = Object.fromEntries(stepOrder.map(stepKey => {
      const step = steps.value[stepKey];
      return [stepKey, { key: stepKey, status: step.status, artifact: artifacts.value[stepKey] }];
    }));
    const view = canRun({
      steps: gateSteps,
      key,
      generatingStep: generatingStep.value,
      batchRunning: batch.value.running,
      hasDirectory: !!workspace.project?.directory,
      hasModel: !["concept", "script", "storyboard"].includes(key) || modelChoices.value.length > 0,
      allowPendingConfirm: options.allowPendingConfirm === true,
    });
    if (!view.canRun) {
      const reason = view.reason ?? "snapshotChanged";
      if (reason === "missingPrerequisite") {
        ElMessage.warning(`${translate("请先完成")}：${view.missing.map(item => stepLabels[item]).join("、")}`);
      } else {
        ElMessage.warning(blockReasonText(reason));
      }
      return { ok: false, reason, missing: view.missing, blockingStep: generatingStep.value };
    }
    // 重做/重生成当前产物时，只把下游标为待复核，不删除下游产物。
    const currentStatus = steps.value[key].status;
    if (options.regenerate !== false && (currentStatus === "done" || (currentStatus === "pendingConfirm" && options.regenerate === true))) {
      await markDownstreamStale(key, snapshot.directory);
    }
    if (snapshotChanged(snapshot)) return { ok: false, reason: "snapshotChanged", missing: [] };
    await runStep(key, options.seed, options);
    if (snapshotChanged(snapshot)) return { ok: false, reason: "snapshotChanged", missing: [] };
    return { ok: true, key, status: steps.value[key].status };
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
    const directory = workspace.project?.directory;
    if (batch.value.running || !seeds.length || !directory) return;
    batch.value = { running: true, total: seeds.length, done: 0, current: 0, failed: [], seeds: [...seeds] };
    try {
      for (let index = 0; index < seeds.length; index++) {
        if (workspace.project?.directory !== directory) return;
        batch.value.current = index;
        steps.value.concept = { key: "concept", status: "idle" };
        delete artifacts.value.concept;
        await runStep("concept", seeds[index]);
        if (workspace.project?.directory !== directory) return;
        const status = steps.value.concept.status;
        if (status !== "done" && status !== "pendingConfirm") batch.value.failed.push(index);
        batch.value.done += 1;
      }
    } finally {
      if (workspace.project?.directory === directory) batch.value.running = false;
    }
  }

  async function retryBatchItem(index: number) {
    const directory = workspace.project?.directory;
    const seed = batch.value.seeds[index];
    if (seed === undefined || !directory) return;
    batch.value.failed = batch.value.failed.filter(item => item !== index);
    steps.value.concept = { key: "concept", status: "idle" };
    delete artifacts.value.concept;
    await runStep("concept", seed);
    if (workspace.project?.directory !== directory) return;
    const status = steps.value.concept.status;
    if (status !== "done" && status !== "pendingConfirm") batch.value.failed.push(index);
  }

  return {
    steps, anyGenerating, generatingStep, quickMode, artifacts, batch,
    qualityGateBlockEnabled, blockingContinuityCount,
    setStatus, setQuickMode, stopGeneration, serialGateEnabled,
    runConcept, runScript, runStoryboard, runHarnessStep, runStep, runFromStep, runAllPrior,
    loadFromWorkspace, buildStepContext, resetDependents, confirmStep, resetForProject,
    saveArtifactText, markDownstreamStale,
    runBatchCreative, retryBatchItem,
    directModeSuggestion, recordOperation, dismissDirectModeSuggestion,
  };
});

// ============ Agent 流式调用工具 ============

interface AgentCallOptions {
  signal?: AbortSignal;
  onDelta?: (delta: string) => void;
}

let preferredModelFallbackNotified = false;

async function callAgentForStructuredOutput(prompt: string, options: AgentCallOptions = {}): Promise<{ text: string }> {
  const directory = (() => {
    const ps = useWorkspaceStore();
    return ps.project?.directory;
  })();
  if (!directory) throw new Error("请先选择工作目录");

  // ACT: 优先沿用用户在对话面板最近一次实际使用的文本模型；该模型不可用时回退首个可用模型并提示一次。
  await ensureModelChoices();
  const models = modelChoices.value;
  if (!models.length) throw new Error("没有可用的 AI 模型，请先在设置中配置或在对话面板选择一个模型");
  const remembered = readLastTextModel();
  const rememberedChoice = remembered ? findNodeModel(models, remembered) : undefined;
  const chosen = rememberedChoice ?? models[0]!;
  if (remembered && !rememberedChoice && !preferredModelFallbackNotified) {
    preferredModelFallbackNotified = true;
    ElMessage.warning(`上次使用的文本模型不可用，已自动改用「${chosen.label}」`);
  }
  const providerId = chosen.providerId;
  const modelId = chosen.modelId;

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

function buildConceptPrompt(projectName: string, seed?: string, hints?: { genreHint?: string; preferenceHint?: string; feedbackHint?: string }): string {
  return [
    `你是一位资深的漫剧策划，请为项目《${projectName}》完成创意立项。`,
    seed ? `用户特别提到：${seed}` : "",
    hints?.genreHint ? `用户已确定题材：${hints.genreHint}，请围绕该题材设计；若与用户创意冲突，以创意为准。` : "",
    hints?.preferenceHint ? `用户历史偏好（来自已立项/已放弃记录，仅作倾向参考）：${hints.preferenceHint}；若与创意冲突，以用户创意为准。` : "",
    hints?.feedbackHint ? `真实投放反馈（来自已发布分集的完播/留存/互动结果，仅用于节奏、钩子与冲突设计，不改变用户题材）：${hints.feedbackHint}。` : "",
    `请用中文思考，然后输出一个合法的 JSON 对象，包含以下字段（不要输出其他内容，不要用 markdown 代码块包裹）：`,
    `{
  "genre": "题材（如洪荒修仙）",
  "conflict": { "want": "主角要什么", "resistance": "阻力", "intensity": "冲突强度" },
  "targetPlatform": "红果短剧",
  "seriesType": "精品长剧",
  "episodeTarget": 60,
  "episodeDurationSeconds": 120,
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

function buildScriptPrompt(ws: ReturnType<typeof useWorldStateStore>["state"] & object, seed?: string, feedbackHint?: string): string {
  const sb = (ws as { narrative?: { storyBible?: { worldRules?: string[]; characterArcs?: Record<string, unknown> } } })?.narrative?.storyBible;
  const rules = sb?.worldRules?.join("；") ?? "（尚未设定）";
  const arcs = Object.keys(sb?.characterArcs ?? {}).join(", ") || "（尚未设定）";

  return [
    `你是一位资深的漫剧编剧，请基于已有的创意立项展开剧本大纲。`,
    `\n已有世界规则：${rules}`,
    `已有角色弧光：${arcs}`,
    seed ? `\n用户特别提到：${seed}` : "",
    feedbackHint ? `\n真实投放反馈（仅用于优化开场钩子、留存断点与情绪节奏，不要照抄原集剧情）：${feedbackHint}` : "",
    `\n请输出一个合法的 JSON 对象（不要 markdown 包裹），包含：`,
    `{
  "scenes": [
    { "id": "scene-001", "name": "场景名称", "description": "一句话描述" }
  ],
  "characters": [
    {
      "id": "char-protagonist",
      "name": "角色名",
      "profile": {
        "age": "年龄",
        "identity": "身份",
        "visualAnchors": ["视觉锚点（如后颈妖纹）"],
        "arcStage": "当前弧光阶段"
      }
    }
  ],
  "episodes": [
    {
      "episodeIndex": 1,
      "openingHook": { "secondFrom": 0, "conflict": "开场冲突", "visualFocus": "开场画面焦点" },
      "microHooks": [{ "atSecond": 10, "type": "悬念/信息差", "note": "具体钩子" }],
      "reversals": [{ "atSecond": 30, "type": "反转/爽点", "note": "具体反转" }],
      "emotionalCurve": [{ "fromSecond": 0, "toSecond": 30, "target": "紧张→释放", "reason": "原因" }],
      "sceneIds": ["scene-001"],
      "namedScenes": ["名场面名"]
    }
  ],
  "foreshadowing": [
    { "description": "新伏笔描述", "plantedEpisode": 1, "plannedPayoffEpisode": 3 }
  ]
}`,
    `场景建议 3-6 个，角色 2-5 个，伏笔 1-4 条。`,
    `钩子/反转/情绪必须带 atSecond 秒点与 type/note，不接受仅形容词描述。`,
    `语法自检：所有字符串必须使用英文双引号并在同一行闭合；字符串内部换行写成 \\n，英文双引号写成 \\"；每个数组元素和对象字段之间保留逗号，数组与对象必须完整闭合。尤其确保 namedScenes 等字符串数组中的每一项都有结束引号和右方括号。只输出一个完整 JSON 对象，不要为缩短内容而省略闭合符号。`,
  ].join("\n");
}

// ============ JSON 提取与解析 ============

interface ConceptResult {
  worldRules?: string[];
  visualMotifs?: string[];
  forbiddenChanges?: string[];
  characterArcs?: Record<string, { target: string; currentProgress: number }>;
  foreshadowing?: { description: string; plantedEpisode: number; plannedPayoffEpisode?: number }[];
  genre?: string;
  conflict?: { want: string; resistance: string; intensity: string };
  targetPlatform?: string;
  seriesType?: string;
  episodeTarget?: number;
  episodeDurationSeconds?: number;
}

interface ScriptResult {
  scenes?: { id?: string; name: string; description?: string }[];
  characters?: {
    id?: string;
    name: string;
    profile?: ReturnType<typeof CharacterProfileSchema.parse>;
  }[];
  foreshadowing?: { description: string; plantedEpisode: number; plannedPayoffEpisode?: number }[];
  episodes?: ReturnType<typeof EpisodePlanSchema.parse>[];
}

function parseJsonFromText(text: string): Record<string, unknown> {
  const parsed = extractJson<unknown>(text);
  if (parsed.ok && parsed.value && typeof parsed.value === "object" && !Array.isArray(parsed.value)) {
    return parsed.value as Record<string, unknown>;
  }
  throw new Error("无法从 AI 输出中提取有效的 JSON 对象");
}

function parseConceptResult(text: string): ConceptResult {
  const raw = parseJsonFromText(text);
  const result: ConceptResult = {};
  if (typeof raw.genre === "string") result.genre = raw.genre;
  if (raw.conflict && typeof raw.conflict === "object") {
    const conflict = raw.conflict as Record<string, unknown>;
    result.conflict = {
      want: String(conflict.want ?? ""),
      resistance: String(conflict.resistance ?? ""),
      intensity: String(conflict.intensity ?? ""),
    };
  }
  if (typeof raw.targetPlatform === "string") result.targetPlatform = raw.targetPlatform;
  if (typeof raw.seriesType === "string") result.seriesType = raw.seriesType;
  if (typeof raw.episodeTarget === "number") result.episodeTarget = raw.episodeTarget;
  if (typeof raw.episodeDurationSeconds === "number") result.episodeDurationSeconds = raw.episodeDurationSeconds;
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
        ...(v.profile && typeof v.profile === "object" ? { profile: CharacterProfileSchema.parse(v.profile) } : {}),
      }));
  }
  if (Array.isArray(raw.episodes)) {
    result.episodes = raw.episodes
      .filter((v): v is Record<string, unknown> => !!v && typeof v === "object")
      .map(v => {
        const hasStructure = !!v.openingHook
          && Array.isArray(v.microHooks)
          && Array.isArray(v.reversals)
          && Array.isArray(v.emotionalCurve);
        // 缺结构只标 derived 并留空数组，不凭空生成钩子/反转。
        return EpisodePlanSchema.parse({ ...v, sourceStatus: hasStructure ? "model" : "derived" });
      });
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
  /** 结构字段原文：景别/运镜/构图/轴线/光向/色彩/转场/首尾帧/道具 */
  structure?: Record<string, unknown>;
  /** 结构化解析缺失字段；纯描述样本应非空 */
  missingFields: string[];
  /** 场景内序号，仅用于定向补全匹配，不写入镜头卡 */
  sceneShotIndex: number;
}

interface StoryboardResult {
  shots: StoryboardShot[];
}

interface StoryboardRepair {
  sceneId: string;
  sceneShotIndex: number;
  fields: Record<string, unknown>;
}

function clampShotDuration(value: number) {
  return Math.min(30, Math.max(0.2, Number.isFinite(value) ? value : 3));
}

function buildStoryboardPrompt(ws: {
  space: { scenes: Record<string, { name: string }>; characters: Record<string, { name: string }> };
  narrative: { storyBible: { worldRules: string[]; episodeDurationSeconds?: number } };
}, seed?: string): string {
  const sceneList = Object.entries(ws.space.scenes)
    .map(([id, scene]) => `${id}（${scene.name}）`)
    .join("、");
  const charList = Object.values(ws.space.characters).map(c => c.name).join("、") || "（无角色数据）";
  const rules = ws.narrative.storyBible.worldRules.join("；") || "（尚未设定）";
  const episodeSeconds = ws.narrative.storyBible.episodeDurationSeconds ?? 0;
  const durationTarget = episodeSeconds > 0
    ? `目标集时长 ${episodeSeconds} 秒，全部镜头时长合计应接近该值。`
    : `未设定目标集时长，请按叙事节奏控制总时长。`;

  return [
    `你是一位资深的漫剧分镜师，请为以下场景编排分镜脚本（镜头时间轴）。`,
    `\n可用场景（必须使用这些 sceneId）：${sceneList}`,
    `出场角色：${charList}`,
    `世界规则：${rules}`,
    durationTarget,
    seed ? `\n用户特别提到：${seed}` : "",
    `\n请输出一个合法的 JSON 对象（不要 markdown 包裹），包含：`,
    `{
  "shots": [
    {
      "sceneId": "场景ID",
      "description": "景别·运镜·画面内容·对白",
      "durationSeconds": 4,
      "shotSize": "中景",
      "cameraMove": "固定",
      "composition": "三分法",
      "axisSide": "A",
      "movementDirection": "左→右",
      "keyLightDirection": "侧逆光",
      "colorTemp": 5600,
      "paletteRef": "palette-id",
      "lensProfileRef": "default",
      "dialogue": "对白",
      "narration": "旁白",
      "performanceNote": "情绪与身体状态",
      "transitionOut": "硬切",
      "firstFrameRef": "场景ID#0-out",
      "lastFrameRef": "场景ID#1-out",
      "referencedAssets": ["char-id", "scene-id"],
      "props": [{ "id": "prop-1", "name": "道具", "state": "完好", "scope": "scene" }]
    }
  ]
}`,
    `要求：每个场景 3-6 个镜头，按叙事顺序排列，时长 1-8 秒，durationSeconds 必须与 description 的节奏一致；景别用远景/全景/中景/近景/特写/大特写；运镜用固定/推/拉/摇/移/跟/升降/环绕/手持；构图用三分法/中心/低角度仰拍/垂直纵深/对称/对角线；运动方向用左→右/右→左/朝向/背离；主光方向用顶光/侧逆光/底光/自然冷光/自然暖光；转场用硬切/黑场/叠化/粒子/匹配剪辑；referencedAssets 必须引用已登记角色与场景。`,
    `连贯性硬性要求：
1. 正反打或对话覆盖必须填 axisSide（A/B），同场景相邻镜头不得越轴；确需越轴时写 continuityNote 说明。
2. 同场景内景别逐级推进，相邻镜头景别跳级不超过 2 级，禁止无过渡的极端跳切。
3. 运动方向保持视线连续，相邻镜头不得直接反向（左→右后接右→左）。
4. 每个镜头都必须给 lastFrameRef，锚点格式「场景ID#镜号-out」；场景内后续镜头的 firstFrameRef 必须等于上一镜的 lastFrameRef，有转场时首尾帧不得错位。
5. 主光方向在同一场景内保持一致；光源变化必须写 continuityNote。`,
  ].filter(Boolean).join("\n");
}

function parseStoryboardResult(text: string, validSceneIds: string[]): StoryboardResult {
  const raw = parseJsonFromText(text);
  if (!Array.isArray(raw.shots) || !raw.shots.length) {
    throw new Error("AI 未返回有效的 shots 镜头列表");
  }
  const shots = (raw.shots as unknown[])
    .filter((v): v is Record<string, unknown> => !!v && typeof v === "object")
    .map((v, index) => {
      const sceneId = String(v.sceneId ?? "");
      const shotId = `${sceneId}#${index}`;
      const parsedCard = parseShotCardResult(
        JSON.stringify({ ...v, shotId, sceneId, shotIndex: index }),
        validSceneIds,
      );
      const evaluated = parsedCard.shot
        ? evaluateShotCardComplete(parsedCard.shot, createDefaultVisualStyle())
        : null;
      return {
        sceneId,
        description: String(v.description ?? ""),
        durationSeconds: clampShotDuration(Number(v.durationSeconds ?? 3)),
        structure: v,
        // 纯描述样本没有结构字段：missingFields 必然非空，不推断轴线/光向/调色板。
        missingFields: parsedCard.missingFields.length
          ? parsedCard.missingFields
          : (evaluated?.missingFields ?? ["shot"]),
        sceneShotIndex: 0,
      };
    })
    .filter(s => validSceneIds.includes(s.sceneId));
  if (!shots.length) {
    throw new Error("AI 返回的镜头未匹配任何已有场景，请重试");
  }
  const sceneCounters = new Map<string, number>();
  const indexed = shots.map(shot => {
    const sceneShotIndex = sceneCounters.get(shot.sceneId) ?? 0;
    sceneCounters.set(shot.sceneId, sceneShotIndex + 1);
    return { ...shot, sceneShotIndex };
  });
  return { shots: indexed };
}

/** 只把缺失字段交给模型定向补全，不重写已完整的镜头。 */
function buildStoryboardRepairPrompt(shots: StoryboardShot[]): string {
  const payload = shots.map(shot => ({
    sceneId: shot.sceneId,
    sceneShotIndex: shot.sceneShotIndex,
    description: shot.description,
    durationSeconds: shot.durationSeconds,
    missingFields: shot.missingFields,
    existing: shot.structure ?? {},
  }));
  return [
    `以下镜头结构化字段不完整，请只补全 missingFields 中列出的字段，不要改动已有字段、画面内容或镜头顺序。`,
    `输入：\n${JSON.stringify(payload, null, 2)}`,
    `请输出一个合法的 JSON 对象：{ "shots": [ { "sceneId": "场景ID", "sceneShotIndex": 0, ...缺失字段 } ] }`,
    `补全要求：axisSide 只用 A/B；firstFrameRef 必须等于上一镜的 lastFrameRef；lastFrameRef 用「场景ID#镜号-out」；durationSeconds 保持 0.2-30 秒且与 description 节奏一致；paletteRef 使用已登记的调色板 ID。`,
    `只输出 JSON，不要 markdown 包裹，不要重复未缺失字段。`,
  ].join("\n\n");
}

function parseStoryboardRepairResult(text: string): StoryboardRepair[] {
  const raw = parseJsonFromText(text);
  if (!Array.isArray(raw.shots)) return [];
  return raw.shots
    .filter((v): v is Record<string, unknown> => !!v && typeof v === "object")
    .map(v => ({
      sceneId: String(v.sceneId ?? ""),
      sceneShotIndex: Number(v.sceneShotIndex ?? -1),
      fields: v,
    }))
    .filter(item => item.sceneId && Number.isInteger(item.sceneShotIndex) && item.sceneShotIndex >= 0);
}

/** 合并补全结果，并按最新结构重算缺失字段；未补上的字段继续保留。 */
function applyStoryboardRepair(shots: StoryboardShot[], repairs: StoryboardRepair[]): number {
  let applied = 0;
  for (const repair of repairs) {
    const target = shots.find(shot => shot.sceneId === repair.sceneId && shot.sceneShotIndex === repair.sceneShotIndex);
    if (!target) continue;
    const structure = { ...(target.structure ?? {}) };
    let changed = false;
    for (const field of target.missingFields) {
      const value = repair.fields[field];
      if (value === undefined || value === null || value === "") continue;
      structure[field] = value;
      changed = true;
      if (field === "durationSeconds") {
        const duration = Number(value);
        if (Number.isFinite(duration)) target.durationSeconds = clampShotDuration(duration);
      }
    }
    if (!changed) continue;
    target.structure = structure;
    applied += 1;
  }
  for (const shot of shots) {
    const shotId = `${shot.sceneId}#${shot.sceneShotIndex}`;
    const parsedCard = parseShotCardResult(
      JSON.stringify({
        ...(shot.structure ?? {}),
        shotId,
        sceneId: shot.sceneId,
        shotIndex: shot.sceneShotIndex,
        description: shot.description,
        durationSeconds: shot.durationSeconds,
      }),
      [shot.sceneId],
    );
    const evaluated = parsedCard.shot
      ? evaluateShotCardComplete(parsedCard.shot, createDefaultVisualStyle())
      : null;
    shot.missingFields = parsedCard.missingFields.length
      ? parsedCard.missingFields
      : (evaluated?.missingFields ?? ["shot"]);
  }
  return applied;
}
