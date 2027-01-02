<template>
  <div class="insightPanel">
    <header class="panelHeader">
      <div>
        <h3>智能驾驶舱</h3>
        <span class="panelHint">反馈快照由服务端生成，指标可复算</span>
      </div>
      <div class="headerActions">
        <span v-if="snapshot" class="generatedAt">{{ translate("上次生成") }}：{{ formatTime(snapshot.generatedAt) }}</span>
        <el-button size="small" :loading="advisorLoading" @click="loadAdvice">诊断</el-button>
        <el-button size="small" :loading="refreshing" @click="refresh">{{ translate("刷新") }}</el-button>
      </div>
    </header>

    <el-alert v-if="error" type="warning" :closable="false" show-icon :title="error" />

    <section v-if="missingSources.length" class="missingBox">
      <p>{{ translate("数据源未接入") }}：{{ missingSources.map(sourceName).join("、") }}</p>
      <p class="missingHint">{{ translate("接入条件：在对应面板导入或登记数据后点击「刷新」。") }}</p>
    </section>

    <template v-if="snapshot">
      <section v-for="group in groups" :key="group.title" class="metricSection">
        <h4>{{ group.title }}</h4>
        <div class="metricGrid">
          <div v-for="metric in group.metrics" :key="metric.metricId" class="metricCard">
            <span class="metricLabel">{{ metric.label }}</span>
            <strong class="metricValue">{{ displayMetric(metric) }}</strong>
            <span class="metricMeta">{{ sourceLabel(metric.sourceKind) }} · {{ metric.formula }} · {{ translate("样本") }} {{ metric.sampleSize }}</span>
          </div>
        </div>
      </section>
      <section class="metricSection">
        <h4>{{ translate("发布状态") }}</h4>
        <div class="metricGrid">
          <div class="metricCard">
            <span class="metricLabel">{{ translate("已上线") }}</span>
            <strong class="metricValue">{{ snapshot.publishStatus.online }}</strong>
          </div>
          <div class="metricCard">
            <span class="metricLabel">{{ translate("已归档") }}</span>
            <strong class="metricValue">{{ snapshot.publishStatus.filed }}</strong>
          </div>
          <div class="metricCard">
            <span class="metricLabel">{{ translate("草稿") }}</span>
            <strong class="metricValue">{{ snapshot.publishStatus.draft }}</strong>
          </div>
        </div>
      </section>
    </template>

    <section class="adviceSection">
      <div class="adviceHeader">
        <div>
          <h4>下一集优化建议</h4>
          <span class="adviceHint">按本项目分集中位数与留存断点复算，仅作改稿参考，不代表行业标准</span>
        </div>
        <el-button v-if="adviceReport && adviceReport.adviceCount" size="small" :icon="Copy" @click="copyAdvice">复制建议</el-button>
      </div>
      <el-alert v-if="advisorError" type="info" :closable="false" :title="advisorError" />
      <div v-else-if="advisorLoading" class="panelLoading">正在分析分集消费数据…</div>
      <template v-else-if="adviceReport">
        <p v-if="!adviceReport.episodes.length" class="adviceEmpty">暂无可用消费记录。到「运营增长 → 内容消费」导入数据后即可生成诊断。</p>
        <template v-else>
          <p class="adviceSummary">
            已分析 {{ adviceReport.episodes.length }} 集 / {{ adviceReport.totalViews.toLocaleString() }} 次播放，
            生成 {{ adviceReport.adviceCount }} 条建议<span v-if="adviceReport.skippedRecords">；跳过 {{ adviceReport.skippedRecords }} 条字段不完整记录</span>。
          </p>
          <div v-if="visibleAdvices.length" class="adviceList">
            <article v-for="advice in visibleAdvices" :key="advice.id" class="adviceCard" :class="advice.severity">
              <div class="adviceTitleRow">
                <strong>{{ advice.episodeId }} · {{ advice.title }}</strong>
                <el-tag size="small" :type="advice.severity === 'warning' ? 'warning' : 'info'" effect="plain">
                  {{ adviceKindText[advice.kind] }}
                </el-tag>
              </div>
              <p class="adviceEvidence">{{ advice.evidence }}</p>
              <p class="adviceAction">建议：{{ advice.action }}</p>
            </article>
          </div>
          <p v-else class="adviceEmpty">当前数据未触发完播、互动或留存预警；可继续积累数据，不建议仅凭少量样本改稿。</p>
          <details class="episodeDetails">
            <summary>查看分集指标</summary>
            <el-table :data="adviceReport.episodes" size="small" border>
              <el-table-column prop="episodeId" label="单集" min-width="140" show-overflow-tooltip />
              <el-table-column prop="views" label="播放" width="100" />
              <el-table-column label="完播率" width="100">
                <template #default="{ row }">{{ row.completionRate === null ? "缺失" : `${row.completionRate.toFixed(1)}%` }}</template>
              </el-table-column>
              <el-table-column label="互动率" width="100">
                <template #default="{ row }">{{ row.interactionRate === null ? "缺失" : `${row.interactionRate.toFixed(1)}%` }}</template>
              </el-table-column>
              <el-table-column label="样本可信度" width="110">
                <template #default="{ row }">{{ confidenceText[row.dataSufficiency as DataSufficiency] }}</template>
              </el-table-column>
            </el-table>
          </details>
        </template>
      </template>
    </section>

    <div v-if="!snapshot && !loading" class="emptyBox">
      <p>尚未生成反馈快照。</p>
      <p>接入条件：至少在一个数据源产生记录后点击「刷新」；刷新不会补 0 或伪造指标。</p>
      <el-button size="small" type="primary" :loading="refreshing" @click="refresh">生成快照</el-button>
    </div>
    <div v-if="!snapshot && loading" class="panelLoading">正在读取快照…</div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { IconCopy as Copy } from "@tabler/icons-vue";
