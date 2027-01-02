<template>
  <div class="consumptionPanel">
    <div class="panelHeader">
      <h3>内容消费</h3>
      <div class="headerActions">
        <el-upload accept=".json,.csv" :show-file-list="false" :before-upload="handleImport">
          <el-button size="small" :icon="Upload" :loading="importing">导入 CSV/JSON</el-button>
        </el-upload>
        <el-button size="small" :icon="Refresh" :loading="loading" @click="reload">刷新</el-button>
      </div>
    </div>

    <div v-if="missing.length" class="emptyBox">
      <p>还没有可用的消费数据。</p>
      <ul>
        <li>原因：{{ missing.includes("no-consumption-file") ? "尚未导入消费记录" : "当前筛选条件下没有记录" }}</li>
        <li>格式：每行包含 platform、projectId、episodeId、windowStart、windowEnd、views、completedViews、totalWatchSeconds、interactions、collectedAt。</li>
        <li>示例：{ "platform": "douyin", "projectId": "p", "episodeId": "e", "source": "manual", "windowStart": 0, "windowEnd": 86400000, "views": 1000, "completedViews": 400, "totalWatchSeconds": 90000, "interactions": { "likes": 30, "comments": 5, "shares": 2 }, "collectedAt": 86400001 }</li>
      </ul>
    </div>

    <div class="metricGrid">
      <div v-for="metric in metrics" :key="metric.metricId" class="metricCard">
        <span class="metricLabel">{{ metric.label }}</span>
        <strong class="metricValue">{{ displayMetric(metric) }}</strong>
        <span class="metricMeta">{{ sourceText(metric.sourceKind) }}</span>
      </div>
    </div>

    <el-table v-if="records.length" :data="records" size="small" border>
      <el-table-column prop="platform" label="平台" width="110" />
      <el-table-column prop="episodeId" label="单集" min-width="140" show-overflow-tooltip />
      <el-table-column prop="views" label="播放" width="100" />
      <el-table-column prop="completedViews" label="完播" width="100" />
      <el-table-column label="来源" width="90">
        <template #default="{ row }">{{ sourceText(row.source === "platform" ? "real" : row.source === "manual" ? "manual" : "manual") }}</template>
      </el-table-column>
      <el-table-column label="台账关联" width="100">
        <template #default="{ row }">{{ row.linked ? "已关联" : "未关联" }}</template>
      </el-table-column>
      <el-table-column label="采集时间" width="170">
        <template #default="{ row }">{{ new Date(row.collectedAt).toLocaleString() }}</template>
      </el-table-column>
    </el-table>

    <p class="sampleSize">样本量：{{ sampleSize }} 条；来源：{{ sourcesText }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconUpload as Upload, IconRefresh as Refresh } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { importConsumption, listConsumption, type ConsumptionListResult } from "@/lib/consumption";

interface MetricLike {
  metricId: string;
  label: string;
  value: number | null;
  unit: string;
  sourceKind: string;
}

const workspace = useWorkspaceStore();
const directory = computed(() => workspace.project?.directory);
const loading = ref(false);
const importing = ref(false);
const records = ref<Record<string, unknown>[]>([]);
const metrics = ref<MetricLike[]>([]);
const missing = ref<string[]>([]);
const sources = ref<string[]>([]);
const sampleSize = ref(0);

const sourcesText = computed(() => sources.value.length ? sources.value.map(sourceText).join("、") : "—");

function sourceText(kind: string) {
  if (kind === "real" || kind === "platform") return "平台";
  if (kind === "estimate") return "估算";
  if (kind === "missing") return "缺失";
  return "手工/文件";
}

function displayMetric(metric: MetricLike) {
  if (metric.value === null) return "—（缺失）";
  return `${Number(metric.value.toFixed(2))}${metric.unit}`;
}

async function reload() {
  const dir = directory.value;
  if (!dir) return;
  loading.value = true;
  try {
    const result = await listConsumption({ directory: dir });
    applyResult(result);
  } catch (error) {
    ElMessage.error(`读取消费数据失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    loading.value = false;
  }
}

function applyResult(result: ConsumptionListResult) {
  records.value = result.records as unknown as Record<string, unknown>[];
  metrics.value = (result.metrics as MetricLike[]) ?? [];
  missing.value = result.missing ?? [];
  sources.value = result.sources ?? [];
  sampleSize.value = result.sampleSize ?? 0;
}

function parseRows(text: string): Record<string, unknown>[] {
  const trimmed = text.trim();
  if (trimmed.startsWith("[")) return JSON.parse(trimmed) as Record<string, unknown>[];
  if (trimmed.startsWith("{")) {
    const parsed = JSON.parse(trimmed) as { rows?: Record<string, unknown>[] };
    return Array.isArray(parsed.rows) ? parsed.rows : [parsed as Record<string, unknown>];
  }
  const [headerLine, ...lines] = trimmed.split(/\r?\n/).filter(Boolean);
  const headers = headerLine.split(",").map(item => item.trim());
  return lines.map(line => {
    const values = line.split(",");
    return Object.fromEntries(headers.map((key, index) => [key, values[index]?.trim()]));
  });
}

async function handleImport(file: File) {
  const dir = directory.value;
  if (!dir) {
    ElMessage.warning("请先选择工作目录");
    return false;
  }
  importing.value = true;
  try {
    const rows = parseRows(await file.text());
    const result = await importConsumption({
      directory: dir,
      projectRef: workspace.project?.name ?? "未命名项目",
      source: file.name.endsWith(".json") ? "file" : "file",
      rows,
    });
    ElMessage.success(`已导入：新增 ${result.committed} 条，更新 ${result.updated} 条`);
    await reload();
  } catch (error) {
    ElMessage.error(`导入失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    importing.value = false;
  }
  return false;
}

onMounted(reload);
</script>

<style scoped lang="scss">
.consumptionPanel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px 0;
}

.panelHeader {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;

  h3 { margin: 0; font-size: 15px; }
  .headerActions { display: flex; gap: 8px; }
}

.emptyBox {
  padding: 12px;
  border: 1px dashed var(--el-border-color);
  border-radius: 8px;
  font-size: 12px;
  color: var(--el-text-color-secondary);

  p { margin: 0 0 6px; font-weight: 600; }
  ul { margin: 0; padding-left: 18px; line-height: 1.8; }
}

.metricGrid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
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
  .metricMeta { font-size: 11px; color: var(--el-text-color-secondary); }
}

.sampleSize { margin: 0; font-size: 12px; color: var(--el-text-color-secondary); }
</style>