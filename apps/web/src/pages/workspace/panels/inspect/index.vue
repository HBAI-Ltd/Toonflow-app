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
      </div>
      <div class="scoreBreakdown">
        <div class="breakdownItem"><span class="dot red" />红灯 {{ summary.red }}</div>
        <div class="breakdownItem"><span class="dot yellow" />黄灯 {{ summary.yellow }}</div>
        <div class="breakdownItem"><span class="dot gray" />空模块 {{ summary.empty }}</div>
        <div class="breakdownItem"><span class="dot green" />健康 {{ summary.green }}</div>
      </div>
    </div>

    <el-alert type="info" :closable="false" show-icon class="insNote" title="体检只读取本工作区已登记的数据，不推测不存在的业务内容；红灯代表模块尚无数据。" />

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
import { computed, onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconRefresh as Refresh, IconWand as Wand, IconCopy as Copy } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { usePipelineStore } from "@/stores/pipeline";
import { businessModules, addBusinessRecord, readAllBusinessRecords, readBusinessRecords, type BusinessModuleKey, type BusinessRecord } from "@/lib/businessRecords";
import { requestAgentText, copyText } from "@/lib/agentText";

type Level = "green" | "yellow" | "red" | "empty";

interface AuditRow {
  key: BusinessModuleKey;
  label: string;
  count: number;
  level: Level;
  detail: string;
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

const workspace = useWorkspaceStore();
const pipeline = usePipelineStore();
const loading = ref(false);
const reporting = ref(false);
const records = ref<Partial<Record<BusinessModuleKey, BusinessRecord[]>>>({});
const reportText = ref("");
const history = ref<BusinessRecord[]>([]);

const rows = computed<AuditRow[]>(() => auditTargets.map(key => {
  const list = records.value[key] ?? [];
  const risky = list.filter(record => riskyStatuses.some(status => record.status.toLowerCase().includes(status)));
  const level: Level = list.length === 0 ? "empty" : risky.length ? "yellow" : "green";
  const detail = list.length === 0
    ? "尚未登记业务数据"
    : risky.length
      ? `${risky.length} 条记录处于待处理/风险状态`
      : `${list.length} 条记录均无风险状态`;
  return { key, label: businessModules[key], count: list.length, level, detail };
}));

const summary = computed(() => ({
  red: rows.value.filter(row => row.level === "red").length,
  yellow: rows.value.filter(row => row.level === "yellow").length,
  empty: rows.value.filter(row => row.level === "empty").length,
  green: rows.value.filter(row => row.level === "green").length,
}));

const score = computed(() => {
  const raw = 100 - summary.value.yellow * 5 - summary.value.empty * 1.5 - summary.value.red * 15;
  return Math.max(0, Math.min(100, Math.round(raw)));
});

const scoreLevel = computed(() => score.value >= 85 ? "green" : score.value >= 60 ? "yellow" : "red");

function tagType(level: Level) {
  if (level === "green") return "success";
  if (level === "yellow") return "warning";
  if (level === "red") return "danger";
  return "info";
}

function levelText(level: Level) {
  return level === "green" ? "健康" : level === "yellow" ? "待处理" : level === "red" ? "红灯" : "空";
}

function formatTime(value: number) {
  return value ? new Date(value).toLocaleString() : "时间未知";
}

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  loading.value = true;
  try {
    records.value = await readAllBusinessRecords(directory);
    history.value = (await readBusinessRecords(directory, "inspect")).slice(-5).reverse();
    await pipeline.loadFromWorkspace();
  } catch (error) {
    ElMessage.error(`体检扫描失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    loading.value = false;
  }
}

function buildReportPrompt() {
  const lines = rows.value.map(row => `${row.label}：${row.count} 条，${levelText(row.level)}，${row.detail}`);
  const pipelineText = Object.values(pipeline.steps).map(step => `${step.key}:${step.status}`).join("，");
  return [
    "你是漫剧制片工作台的质检负责人，请基于以下真实扫描结果写一份体检报告。",
    `综合健康分：${score.value}。红灯 ${summary.value.red}，黄灯 ${summary.value.yellow}，空模块 ${summary.value.empty}。`,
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
  reporting.value = true;
  reportText.value = "";
  try {
    reportText.value = await requestAgentText(buildReportPrompt(), { onDelta: delta => { reportText.value += delta; } });
    await addBusinessRecord(directory, "inspect", {
      title: `体检报告 ${new Date().toLocaleDateString()}`,
      status: "done",
      fields: { report: reportText.value, score: score.value, summary: summary.value },
    });
    await reload();
    reportText.value = String((await readBusinessRecords(directory, "inspect")).slice(-1)[0]?.fields.report ?? reportText.value);
    ElMessage.success("体检报告已生成并归档");
  } catch (error) {
    ElMessage.error(`AI 体检失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    reporting.value = false;
  }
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
