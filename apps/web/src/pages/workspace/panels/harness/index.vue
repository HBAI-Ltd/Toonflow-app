<template>
  <div class="harnessPanel">
    <div class="panelHeader">
      <span class="title">Harness 声明式调度器</span>
      <el-tag :type="statusColor" size="small">
        {{ harness.stats.done }}/{{ harness.stats.total }} done
      </el-tag>
    </div>

    <div class="panelActions">
      <el-button size="small" :disabled="!workspace.project" @click="harness.buildFromWorldState">
        从 World State 构图
      </el-button>
      <el-button size="small" text :disabled="!harness.hasGraph" @click="harness.dryRun">
        执行计划（dryRun）
      </el-button>
      <el-button size="small" type="primary" :loading="harness.running" :disabled="!harness.hasGraph" @click="runWithCanvas">
        执行全部
      </el-button>
      <el-button size="small" text :disabled="!harness.hasGraph" @click="harness.reset">
        重置
      </el-button>
    </div>

    <section class="rsiSection">
      <div class="rsiHeader">
        <div>
          <h3>RSI 递归学习候选</h3>
          <p>只消费 rsiReplayEvidence.json 中按策略分别记录的真实回放证据；生成候选不会修改执行配置。</p>
        </div>
        <el-button size="small" type="primary" :loading="rsiGenerating" :disabled="!workspace.project" @click="generateRsi">生成三套候选</el-button>
      </div>
      <div v-if="rsiPool.candidates.length === 0" class="rsiEmpty">{{ rsiLoading ? "正在加载…" : "尚无候选" }}</div>
      <div v-else class="candidateList">
        <article v-for="candidate in rsiPool.candidates" :key="candidate.id" class="candidateCard">
          <header class="candidateHeader">
            <strong>{{ strategyLabel(candidate.strategy) }}</strong>
            <el-tag size="small" :type="candidate.gate.passed ? 'success' : 'warning'">{{ candidate.gate.level }}</el-tag>
            <el-tag size="small" :type="candidateStatusType(candidate.status)">{{ candidateStatusLabel(candidate.status) }}</el-tag>
            <span v-if="candidate.surfaceVersion" class="surfaceVersion">已生成表面 v{{ candidate.surfaceVersion }}</span>
          </header>
          <div class="candidateMeta">项目集：{{ candidate.gate.projectIds.join("、") || "无" }} · 基础表面 v{{ candidate.baseSurfaceVersion }}</div>
          <pre class="patchPreview">{{ JSON.stringify(candidate.patch, null, 2) }}</pre>
          <div v-if="candidate.gate.harnessReplay" class="replayBox">
            <div class="replayTitle">Harness 独立回放（前 → 后）</div>
            <div v-for="row in metricRows(candidate)" :key="row.metric" class="metricRow">
              <span>{{ row.label }}</span><span>{{ row.before }} → {{ row.after }}</span>
            </div>
          </div>
          <div v-if="candidate.gate.regressions.length > 0" class="regressionList">
            <div v-for="item in candidate.gate.regressions" :key="`${item.metric}-${item.before}-${item.after}`">
              {{ metricLabel(item.metric) }} 退化 {{ item.changePercent.toFixed(1) }}%（{{ item.before }} → {{ item.after }}）
            </div>
          </div>
          <div class="gateReason" :class="{ rejected: candidate.gate.code }">
            {{ candidate.gate.code ? `${candidate.gate.code}：` : "" }}{{ candidate.gate.reason }}
          </div>
          <footer v-if="candidate.status === 'candidate' && candidate.gate.passed" class="candidateActions">
            <el-button size="small" type="success" :loading="decidingId === candidate.id" @click="decideRsi(candidate, 'adopt')">人工采纳</el-button>
            <el-button size="small" type="danger" text :disabled="decidingId === candidate.id" @click="decideRsi(candidate, 'reject')">人工拒绝</el-button>
          </footer>
        </article>
      </div>
    </section>

    <div v-if="harness.hasGraph" class="budgetCard">
      <div class="budgetRow">
        <div class="budgetItem">
          <div class="budgetLabel">Token 预估</div>
          <div class="budgetValue">¥{{ harness.budgetEstimate?.tokenYuan.toFixed(2) ?? "—" }}</div>
        </div>
        <div class="budgetItem">
          <div class="budgetLabel">墙钟时间</div>
          <div class="budgetValue">{{ formatWallClock(harness.budgetEstimate?.wallClockSeconds) }}</div>
        </div>
        <div class="budgetItem">
          <div class="budgetLabel">加权并行</div>
          <div class="budgetValue">×{{ harness.budgetEstimate?.parallelFactor.toFixed(2) ?? "—" }}</div>
        </div>
        <div class="budgetItem">
          <div class="budgetLabel">分项</div>
          <div class="budgetSub">
            <span v-for="row in harness.budgetEstimate?.byCategory ?? []" :key="row.category" class="budgetChip">
              {{ row.category }}×{{ row.count }} ¥{{ row.tokenYuan.toFixed(1) }}
            </span>
          </div>
        </div>
      </div>
      <div class="budgetLimits">
        <label>Token 上限（元，0 不限）<el-input-number v-model="maxTokens" :min="0" :step="0.5" size="small" @change="applyBudget" /></label>
        <label>时间上限（分钟，0 不限）<el-input-number v-model="maxMinutes" :min="0" :step="1" size="small" @change="applyBudget" /></label>
        <span>已消耗：¥{{ harness.budget.spentTokens.toFixed(2) }} / {{ harness.budget.spentMinutes.toFixed(1) }} 分钟</span>
      </div>
      <div class="surfaceRow">
        <span>可编辑表面</span>
        <el-select v-model="selectedVersion" aria-label="可编辑表面版本" size="small" @change="rollbackSurface">
          <el-option v-for="surface in harness.surfaceHistory.versions" :key="surface.version" :label="`v${surface.version}`" :value="surface.version" />
        </el-select>
        <span>连续失败升档阈值</span>
        <el-input-number v-model="failUpgradeThreshold" aria-label="连续失败升档阈值" :min="1" :step="1" size="small" />
        <el-button size="small" :loading="surfaceSaving" @click="saveSurface">存为新版本</el-button>
        <span class="surfaceHint">切换历史版本即回退，下次执行生效</span>
      </div>
    </div>

    <div v-if="harness.hasGraph" class="taskList">
      <el-table :data="harness.taskList" size="small" stripe style="width: 100%">
        <el-table-column prop="id" label="ID" width="80" />
        <el-table-column prop="category" label="类型" width="120">
          <template #default="{ row }">
            <el-tag size="small">{{ row.category }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="goal" label="目标" min-width="200" showOverflowTooltip />
        <el-table-column prop="modelTier" label="档位" width="70" />
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag :type="statusBadge(row.status)" size="small">{{ row.status }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="weight" label="权重" width="60" align="center" />
      </el-table>
    </div>

    <div v-if="manualPendingNodes.length > 0" class="manualNotice" role="status">
      <div class="manualNoticeText">
        <strong>{{ translate("以下生成任务只创建了节点，需要在画布中手动触发生成") }}</strong>
        <span>{{ translate("待生成节点：{0}", { 0: manualPendingNodes.map(item => item.nodeType).join("、") }) }}</span>
      </div>
      <el-button size="small" type="primary" @click="locateCanvas">{{ translate("定位到画布") }}</el-button>
    </div>

    <div v-if="harness.logs.length > 0" class="logBox">
      <div class="logHeader">执行日志</div>
      <pre class="logContent" role="log" aria-live="polite">{{ harness.logs.join("\n") }}</pre>
    </div>

    <el-empty v-else description="请先构图" :imageSize="80" />
  </div>
</template>

<script setup lang="ts">
import { computed, inject, onMounted, ref } from "vue";
import axios from "axios";
import { ElMessage, ElMessageBox } from "element-plus";
import { BudgetExceededError, createRsiCandidatePool, type RsiCandidate, type RsiCandidatePool, type RsiMetric, type RsiStrategy } from "@toonflow/harness";
import { useHarnessStore } from "@/stores/harness";
import { useWorldStateStore } from "@/stores/worldState";
import { useWorkspaceStore } from "@/stores/workspace";
import type { CanvasContext } from "@toonflow/tool-canvas/runtime";
import { translate } from "@toonflow/i18n/vue";

const harness = useHarnessStore();
const worldState = useWorldStateStore();
const workspace = useWorkspaceStore();
const maxTokens = ref(0);
const maxMinutes = ref(0);
const failUpgradeThreshold = ref(2);
const selectedVersion = ref(1);
const surfaceSaving = ref(false);
const rsiPool = ref<RsiCandidatePool>(createRsiCandidatePool());
const rsiLoading = ref(false);
const rsiGenerating = ref(false);
const decidingId = ref("");

// canvas 面板 provide 的 getter，返回当前活跃画布的 CanvasContext
const getCanvasContext = inject<() => CanvasContext | undefined>("canvas", () => undefined);
const activateCanvasPanel = inject<() => unknown>("activateCanvasPanel", () => undefined);
const manualPendingNodes = computed(() => harness.results
  .filter(result => result.manualGenerationRequired)
  .flatMap(result => result.pendingNodes ?? []));

function locateCanvas() {
  void activateCanvasPanel();
}

function syncControls() {
  maxTokens.value = harness.budget.maxTokens;
  maxMinutes.value = harness.budget.maxMinutes;
  failUpgradeThreshold.value = harness.currentSurface.routingPolicy.failUpgradeThreshold;
  selectedVersion.value = harness.currentSurface.version;
}

onMounted(async () => {
  await loadRsiCandidates();
  try {
    if (worldState.hasState && !harness.hasGraph) await harness.buildFromWorldState();
  } catch (error) {
    ElMessage.error(`构图失败：${error instanceof Error ? error.message : String(error)}`);
  }
  syncControls();
});

const statusColor = computed(() => {
  const s = harness.stats;
  if (s.failed > 0) return "danger";
  if (s.pending === 0 && s.total > 0) return "success";
  return "info";
});

function statusBadge(status: string): "success" | "warning" | "danger" | "info" | "primary" {
  const map: Record<string, "success" | "warning" | "danger" | "info" | "primary"> = {
    pending: "info", running: "warning", waiting: "info",
    done: "success", failed: "danger", skipped: "info",
  };
  return map[status] ?? "info";
}

function applyBudget() {
  harness.setBudget(maxTokens.value, maxMinutes.value);
}

async function saveSurface() {
  surfaceSaving.value = true;
  try {
    await harness.appendRoutingPolicy(failUpgradeThreshold.value);
    syncControls();
    ElMessage.success(`已保存为可编辑表面 v${harness.currentSurface.version}`);
  } catch (error) {
    ElMessage.error(`保存版本失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    surfaceSaving.value = false;
  }
}

async function rollbackSurface() {
  try {
    await harness.rollbackSurface(selectedVersion.value);
    syncControls();
    ElMessage.success(`已回退到可编辑表面 v${harness.currentSurface.version}`);
  } catch (error) {
    ElMessage.error(`版本回退失败：${error instanceof Error ? error.message : String(error)}`);
    syncControls();
  }
}

function strategyLabel(strategy: RsiStrategy): string {
  return { cost: "成本优先", balanced: "均衡", performance: "性能 / 质量优先" }[strategy];
}

function candidateStatusLabel(status: RsiCandidate["status"]): string {
  return { candidate: "待人工决策", adopted: "已采纳", rejected: "已拒绝" }[status];
}

function candidateStatusType(status: RsiCandidate["status"]): "success" | "danger" | "info" {
  return status === "adopted" ? "success" : status === "rejected" ? "danger" : "info";
}

function metricLabel(metric: RsiMetric): string {
  return { quality: "质量", cost: "成本", elapsedMs: "耗时" }[metric];
}

function formatMetric(metric: RsiMetric, value: number): string {
  if (metric === "cost") return `¥${value.toFixed(2)}`;
  if (metric === "elapsedMs") return `${value.toFixed(0)}ms`;
  return value.toFixed(1);
}

function metricRows(candidate: RsiCandidate) {
  const replay = candidate.gate.harnessReplay;
  if (!replay) return [];
  return (["quality", "cost", "elapsedMs"] as RsiMetric[]).map(metric => ({
    metric,
    label: metricLabel(metric),
    before: formatMetric(metric, replay.before[metric]),
    after: formatMetric(metric, replay.after[metric]),
  }));
}

function rsiErrorMessage(error: unknown): string {
  if (!axios.isAxiosError(error)) return error instanceof Error ? error.message : String(error);
  const response = error.response?.data as { message?: string; data?: { code?: string; gate?: RsiCandidate["gate"] } } | undefined;
  const regressions = response?.data?.gate?.regressions.map(item => `${metricLabel(item.metric)} ${item.changePercent.toFixed(1)}%`).join("、");
  return `${response?.data?.code ? `${response.data.code}：` : ""}${response?.message ?? error.message}${regressions ? `（${regressions}）` : ""}`;
}

async function loadRsiCandidates() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  rsiLoading.value = true;
  try {
    const response = await axios.get<{ data: { pool: RsiCandidatePool } }>("/api/rsi/candidates", { params: { directory } });
    if (workspace.project?.directory === directory) rsiPool.value = response.data.data.pool;
  } catch (error) {
    ElMessage.error(`加载 RSI 候选失败：${rsiErrorMessage(error)}`);
  } finally {
    rsiLoading.value = false;
  }
}

async function generateRsi() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  rsiGenerating.value = true;
  try {
    const response = await axios.post<{ data: { pool: RsiCandidatePool } }>("/api/rsi/generate", { directory });
    rsiPool.value = response.data.data.pool;
    ElMessage.success("已生成成本、均衡、性能三套候选，执行配置未修改");
  } catch (error) {
    ElMessage.error(`生成 RSI 候选失败：${rsiErrorMessage(error)}`);
  } finally {
    rsiGenerating.value = false;
  }
}

async function decideRsi(candidate: RsiCandidate, decision: "adopt" | "reject") {
  const directory = workspace.project?.directory;
  if (!directory) return;
  const action = decision === "adopt" ? "采纳并生成新表面版本" : "拒绝且不改可编辑表面";
  try {
    await ElMessageBox.confirm(`确认${action}：${strategyLabel(candidate.strategy)}？`, "人工决策", { type: "warning" });
  } catch { return; }
  decidingId.value = candidate.id;
  try {
    await axios.put("/api/rsi/decide", { directory, candidateId: candidate.id, decision });
    if (decision === "adopt") {
      await harness.reloadSurface();
      syncControls();
    }
    await loadRsiCandidates();
    ElMessage.success(decision === "adopt" ? `已采纳，当前表面为 v${harness.currentSurface.version}` : "已人工拒绝，可编辑表面未变化");
  } catch (error) {
    ElMessage.error(`RSI 决策失败：${rsiErrorMessage(error)}`);
  } finally {
    decidingId.value = "";
  }
}

async function runWithCanvas() {
  const ctx = getCanvasContext();
  if (!ctx) {
    harness.log("无活跃画布，以 stub 模式执行（只跑本地 Task）");
  } else {
    harness.log("已获取 CanvasContext，将真实执行画布操作");
  }
  const call = ctx?.call.bind(ctx);
  try {
    await harness.run(call);
  } catch (error) {
    if (!(error instanceof BudgetExceededError)) {
      ElMessage.error(`执行失败：${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    try {
      await ElMessageBox.confirm(`${error.message}。已完成资产不会撤销，是否继续剩余任务？`, "预算确认", {
        confirmButtonText: "确认超预算并继续",
        cancelButtonText: "暂停",
        type: "warning",
      });
    } catch { return; }
    harness.confirmBudget();
    try {
      await harness.run(call);
    } catch (resumeError) {
      ElMessage.error(`恢复执行失败：${resumeError instanceof Error ? resumeError.message : String(resumeError)}`);
    }
  }
}

function formatWallClock(seconds?: number): string {
  if (seconds == null) return "—";
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}min`;
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return `${h}h ${m}m`;
}
</script>

<style lang="scss" scoped>
.harnessPanel {
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: 12px;
  gap: 10px;
  overflow: hidden;

  .panelHeader {
    display: flex;
    justify-content: space-between;
    align-items: center;
    .title { font-weight: 600; font-size: 14px; }
  }

  .panelActions { display: flex; gap: 6px; flex-wrap: wrap; }

  .rsiSection {
    flex-shrink: 0;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 6px;
    padding: 10px;
    background: var(--el-bg-color);

    .rsiHeader { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
    h3 { margin: 0 0 4px; font-size: 13px; }
    p { margin: 0; color: var(--el-text-color-secondary); font-size: 11px; }
    .rsiEmpty { padding: 14px; text-align: center; color: var(--el-text-color-secondary); font-size: 12px; }
    .candidateList { display: grid; gap: 8px; margin-top: 10px; max-height: 320px; overflow: auto; }
    .candidateCard { border: 1px solid var(--el-border-color-lighter); border-radius: 6px; padding: 8px; }
    .candidateHeader { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .surfaceVersion { margin-left: auto; font-size: 11px; color: var(--el-color-success); }
    .candidateMeta { margin-top: 6px; font-size: 11px; color: var(--el-text-color-secondary); }
    .patchPreview { margin: 6px 0; padding: 6px; max-height: 150px; overflow: auto; background: var(--el-fill-color-lighter); font-size: 11px; white-space: pre-wrap; }
    .replayBox { display: grid; gap: 3px; font-size: 11px; }
    .replayTitle { color: var(--el-text-color-secondary); }
    .metricRow { display: flex; justify-content: space-between; gap: 12px; }
    .regressionList { margin-top: 6px; color: var(--el-color-danger); font-size: 11px; }
    .gateReason { margin-top: 6px; color: var(--el-color-success); font-size: 11px; }
    .gateReason.rejected { color: var(--el-color-warning); }
    .candidateActions { margin-top: 8px; }
  }

  .budgetCard {
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 6px;
    background: linear-gradient(135deg, rgba(64, 158, 255, 0.04), rgba(103, 194, 58, 0.04));
    padding: 10px;

    .budgetRow { display: flex; gap: 14px; flex-wrap: wrap; }
    .budgetItem { display: flex; flex-direction: column; min-width: 80px; }
    .budgetLabel { font-size: 11px; color: var(--el-text-color-secondary); }
    .budgetValue { font-size: 18px; font-weight: 600; color: var(--el-color-primary); }
    .budgetSub { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
    .budgetChip {
      font-size: 10px;
      padding: 1px 6px;
      border-radius: 4px;
      background: var(--el-fill-color);
      color: var(--el-text-color-secondary);
    }
    .budgetLimits {
      display: flex; align-items: flex-end; gap: 12px; flex-wrap: wrap;
      margin-top: 10px; font-size: 11px; color: var(--el-text-color-secondary);
      label { display: flex; flex-direction: column; gap: 4px; }
    }
    .surfaceRow {
      display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
      margin-top: 10px; padding-top: 10px;
      border-top: 1px solid var(--el-border-color-lighter);
      font-size: 12px;
      .el-select { width: 80px; }
      .el-input-number { width: 110px; }
      .surfaceHint { color: var(--el-text-color-secondary); font-size: 11px; }
    }
  }

  .manualNotice {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 8px 12px;
    border: 1px solid var(--el-color-warning-light-5);
    border-radius: 6px;
    background: var(--el-color-warning-light-9);

    .manualNoticeText {
      display: flex;
      flex-direction: column;
      gap: 2px;
      font-size: 12px;
      color: var(--el-text-color-regular);
    }
  }

  .taskList {
    flex: 1;
    overflow: auto;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 6px;
  }

  .logBox {
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 6px;
    background: var(--el-fill-color-lighter);
    max-height: 200px;
    overflow: auto;

    .logHeader {
      padding: 6px 10px;
      font-size: 12px;
      color: var(--el-text-color-secondary);
      border-bottom: 1px solid var(--el-border-color-lighter);
    }
    .logContent {
      margin: 0;
      padding: 8px 10px;
      font-size: 12px;
      font-family: ui-monospace, SFMono-Regular, monospace;
      white-space: pre-wrap;
    }
  }
}
</style>
