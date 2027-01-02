<template>
  <div class="reviewPanel">
    <header class="rvHeader">
      <div>
        <h2 class="rvTitle">专业审查</h2>
        <p class="rvSubtitle">编剧 / 剧评 / 节奏导演 / 连续性 / 平台适配，5 视角并行审查</p>
      </div>
      <div class="rvActions">
        <el-button size="small" :icon="FolderOpened" :disabled="!issues.length" @click="saveReport">保存审查报告</el-button>
        <el-button size="small" type="primary" :icon="Wand" :loading="running" @click="runReview">开始审查</el-button>
        <el-button v-if="running" size="small" type="danger" @click="stop">停止</el-button>
      </div>
    </header>

    <section class="rvSection">
      <div class="sectionHeader">
        <h3>审查内容</h3>
        <el-radio-group v-model="sourceMode" size="small">
          <el-radio-button value="pipeline">流水线产物</el-radio-button>
          <el-radio-button value="manual">手动输入</el-radio-button>
        </el-radio-group>
      </div>
      <el-select v-if="sourceMode === 'pipeline'" v-model="sourceStep" size="small" class="stepSelect" aria-label="选择流水线步骤">
        <el-option v-for="step in stepOptions" :key="step.key" :label="step.label" :value="step.key" />
      </el-select>
      <el-input
        v-if="sourceMode === 'manual'"
        v-model="manualText"
        type="textarea"
        :rows="6"
        resize="vertical"
        placeholder="粘贴剧本、分镜或成片文案"
      />
      <pre v-else class="sourcePreview">{{ sourceText.slice(0, 600) || "该步骤尚无产物，请先在流水线生成" }}{{ sourceText.length > 600 ? "\n…" : "" }}</pre>
    </section>

    <div v-if="perspectiveRuns.length" class="perspectiveGrid">
      <div v-for="run in perspectiveRuns" :key="run.key" class="perspectiveCard" :class="run.status">
        <span class="perspectiveName">{{ run.label }}</span>
        <span class="perspectiveStatus">{{ statusText(run.status) }}</span>
        <span v-if="run.error" class="perspectiveError">{{ run.error }}</span>
      </div>
    </div>

    <section v-if="issues.length" class="rvSection">
      <div class="sectionHeader">
        <h3>问题清单</h3>
        <div class="issueStats">
          <el-tag size="small" type="danger">严重 {{ severityCount["严重"] ?? 0 }}</el-tag>
          <el-tag size="small" type="warning">建议 {{ severityCount["建议"] ?? 0 }}</el-tag>
          <el-tag size="small" type="info">可选 {{ severityCount["可选"] ?? 0 }}</el-tag>
          <el-tag size="small" type="danger" effect="plain">共识 {{ consensusCount }}</el-tag>
        </div>
      </div>
      <el-table :data="issues" size="small" border class="issueTable" :row-class-name="rowClassName">
        <el-table-column label="严重度" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="severityTag(row.severity)">{{ row.severity }}</el-tag>
            <el-tag v-if="row.consensus" size="small" type="danger" effect="plain" class="consensusTag">共识</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="perspective" label="视角" width="100" />
        <el-table-column label="镜号" width="80">
          <template #default="{ row }">{{ row.shotNo ? `第${row.shotNo}镜` : "全局" }}</template>
        </el-table-column>
        <el-table-column prop="text" label="问题" min-width="260" show-overflow-tooltip />
        <el-table-column label="处理" width="150">
          <template #default="{ row }">
            <el-button size="small" text type="primary" :disabled="handledKeys.includes(row.key)" @click="markHandled(row.key)">已处理</el-button>
            <el-button size="small" text :disabled="ignoredKeys.includes(row.key)" @click="markIgnored(row.key)">忽略</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconWand as Wand, IconFolderOpen as FolderOpened } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { usePipelineStore, type PipelineStepKey } from "@/stores/pipeline";
import { requestAgentText } from "@/lib/agentText";
import { addBusinessRecord } from "@/lib/businessRecords";

type Severity = "严重" | "建议" | "可选";

interface ReviewIssue {
  key: string;
  perspective: string;
  severity: Severity;
  shotNo?: number;
  text: string;
  consensus: boolean;
}

