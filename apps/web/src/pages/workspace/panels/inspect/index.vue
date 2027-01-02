<template>
  <div class="inspectPanel">
    <header class="insHeader">
      <div>
        <h2 class="insTitle">多维体检</h2>
        <p class="insSubtitle">扫描业务记录与流水线状态，输出红黄绿体检结果</p>
      </div>
      <div class="insActions">
        <el-button size="small" :icon="Refresh" :loading="loading" @click="reload">重新扫描</el-button>
        <el-button size="small" type="primary" :icon="Wand" :loading="reporting" @click="runAiReport">生成 AI 体检报告</el-button>
      </div>
    </header>

    <div class="insScoreRow">
      <div class="scoreCard" :class="scoreLevel">
        <span class="scoreValue">{{ score }}</span>
        <span class="scoreLabel">综合健康分</span>
        <span v-if="scoreWarning" class="scoreWarning">{{ scoreWarning }}</span>
      </div>
      <div class="scoreBreakdown">
        <div class="breakdownItem"><span class="dot red" />红灯 {{ summary.red }}</div>
        <div class="breakdownItem"><span class="dot yellow" />黄灯 {{ summary.yellow }}</div>
        <div class="breakdownItem"><span class="dot gray" />未接入 {{ summary.notConnected }}</div>
        <div class="breakdownItem"><span class="dot green" />健康 {{ summary.green }}</div>
      </div>
    </div>

    <el-alert type="info" :closable="false" show-icon class="insNote" title="体检读取本工作区已登记数据；空模块标「未接入」，不计入红灯与综合分分母。" />

    <section class="insSection contentQuality">
      <div class="sectionHeader">
        <h3>{{ translate("内容质量与生成前阻断") }}</h3>
        <span class="cqCounts">{{ translate("阻断 {0} · 警告 {1}", { 0: contentSummary.red, 1: contentSummary.yellow }) }}</span>
      </div>
      <el-alert v-if="contentError" type="warning" :closable="false" show-icon :title="contentError" />
      <p v-else-if="!contentIssues.length" class="cqEmpty">{{ translate("当前世界状态与资产门控未发现阻断或警告项") }}</p>
      <ul v-else class="cqList">
        <li v-for="issue in contentIssues" :key="issue.id" class="cqItem" :class="issue.level">
          <el-tag size="small" :type="issue.level === 'red' ? 'danger' : 'warning'">{{ issue.level === "red" ? translate("阻断") : translate("警告") }}</el-tag>
          <span class="cqSource">{{ issue.source }}</span>
          <span class="cqMessage">{{ issue.message }}</span>
          <el-button v-if="issue.entry" size="small" text @click="openContentIssue(issue.entry)">{{ translate("去处理") }}</el-button>
          <el-button v-else size="small" text @click="openPipelineChecks">{{ translate("去流水线查看") }}</el-button>
        </li>
      </ul>
    </section>

    <el-table :data="rows" size="small" border class="insTable">
      <el-table-column prop="label" label="模块" width="130" />
      <el-table-column prop="count" label="记录数" width="90" align="right" />
      <el-table-column label="状态" width="90">
        <template #default="{ row }">
          <el-tag size="small" :type="tagType(row.level)">{{ levelText(row.level) }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="detail" label="说明" min-width="240" show-overflow-tooltip />
    </el-table>

    <section class="insSection">
      <div class="sectionHeader">
        <h3>体检报告</h3>
        <el-button v-if="reportText" size="small" text :icon="Copy" @click="copyReport">复制报告</el-button>
      </div>
      <pre v-if="reportText" class="reportText">{{ reportText }}</pre>
      <el-empty v-else description="点击「生成 AI 体检报告」按六视角输出体检结论" />
    </section>

    <section v-if="history.length" class="insSection">
      <h3>历史报告</h3>
      <el-collapse>
        <el-collapse-item v-for="record in history" :key="record.id" :title="`${record.title} · ${formatTime(record.createdAt)}`" :name="record.id">
          <pre class="reportText">{{ record.fields.report }}</pre>
        </el-collapse-item>
      </el-collapse>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import { clampMetric, formatTime } from "@toonflow/contracts";
import { IconRefresh as Refresh, IconWand as Wand, IconCopy as Copy } from "@tabler/icons-vue";
import type { GateResult } from "@toonflow/world-state";
import { translate } from "@toonflow/i18n/vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { usePipelineStore } from "@/stores/pipeline";
import { useWorldStateStore } from "@/stores/worldState";
import { evaluateAssetGate } from "@/lib/assetGate";
import { businessModules, addBusinessRecord, readAllBusinessRecords, readBusinessRecords, type BusinessModuleKey, type BusinessRecord } from "@/lib/businessRecords";
import { requestAgentText, copyText } from "@/lib/agentText";
import usePanelTask from "@/lib/panelTask";

type Level = "green" | "yellow" | "red" | "not-connected";

interface AuditRow {
  key: BusinessModuleKey;
  label: string;
  count: number;
  level: Level;
  detail: string;
  completeness: number | null;
  stale: boolean;
}

const auditTargets: BusinessModuleKey[] = [
  "oneClick", "novel", "prompt", "storyboard", "character", "assetLibrary",
  "audio", "director", "editing", "aesthetic", "review", "compliance",
  "notary", "benchmark", "policy", "traffic", "audience", "fans", "crisis",
  "rival", "accountMatrix", "idea", "schedule", "genreOps", "production",
  "biz", "mode", "ledger", "merch", "series", "pilot", "platform", "release",
  "overseas", "characterOps", "evolve", "harness", "governance", "match", "academy",
];

const riskyStatuses = ["blocked", "risk", "high", "red", "pending", "rejected", "watch"];

type GateEntry = GateResult["missingItems"][number]["entry"];
interface ContentIssue {
  id: string;
  level: "red" | "yellow";
  source: string;
  message: string;
  entry?: GateEntry;
}

const workspace = useWorkspaceStore();
const pipeline = usePipelineStore();
const worldState = useWorldStateStore();
const switchWorkspacePanel = inject<((panel: string, tab?: string) => Promise<boolean>) | undefined>("switchWorkspacePanel", undefined);
const openSettingsPanel = inject<((id: string) => void) | undefined>("openSettingsPanel", undefined);
const contentGate = ref<GateResult | null>(null);
const contentError = ref("");
const scanTask = usePanelTask("inspect.scan");
const reportTask = usePanelTask("inspect.report");
const loading = computed(() => scanTask.status.value === "loading");
const reporting = computed(() => reportTask.status.value === "loading");
const records = ref<Partial<Record<BusinessModuleKey, BusinessRecord[]>>>({});
const reportText = ref("");
const history = ref<BusinessRecord[]>([]);

const rows = computed<AuditRow[]>(() => auditTargets.map(key => {
  const list = records.value[key] ?? [];
  if (!list.length) {
    return {
      key, label: businessModules[key], count: 0, level: "not-connected",
      detail: "尚未接入该模块数据，不计入风险统计", completeness: null, stale: false,
    };
  }
  const risky = list.filter(record => riskyStatuses.some(status => record.status.toLowerCase().includes(status)));
  const filled = list.reduce((sum, record) =>
    sum + (record.title ? 1 : 0) + (record.status ? 1 : 0) + (Object.keys(record.fields ?? {}).length ? 1 : 0), 0);
  const completeness = Math.round(filled / (list.length * 3) * 100);
  const latest = Math.max(...list.map(record => record.updatedAt || record.createdAt));
  const stale = Date.now() - latest > 30 * 86400000;
  const level: Level = risky.length ? "red" : (stale || completeness < 80) ? "yellow" : "green";
  const detail = `完整度 ${completeness}% · ${stale ? "超过 30 天未更新" : "最近已更新"} · 风险 ${risky.length} 条`;
  return { key, label: businessModules[key], count: list.length, level, detail, completeness, stale };
}));

const summary = computed(() => ({
  red: rows.value.filter(row => row.level === "red").length,
  yellow: rows.value.filter(row => row.level === "yellow").length,
  green: rows.value.filter(row => row.level === "green").length,
  notConnected: rows.value.filter(row => row.level === "not-connected").length,
}));

// ACT: 未接入模块不进入综合分分母，避免新项目被空模块拉低。
const connectedCount = computed(() => summary.value.green + summary.value.yellow + summary.value.red);
const rawScore = computed(() => connectedCount.value
  ? Math.round(100 - summary.value.yellow * 5 - summary.value.red * 15)
  : 100);
const scoreResult = computed(() => clampMetric(rawScore.value, { min: 0, max: 100 }));
const score = computed(() => scoreResult.value.ok ? scoreResult.value.value : 0);
const scoreWarning = computed(() => scoreResult.value.ok ? "" : `健康分越界：${scoreResult.value.reason}，请检查体检数据`);
const scoreLevel = computed(() => score.value >= 85 ? "green" : score.value >= 60 ? "yellow" : "red");

function tagType(level: Level) {
  if (level === "green") return "success";
  if (level === "yellow") return "warning";
  if (level === "red") return "danger";
  return "info";
}

function levelText(level: Level) {
  return level === "green" ? "健康" : level === "yellow" ? "待处理" : level === "red" ? "红灯" : "未接入";
}

// ACT: 内容质量直接读取既有 World State 规则与资产门控结果，不在体检面板复制判定规则。
const contentIssues = computed<ContentIssue[]>(() => {
  const list: ContentIssue[] = [];
  for (const item of contentGate.value?.missingItems ?? []) {
    list.push({
      id: `gate-${item.code}-${item.label}`,
      level: "red",
      source: translate("生成前阻断"),
      message: `${item.label}：${item.action}`,
      entry: item.entry,
    });
  }
  for (const issue of worldState.issues) {
    if (issue.level === "green") continue;
    list.push({
      id: `consistency-${issue.code}-${issue.message}`,
      level: issue.level === "red" ? "red" : "yellow",
      source: translate("一致性"),
      message: issue.message,
    });
  }
  for (const issue of worldState.continuityIssues) {
    if (issue.level === "info") continue;
    list.push({
      id: `continuity-${issue.code}-${issue.shotId}-${issue.field}`,
      level: issue.level === "blocking" ? "red" : "yellow",
      source: translate("连贯性"),
      message: `${issue.shotId}：${issue.suggestedAction}`,
    });
  }
  for (const issue of worldState.episodeQualityIssues) {
    list.push({
      id: `episode-${issue.code}-${issue.episodeIndex}-${issue.field}`,
      level: issue.level === "red" ? "red" : "yellow",
      source: translate("剧集品质"),
      message: translate("{0}：第 {1} 集 {2}", { 0: issue.code, 1: issue.episodeIndex + 1, 2: issue.field }),
    });
  }
  return list;
});

const contentSummary = computed(() => ({
  red: contentIssues.value.filter(issue => issue.level === "red").length,
  yellow: contentIssues.value.filter(issue => issue.level === "yellow").length,
}));

function openContentIssue(entry: GateEntry) {
  if (entry === "settings") { openSettingsPanel?.("mediaModel"); return; }
  const panel = entry === "assetLibrary" ? "assetLibrary" : entry === "storyboard" ? "storyboard" : entry === "canvas" ? "canvas" : "roleCenter";
  void switchWorkspacePanel?.(panel);
}

function openPipelineChecks() {
  void switchWorkspacePanel?.("pipeline");
}

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  await scanTask.run(async () => {
    records.value = await readAllBusinessRecords(directory);
    history.value = (await readBusinessRecords(directory, "inspect")).slice(-5).reverse();
    await pipeline.loadFromWorkspace();
    if (workspace.project?.directory !== directory) return;
    contentError.value = "";
    try {
      if (!worldState.hasState) await worldState.load();
      else worldState.runConsistency();
    } catch (error) {
      if (workspace.project?.directory !== directory) return;
      contentError.value = error instanceof Error ? error.message : String(error);
    }
    try {
      const gate = await evaluateAssetGate({ directory, mode: "video" });
      if (workspace.project?.directory !== directory) return;
      contentGate.value = gate;
    } catch (error) {
      if (workspace.project?.directory !== directory) return;
      contentGate.value = null;
      if (!contentError.value) contentError.value = error instanceof Error ? error.message : String(error);
    }
  }, { fallbackCode: "SCAN_PARTIAL" });
}