import { formatTime } from "@toonflow/contracts";
import { translate } from "@toonflow/i18n/vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { getFeedbackSnapshot, refreshFeedback, type FeedbackMetric, type FeedbackSnapshot } from "@/lib/feedback";
import { listConsumption, type ConsumptionRecord } from "@/lib/consumption";
import { buildFeedbackAdvice, type AdviceKind, type DataSufficiency, type FeedbackAdviceReport } from "@/lib/feedbackAdvisor";
import { copyText } from "@/lib/agentText";

const workspace = useWorkspaceStore();
const snapshot = ref<FeedbackSnapshot | null>(null);
const loading = ref(false);
const refreshing = ref(false);
const error = ref("");
const missingSources = ref<string[]>([]);
const adviceReport = ref<FeedbackAdviceReport | null>(null);
const advisorLoading = ref(false);
const advisorError = ref("");
const adviceKindText: Record<AdviceKind, string> = { retention: "留存", completion: "完播", interaction: "互动" };
const confidenceText: Record<DataSufficiency, string> = { low: "低（<100 播放）", medium: "中（100–999）", high: "较高（≥1000）" };

const visibleAdvices = computed(() => adviceReport.value?.episodes
  .flatMap(episode => episode.advices)
  .slice(0, 20) ?? []);

const groups = computed(() => snapshot.value ? [
  { title: translate("消费表现"), metrics: snapshot.value.consumption },
  { title: translate("经营表现"), metrics: snapshot.value.business },
  { title: translate("受众与运营"), metrics: [...snapshot.value.audience, ...snapshot.value.ops] },
] : []);

function displayMetric(metric: FeedbackMetric) {
  if (metric.value === null) return "—（缺失）";
  const rounded = Math.round(metric.value * 100) / 100;
  return `${rounded}${metric.unit}`;
}

function sourceLabel(kind: string) {
  if (kind === "real") return "真实";
  if (kind === "estimate") return "估算";
  if (kind === "missing") return "缺失";
  return "手工/文件";
}

function sourceName(key: string) {
  const names: Record<string, string> = {
    consumption: "内容消费", biz: "经营数据", fans: "粉丝互动",
    accountMatrix: "账号矩阵", schedule: "档期排播", publishLedger: "发布台账",
  };
  return names[key] ?? key;
}

async function load() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  loading.value = true;
  error.value = "";
  try {
    const result = await getFeedbackSnapshot(directory);
    snapshot.value = result.snapshot;
    missingSources.value = result.missing.includes("not-generated") ? [] : (result.snapshot?.missingSources ?? []);
  } catch (cause) {
    error.value = cause instanceof Error ? `读取反馈快照失败：${cause.message}` : "读取反馈快照失败";
  } finally {
    loading.value = false;
  }
}

