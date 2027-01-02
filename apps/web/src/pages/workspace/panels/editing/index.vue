<template>
  <div class="editingPanel">
    <header class="edHeader">
      <div>
        <h2 class="edTitle">剪辑审查</h2>
        <p class="edSubtitle">镜头衔接 · 转场逻辑 · 整体节奏 · 任一 red 则 red · 修改清单按优先级排列</p>
      </div>
      <el-button size="small" :icon="Refresh" :loading="loading" @click="reload">刷新记录</el-button>
    </header>

    <section class="edSection">
      <div class="edFormRow">
        <el-input v-model="reviewTitle" size="small" placeholder="项目 / 片段名称（可选）" class="edTitleInput" />
        <el-button size="small" type="primary" :loading="reviewing" :disabled="!content.trim()" @click="runReview">AI 审查</el-button>
        <el-button v-if="reviewing" size="small" type="danger" @click="stop">停止</el-button>
      </div>
      <el-input
        v-model="content"
        type="textarea"
        :rows="6"
        resize="vertical"
        placeholder="粘贴分镜表、镜头顺序、转场说明或剪辑方案，AI 将按三个维度审查并给出修改清单。" />
      <el-alert v-if="reviewError" type="error" :closable="false" showIcon :title="reviewError" />

      <div v-if="review" class="edResult">
        <div class="edResultHead">
          <h3>审查结果</h3>
          <el-tag size="small" :type="levelTagType(review.verdict)">{{ levelLabel(review.verdict) }}</el-tag>
        </div>
        <div class="edDimensions">
          <div v-for="dimension in review.dimensions" :key="dimension.key" class="edDimensionCard" :class="dimension.level">
            <div class="edDimensionHead">
              <span>{{ dimension.label }}</span>
              <el-tag size="small" :type="levelTagType(dimension.level)">{{ levelLabel(dimension.level) }}</el-tag>
            </div>
            <p>{{ dimension.note }}</p>
          </div>
        </div>
        <div class="edSuggestions">
          <div class="edSuggestionsHead">
            <h4>修改清单</h4>
            <span>按优先级排序，最多展示前 5 条（共 {{ review.suggestions.length }} 条）</span>
          </div>
          <el-table :data="topEditingSuggestions(review)" size="small" border emptyText="暂无修改建议">
            <el-table-column label="优先级" width="100">
              <template #default="{ row }">
                <el-tag size="small" :type="row.priority === 'high' ? 'danger' : row.priority === 'low' ? 'info' : 'warning'">{{ editingPriorityLabels[row.priority as EditingPriority] }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="issue" label="问题" minWidth="220" showOverflowTooltip />
            <el-table-column prop="action" label="修改动作" minWidth="260" showOverflowTooltip />
          </el-table>
        </div>
      </div>
    </section>

    <section class="edSection">
      <h3>审查记录</h3>
      <el-table :data="records" size="small" border emptyText="暂无剪辑审查记录">
        <el-table-column prop="title" label="片段" minWidth="180" showOverflowTooltip />
        <el-table-column label="结论" width="110">
          <template #default="{ row }">
            <el-tag size="small" :type="levelTagType(recordVerdict(row))">{{ levelLabel(recordVerdict(row)) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="建议数" width="90">
          <template #default="{ row }">{{ suggestionCount(row) }}</template>
        </el-table-column>
        <el-table-column label="时间" width="170">
          <template #default="{ row }">{{ new Date(row.updatedAt).toLocaleString() }}</template>
        </el-table-column>
        <el-table-column label="操作" width="90">
          <template #default="{ row }"><el-button size="small" text type="primary" @click="openDetail(row as BusinessRecord)">查看</el-button></template>
        </el-table-column>
      </el-table>
    </section>

    <el-dialog v-model="detailVisible" :title="detail?.title ?? '剪辑审查详情'" width="min(760px, calc(100vw - 32px))">
      <template v-if="detailReview">
        <div class="edDimensions">
          <div v-for="dimension in detailReview.dimensions" :key="dimension.key" class="edDimensionCard" :class="dimension.level">
            <div class="edDimensionHead">
              <span>{{ dimension.label }}</span>
              <el-tag size="small" :type="levelTagType(dimension.level)">{{ levelLabel(dimension.level) }}</el-tag>
            </div>
            <p>{{ dimension.note }}</p>
          </div>
        </div>
        <el-table :data="topEditingSuggestions(detailReview)" size="small" border emptyText="暂无修改建议" class="edDetailTable">
          <el-table-column label="优先级" width="100">
            <template #default="{ row }">
              <el-tag size="small" :type="row.priority === 'high' ? 'danger' : row.priority === 'low' ? 'info' : 'warning'">{{ editingPriorityLabels[row.priority as EditingPriority] }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="issue" label="问题" minWidth="220" showOverflowTooltip />
          <el-table-column prop="action" label="修改动作" minWidth="260" showOverflowTooltip />
        </el-table>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { IconRefresh as Refresh } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { requestAgentText } from "@/lib/agentText";
import { addBusinessRecord, readBusinessRecords, type BusinessRecord } from "@/lib/businessRecords";
import {
  buildEditingPrompt,
  combineEditingVerdict,
  editingPriorityLabels,
  levelLabel,
  levelTagType,
  parseEditingReview,
  topEditingSuggestions,
  type EditingDimension,
  type EditingLevel,
  type EditingPriority,
  type EditingReview,
  type EditingSuggestion,
} from "./editingLogic";

const workspace = useWorkspaceStore();
const reviewTitle = ref("");
const content = ref("");
const reviewing = ref(false);
const reviewError = ref("");
const review = ref<EditingReview>();
const records = ref<BusinessRecord[]>([]);
const loading = ref(false);
const detailVisible = ref(false);
const detail = ref<BusinessRecord>();
const detailReview = ref<EditingReview>();
let controller: AbortController | undefined;

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function normalizeReview(value: unknown): EditingReview {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    const rawDimensions = Array.isArray(record.dimensions) ? record.dimensions : [];
    const dimensions = (rawDimensions as EditingDimension[]).filter(item => item && typeof item === "object");
    const suggestions = Array.isArray(record.suggestions) ? record.suggestions as EditingSuggestion[] : [];
    if (dimensions.length) {
      return { dimensions, verdict: combineEditingVerdict(dimensions), suggestions };
    }
  }
  return { dimensions: [], verdict: "red", suggestions: [] };
}

function recordReview(record: BusinessRecord) {
  return normalizeReview(record.fields);
}

function recordVerdict(record: unknown) {
  return recordReview(record as BusinessRecord).verdict as EditingLevel;
}

function suggestionCount(record: unknown) {
  return recordReview(record as BusinessRecord).suggestions.length;
}

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) { records.value = []; return; }
  loading.value = true;
  try {
    const list = await readBusinessRecords(directory, "editing");
    if (workspace.project?.directory !== directory) return;
    records.value = list.slice().reverse();
  } catch (error) {
    ElMessage.error(`审查记录加载失败：${errorText(error)}`);
  } finally {
    loading.value = false;
  }
}

async function runReview() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  const text = content.value.trim();
  if (!text) { ElMessage.warning("请先填写待审查内容"); return; }
  reviewing.value = true;
  reviewError.value = "";
  review.value = undefined;
  controller = new AbortController();
  try {
    const raw = await requestAgentText(buildEditingPrompt(text), { signal: controller.signal });
    const result = parseEditingReview(raw);
    review.value = result;
    const title = reviewTitle.value.trim() || `剪辑审查 · ${new Date().toLocaleString()}`;
    try {
      await addBusinessRecord(directory, "editing", {
        title,
        status: "done",
        fields: {
          content: text,
          dimensions: result.dimensions,
          verdict: result.verdict,
          suggestions: result.suggestions,
        },
      });
      if (workspace.project?.directory === directory) await reload();
    } catch (error) {
      ElMessage.warning(`审查结果已生成，但保存失败：${errorText(error)}`);
    }
    ElMessage.success("剪辑审查已完成");
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") return;
    reviewError.value = `审查失败：${errorText(error)}`;
    ElMessage.error(reviewError.value);
  } finally {
    reviewing.value = false;
    controller = undefined;
  }
}