function buildReportPrompt() {
  const lines = rows.value.map(row => `${row.label}：${row.count} 条，${levelText(row.level)}，${row.detail}`);
  const pipelineText = Object.values(pipeline.steps).map(step => `${step.key}:${step.status}`).join("，");
  return [
    "你是漫剧制片工作台的质检负责人，请基于以下真实扫描结果写一份体检报告。",
    `综合健康分：${score.value}。红灯 ${summary.value.red}，黄灯 ${summary.value.yellow}，未接入 ${summary.value.notConnected}。`,
    `流水线状态：${pipelineText}。`,
    "模块明细：",
    ...lines,
    "要求：",
    "1. 输出五段，标题分别为「总体结论」「主要缺口」「风险提示」「优先动作」「下一步建议」。",
    "2. 只能引用上面出现的数字与模块名，不得编造数据或模块。",
    "3. 每段 2-4 句，中文，直接输出正文，不要 markdown 代码块。",
  ].join("\n");
}

async function runAiReport() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  reportText.value = "";
  await reportTask.run(async token => {
    reportText.value = await requestAgentText(buildReportPrompt(), {
      signal: token.signal,
      onDelta: delta => { reportText.value += delta; },
    });
    await addBusinessRecord(directory, "inspect", {
      title: `体检报告 ${new Date().toLocaleDateString()}`,
      status: "done",
      fields: { report: reportText.value, score: score.value, summary: summary.value },
    });
    await reload();
    reportText.value = String((await readBusinessRecords(directory, "inspect")).slice(-1)[0]?.fields.report ?? reportText.value);
    ElMessage.success("体检报告已生成并归档");
  }, { fallbackCode: "AGENT_TEXT_FAILED" });
}