async function loadAdvice() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  advisorLoading.value = true;
  advisorError.value = "";
  try {
    const result = await listConsumption({ directory });
    adviceReport.value = buildFeedbackAdvice(result.records as ConsumptionRecord[]);
  } catch (cause) {
    // ACT: 诊断是附加能力，失败只影响本区块，不阻断反馈快照与指标展示。
    adviceReport.value = null;
    advisorError.value = `消费诊断暂不可用：${cause instanceof Error ? cause.message : String(cause)}`;
  } finally {
    advisorLoading.value = false;
  }
}

async function copyAdvice() {
  const report = adviceReport.value;
  if (!report) return;
  const lines = ["# 下一集优化建议", ""];
  for (const advice of report.episodes.flatMap(episode => episode.advices)) {
    lines.push(`## ${advice.episodeId} · ${advice.title}`, advice.evidence, `建议：${advice.action}`, "");
  }
  await copyText(lines.join("\n"));
  ElMessage.success(translate("建议已复制"));
}

async function refresh() {
  const project = workspace.project;
  if (!project?.directory) { ElMessage.warning(translate("请先选择工作目录")); return; }
  refreshing.value = true;
  error.value = "";
  try {
    const result = await refreshFeedback(project.directory, project.name);
    snapshot.value = result.snapshot;
    missingSources.value = result.snapshot.missingSources;
    await loadAdvice();
    ElMessage.success(translate("反馈快照已刷新"));
  } catch (cause) {
    error.value = cause instanceof Error ? `刷新反馈快照失败：${cause.message}` : "刷新反馈快照失败";
  } finally {
    refreshing.value = false;
  }
}

watch(() => workspace.project?.directory, directory => {
  if (!directory) return;
  void load();
  void loadAdvice();
}, { immediate: true });
</script>

<style scoped lang="scss">
.insightPanel {
  display: grid;
  gap: 12px;
  height: 100%;
  padding: 12px 16px;
  overflow: auto;

  .panelHeader {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;

    h3 { margin: 0; font-size: 15px; }
    .panelHint { color: var(--el-text-color-secondary); font-size: 12px; }
  }

  .headerActions {
    display: flex;
    align-items: center;
    gap: 8px;
    .generatedAt { font-size: 12px; color: var(--el-text-color-secondary); }
  }

  .missingBox {
    padding: 10px 12px;
    border: 1px dashed var(--el-border-color);
    border-radius: 8px;
    font-size: 12px;
    color: var(--el-text-color-secondary);

    p { margin: 0 0 4px; }
    .missingHint { color: var(--el-text-color-placeholder); }
  }

  .metricSection {
    h4 { margin: 0 0 8px; font-size: 13px; }
  }

  .metricGrid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    gap: 12px;
  }

  .metricCard {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 12px;
    border: 1px solid var(--el-border-color-light);
    border-radius: 8px;

    .metricLabel { font-size: 12px; color: var(--el-text-color-secondary); }
    .metricValue { font-size: 18px; }
    .metricMeta { font-size: 11px; color: var(--el-text-color-placeholder); }
  }

  .emptyBox {
    padding: 16px;
    border: 1px dashed var(--el-border-color);
    border-radius: 8px;
    font-size: 13px;
    color: var(--el-text-color-secondary);

    p { margin: 0 0 6px; }
  }

  .panelLoading { color: var(--el-text-color-secondary); font-size: 13px; }

  .adviceSection {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px;
    border: 1px solid var(--el-border-color-light);
    border-radius: 8px;

    h4 { margin: 0; font-size: 13px; }
  }

  .adviceHeader {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
  }

  .adviceHint { display: block; margin-top: 4px; font-size: 11px; color: var(--el-text-color-placeholder); }
  .adviceSummary { margin: 0; font-size: 12px; color: var(--el-text-color-secondary); }
  .adviceEmpty { margin: 0; padding: 10px; border-radius: 6px; background: var(--el-fill-color-light); font-size: 12px; color: var(--el-text-color-secondary); }
  .adviceList { display: flex; flex-direction: column; gap: 8px; }

  .adviceCard {
    padding: 10px;
    border-left: 3px solid var(--el-color-info);
    border-radius: 6px;
    background: var(--el-fill-color-light);

    &.warning { border-left-color: var(--el-color-warning); }
    .adviceTitleRow { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 13px; }
    .adviceEvidence { margin: 6px 0 4px; font-size: 12px; color: var(--el-text-color-secondary); }
    .adviceAction { margin: 0; font-size: 12px; line-height: 1.6; }
  }

  .episodeDetails {
    summary { cursor: pointer; font-size: 12px; color: var(--el-color-primary); }
  }
}
</style>