function stop() {
  controller?.abort();
  ElMessage.info("已停止生成");
}

function openDetail(record: BusinessRecord) {
  detail.value = record;
  detailReview.value = recordReview(record);
  detailVisible.value = true;
}

onMounted(reload);
watch(() => workspace.project?.directory, () => { void reload(); });
onBeforeUnmount(() => { controller?.abort(); });
</script>

<style scoped lang="scss">
.editingPanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;

  .edHeader {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;

    .edTitle { margin: 0; font-size: 18px; font-weight: 600; }
    .edSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
  }

  .edSection {
    border: 1px solid var(--el-border-color-light);
    border-radius: 10px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;

    h3 { margin: 0; font-size: 14px; }
  }

  .edFormRow {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;

    .edTitleInput { width: 260px; }
  }

  .edResult {
    border: 1px solid var(--el-border-color-light);
    border-radius: 8px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;

    .edResultHead {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;

      h3 { margin: 0; }
    }
  }

  .edDimensions {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
    gap: 10px;

    .edDimensionCard {
      border: 1px solid var(--el-border-color-light);
      border-radius: 8px;
      padding: 10px;

      &.green { border-color: var(--el-color-success); }
      &.yellow { border-color: var(--el-color-warning); }
      &.red { border-color: var(--el-color-danger); }

      .edDimensionHead {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-size: 13px;
        font-weight: 600;
      }

      p { margin: 6px 0 0; font-size: 12px; line-height: 1.6; color: var(--el-text-color-secondary); }
    }
  }

  .edSuggestions {
    display: flex;
    flex-direction: column;
    gap: 8px;

    .edSuggestionsHead {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px;

      h4 { margin: 0; font-size: 13px; }
      span { font-size: 12px; color: var(--el-text-color-secondary); }
    }
  }

  .edDetailTable { margin-top: 12px; }
}
</style>