interface PerspectiveRun {
  key: string;
  label: string;
  status: "idle" | "running" | "done" | "error";
  error?: string;
}

const perspectives = [
  { key: "writer", label: "编剧", focus: "故事结构、人物动机、情节逻辑、伏笔回收" },
  { key: "critic", label: "剧评", focus: "主题表达、情感共鸣、价值观导向、观众接受度" },
  { key: "rhythm", label: "节奏导演", focus: "镜头节奏、情绪曲线、高潮分布、前 3 秒钩子" },
  { key: "continuity", label: "连续性", focus: "场景/角色/道具一致性、时间线矛盾、穿帮" },
  { key: "platform", label: "平台适配", focus: "平台规则、AI 标识、审核风险、违禁内容" },
];

const stepOptions: { key: PipelineStepKey; label: string }[] = [
  { key: "concept", label: "创意立项" },
  { key: "script", label: "剧本大纲" },
  { key: "storyboard", label: "分镜脚本" },
  { key: "packaging", label: "成片包装" },
  { key: "distribution", label: "发行运营" },
];

const workspace = useWorkspaceStore();
const pipeline = usePipelineStore();
const sourceMode = ref<"pipeline" | "manual">("pipeline");
const sourceStep = ref<PipelineStepKey>("script");
const manualText = ref("");
const issues = ref<ReviewIssue[]>([]);
const handledKeys = ref<string[]>([]);
const ignoredKeys = ref<string[]>([]);
const running = ref(false);
const perspectiveRuns = ref<PerspectiveRun[]>([]);
let controllers: AbortController[] = [];

const sourceText = computed(() => {
  if (sourceMode.value === "manual") return manualText.value;
  return pipeline.artifacts[sourceStep.value]?.text ?? "";
});

const severityCount = computed(() => {
  const count: Record<string, number> = {};
  for (const issue of issues.value) count[issue.severity] = (count[issue.severity] ?? 0) + 1;
  return count;
});

const consensusCount = computed(() => issues.value.filter(issue => issue.consensus).length);

function statusText(status: PerspectiveRun["status"]) {
  return status === "running" ? "审查中" : status === "done" ? "完成" : status === "error" ? "失败" : "待命";
}

function severityTag(severity: Severity) {
  return severity === "严重" ? "danger" : severity === "建议" ? "warning" : "info";
}

function rowClassName({ row }: { row: ReviewIssue }) {
  if (handledKeys.value.includes(row.key)) return "handledRow";
  if (ignoredKeys.value.includes(row.key)) return "ignoredRow";
  return "";
}

function parseIssues(text: string, perspective: string): ReviewIssue[] {
  const result: ReviewIssue[] = [];
  for (const line of text.split(/\r?\n/)) {
    const matched = line.match(/【(严重|建议|可选)】\s*(?:第\s*(\d+)\s*镜)?[：:]?\s*(.+)/);
    if (!matched) continue;
    result.push({
      key: `${perspective}:${result.length}`,
      perspective,
      severity: matched[1] as Severity,
      shotNo: matched[2] ? Number(matched[2]) : undefined,
      text: matched[3]!.trim(),
      consensus: false,
    });
  }
  return result;
}

/** 同镜号 + 同句前缀（前 20 字）被 ≥2 个视角提出时，强制升级为「严重」共识问题 */
function markConsensus(list: ReviewIssue[]) {
  const groups = new Map<string, ReviewIssue[]>();
  for (const issue of list) {
    const groupKey = `${issue.shotNo ?? 0}|${issue.text.slice(0, 20)}`;
    const group = groups.get(groupKey) ?? [];
    group.push(issue);
    groups.set(groupKey, group);
  }
  for (const group of groups.values()) {
    if (new Set(group.map(item => item.perspective)).size < 2) continue;
    for (const issue of group) {
      issue.severity = "严重";
      issue.consensus = true;
    }
  }
}

function buildPrompt(perspective: typeof perspectives[number], content: string) {
  return [
    `你是漫剧审查专家，本次以「${perspective.label}」视角审查，只关注：${perspective.focus}。`,
    `审查内容：${content.slice(0, 8000)}`,
    "输出要求：",
    "1. 逐行列出问题，格式严格为：【严重】第N镜：问题描述 或 【建议】：问题描述（无镜号时省略镜号）。",
    "2. 严重度只能用 严重/建议/可选；镜号用「第N镜」；没有问题就输出「无问题」。",
    "3. 最多 8 条，每条一句话，只输出问题行，不要总结或解释。",
  ].join("\n");
}