async function copyReport() {
  const text = reportText.value || String((await getLatestReport()) ?? "");
  if (!text) return;
  await copyText(text);
  ElMessage.success("报告已复制");
}

async function getLatestReport() {
  const directory = workspace.project?.directory;
  if (!directory) return "";
  const latest = (await readBusinessRecords(directory, "inspect")).slice(-1)[0];
  return String(latest?.fields.report ?? "");
}

onMounted(reload);
</script>

<style scoped lang="scss">
.inspectPanel {
  height: 100%;
  overflow: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.insHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;

  .insTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .insSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
  .insActions { display: flex; gap: 8px; }
}

.insScoreRow {
  display: flex;
  align-items: center;
  gap: 20px;
  padding: 14px;
  border-radius: 10px;
  background: var(--el-fill-color-light);

  .scoreCard {
    display: flex;
    flex-direction: column;
    align-items: center;
    min-width: 110px;
    padding: 10px 16px;
    border-radius: 10px;
    background: var(--el-bg-color);
    border: 1px solid var(--el-border-color-light);

    &.green .scoreValue { color: var(--el-color-success); }
    &.yellow .scoreValue { color: var(--el-color-warning); }
    &.red .scoreValue { color: var(--el-color-danger); }

    .scoreValue { font-size: 30px; font-weight: 700; line-height: 1.1; }
    .scoreLabel { font-size: 12px; color: var(--el-text-color-secondary); }
  }

  .scoreBreakdown {
    display: flex;
    flex-wrap: wrap;
    gap: 16px;
    font-size: 13px;

    .breakdownItem { display: flex; align-items: center; gap: 6px; }
    .dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
    .dot.red { background: var(--el-color-danger); }
    .dot.yellow { background: var(--el-color-warning); }
    .dot.green { background: var(--el-color-success); }
    .dot.gray { background: var(--el-border-color); }
  }
}

.insNote { margin: 0; }
.insTable { width: 100%; }

.contentQuality {
  .cqCounts { font-size: 12px; color: var(--el-text-color-secondary); }
  .cqEmpty { margin: 0; font-size: 12px; color: var(--el-text-color-secondary); }
  .cqList { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; max-height: 260px; overflow: auto; }
  .cqItem { display: flex; align-items: flex-start; gap: 8px; font-size: 12px; line-height: 1.6; }
  .cqSource { flex: none; color: var(--el-text-color-secondary); }
  .cqMessage { flex: 1; min-width: 0; word-break: break-word; }
}

.insSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;

  h3 { margin: 0 0 8px; font-size: 14px; }

  .sectionHeader { display: flex; align-items: center; justify-content: space-between; }

  .reportText {
    margin: 0;
    white-space: pre-wrap;
    word-break: break-word;
    font-family: inherit;
    font-size: 13px;
    line-height: 1.7;
    color: var(--el-text-color-regular);
  }
}
</style>