async function runReview() {
  const content = sourceText.value.trim();
  if (!content) { ElMessage.warning("请先提供审查内容"); return; }
  running.value = true;
  issues.value = [];
  handledKeys.value = [];
  ignoredKeys.value = [];
  perspectiveRuns.value = perspectives.map(item => ({ key: item.key, label: item.label, status: "running" }));
  controllers = perspectives.map(() => new AbortController());
  const collected: ReviewIssue[] = [];

  await Promise.allSettled(perspectives.map(async (perspective, index) => {
    const run = perspectiveRuns.value[index]!;
    try {
      const text = await requestAgentText(buildPrompt(perspective, content), { signal: controllers[index]!.signal });
      collected.push(...parseIssues(text, perspective.label));
      run.status = "done";
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") { run.status = "idle"; return; }
      run.status = "error";
      run.error = error instanceof Error ? error.message : String(error);
    }
  }));

  markConsensus(collected);
  const severityOrder: Record<Severity, number> = { 严重: 0, 建议: 1, 可选: 2 };
  issues.value = collected.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity] || (a.shotNo ?? 0) - (b.shotNo ?? 0));
  running.value = false;
  controllers = [];
  const failed = perspectiveRuns.value.filter(run => run.status === "error").length;
  if (failed) ElMessage.warning(`${failed} 个视角审查失败，已保留其余视角结果`);
  else if (!issues.value.length) ElMessage.success("5 个视角均未发现问题");
}

function stop() {
  for (const controller of controllers) controller.abort();
  running.value = false;
  controllers = [];
}

function markHandled(key: string) {
  handledKeys.value = [...handledKeys.value, key];
}

function markIgnored(key: string) {
  ignoredKeys.value = [...ignoredKeys.value, key];
}

async function saveReport() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  try {
    await addBusinessRecord(directory, "review", {
      title: `专业审查 ${new Date().toLocaleString()}`,
      status: "done",
      fields: {
        source: sourceMode.value === "manual" ? "手动输入" : sourceStep.value,
        issues: issues.value,
        handled: handledKeys.value,
        ignored: ignoredKeys.value,
        summary: { ...severityCount.value, consensus: consensusCount.value },
      },
    });
    ElMessage.success("审查报告已保存到 business/review.json");
  } catch (error) {
    ElMessage.error(`保存失败：${error instanceof Error ? error.message : String(error)}`);
  }
}
</script>

<style scoped lang="scss">
.reviewPanel {
  height: 100%;
  overflow: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.rvHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;

  .rvTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .rvSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
  .rvActions { display: flex; gap: 8px; flex-wrap: wrap; }
}

.rvSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;

  .sectionHeader {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    h3 { margin: 0; font-size: 14px; }
  }
}

.stepSelect { width: 180px; }

.sourcePreview {
  margin: 0;
  max-height: 160px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: inherit;
  font-size: 12px;
  color: var(--el-text-color-secondary);
  background: var(--el-fill-color-light);
  border-radius: 8px;
  padding: 8px 10px;
}

.perspectiveGrid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 8px;

  .perspectiveCard {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 10px 12px;
    border-radius: 8px;
    border: 1px solid var(--el-border-color-light);

    &.running { border-color: var(--el-color-primary); }
    &.done { border-color: var(--el-color-success); background: var(--el-color-success-light-9); }
    &.error { border-color: var(--el-color-danger); }

    .perspectiveName { font-size: 13px; font-weight: 600; }
    .perspectiveStatus { font-size: 12px; color: var(--el-text-color-secondary); }
    .perspectiveError { font-size: 11px; color: var(--el-color-danger); }
  }
}

.issueStats { display: flex; gap: 8px; flex-wrap: wrap; }
.issueTable { width: 100%; }
.consensusTag { margin-left: 4px; }

:deep(.handledRow) { opacity: 0.55; }
:deep(.ignoredRow) { opacity: 0.35; text-decoration: line-through; }
</style>
