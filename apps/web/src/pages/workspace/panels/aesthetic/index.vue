<template>
  <div class="aestheticPanel">
    <header class="aeHeader">
      <div>
        <h2 class="aeTitle">美学评审</h2>
        <p class="aeSubtitle">12 条专家技能库 · 四维评分 0-100 · 默认阈值 70 · 低于阈值待优化并可人工覆盖</p>
      </div>
      <el-button size="small" :icon="Refresh" :loading="loading" @click="reload">刷新记录</el-button>
    </header>

    <section class="aeSection">
      <details class="aeSkills">
        <summary>查看 12 条专家技能库（构图 / 表演 / 动作编排 / 镜头语言）</summary>
        <div class="aeSkillGrid">
          <div v-for="skill in aestheticSkillLibrary" :key="skill.id" class="aeSkillItem">
            <el-tag size="small" type="info">{{ skill.categoryLabel }}</el-tag>
            <strong>{{ skill.name }}</strong>
            <span>{{ skill.description }}</span>
          </div>
        </div>
      </details>

      <div class="aeFormRow">
        <el-input v-model="reviewTitle" size="small" placeholder="项目 / 镜头名称（可选）" class="aeTitleInput" />
        <label class="aeThresholdField">
          <span>通过阈值</span>
          <el-input-number v-model="threshold" size="small" :min="1" :max="100" />
        </label>
        <el-button size="small" type="primary" :loading="reviewing" :disabled="!content.trim()" @click="runReview">AI 评审</el-button>
        <el-button v-if="reviewing" size="small" type="danger" @click="stop">停止</el-button>
      </div>
      <el-input
        v-model="content"
        type="textarea"
        :rows="6"
        resize="vertical"
        placeholder="粘贴待评审的分镜、画面描述或成片说明，AI 将结合专家技能库按四维评分并引用技能。" />
      <el-alert v-if="reviewError" type="error" :closable="false" showIcon :title="reviewError" />

      <div v-if="review" class="aeResult">
        <div class="aeResultHead">
          <h3>评审结果</h3>
          <el-tag size="small" :type="review.belowThreshold ? 'warning' : 'success'">
            {{ review.belowThreshold ? "待优化" : "达到阈值" }}（阈值 {{ review.threshold }}）
          </el-tag>
        </div>
        <div class="aeScores">
          <div v-for="key in aestheticDimensionOrder" :key="key" class="aeScoreCard" :class="scoreClass(review.scores[key], review.threshold)">
            <span class="aeScoreValue">{{ review.scores[key] }}</span>
            <span class="aeScoreLabel">{{ aestheticDimensionLabels[key] }}</span>
            <span class="aeScoreNote">{{ review.notes[key] || "未提供说明" }}</span>
          </div>
        </div>
        <div v-if="review.skillsUsed.length" class="aeSkillsUsed">
          <span>引用技能：</span>
          <el-tag v-for="skill in review.skillsUsed" :key="skill" size="small" type="primary">{{ skill }}</el-tag>
        </div>
        <div v-if="review.belowThreshold && savedRecord && !isOverridden(savedRecord.fields.overridden)" class="aeOverrideBox">
          <el-input v-model="overrideReason" size="small" placeholder="填写人工覆盖理由，确认后覆盖「待优化」结论" />
          <el-button size="small" type="warning" :loading="overriding" @click="applyOverride(savedRecord, overrideReason)">提交覆盖</el-button>
        </div>
        <el-alert v-if="savedRecord && isOverridden(savedRecord.fields.overridden)" type="success" :closable="false" showIcon :title="`已人工覆盖：${String(savedRecord.fields.overrideReason ?? '')}`" />
      </div>
    </section>

    <section class="aeSection">
      <h3>评审记录</h3>
      <el-table :data="records" size="small" border emptyText="暂无美学评审记录">
        <el-table-column prop="title" label="项目 / 镜头" minWidth="180" showOverflowTooltip />
        <el-table-column label="状态" width="120">
          <template #default="{ row }">
            <el-tag v-if="isOverridden(row.fields.overridden)" size="small" type="success">已覆盖</el-tag>
            <el-tag v-else-if="row.fields.belowThreshold" size="small" type="warning">待优化</el-tag>
            <el-tag v-else size="small" type="success">达到阈值</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="四维评分" minWidth="220">
          <template #default="{ row }">{{ scoreSummary(row as BusinessRecord) }}</template>
        </el-table-column>
        <el-table-column label="时间" width="170">
          <template #default="{ row }">{{ new Date(row.updatedAt).toLocaleString() }}</template>
        </el-table-column>
        <el-table-column label="操作" width="90">
          <template #default="{ row }"><el-button size="small" text type="primary" @click="openDetail(row as BusinessRecord)">查看</el-button></template>
        </el-table-column>
      </el-table>
    </section>

    <el-dialog v-model="detailVisible" :title="detail?.title ?? '美学评审详情'" width="min(760px, calc(100vw - 32px))">
      <template v-if="detail && detailReview">
        <div class="aeScores">
          <div v-for="key in aestheticDimensionOrder" :key="key" class="aeScoreCard" :class="scoreClass(detailReview.scores[key], detailReview.threshold)">
            <span class="aeScoreValue">{{ detailReview.scores[key] }}</span>
            <span class="aeScoreLabel">{{ aestheticDimensionLabels[key] }}</span>
            <span class="aeScoreNote">{{ detailReview.notes[key] || "未提供说明" }}</span>
          </div>
        </div>
        <div v-if="detailReview.skillsUsed.length" class="aeSkillsUsed">
          <span>引用技能：</span>
          <el-tag v-for="skill in detailReview.skillsUsed" :key="skill" size="small" type="primary">{{ skill }}</el-tag>
        </div>
        <div v-if="detailReview.belowThreshold && !isOverridden(detail.fields.overridden)" class="aeOverrideBox">
          <el-input v-model="detailOverrideReason" size="small" placeholder="填写人工覆盖理由" />
          <el-button size="small" type="warning" :loading="overriding" @click="applyOverride(detail, detailOverrideReason)">提交覆盖</el-button>
        </div>
        <el-alert v-if="isOverridden(detail.fields.overridden)" type="success" :closable="false" showIcon :title="`已人工覆盖：${String(detail.fields.overrideReason ?? '')}`" />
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
import { addBusinessRecord, readBusinessRecords, updateBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";
import {
  aestheticDimensionLabels,
  aestheticDimensionOrder,
  aestheticSkillLibrary,
  buildAestheticPrompt,
  isOverridden,
  parseAestheticReview,
  reviewFromFields,
  type AestheticReview,
} from "./aestheticLogic";

const workspace = useWorkspaceStore();
const reviewTitle = ref("");
const threshold = ref(70);
const content = ref("");
const reviewing = ref(false);
const reviewError = ref("");
const review = ref<AestheticReview>();
const savedRecord = ref<BusinessRecord>();
const overrideReason = ref("");
const overriding = ref(false);
const records = ref<BusinessRecord[]>([]);
const loading = ref(false);
const detailVisible = ref(false);
const detail = ref<BusinessRecord>();
const detailReview = ref<AestheticReview>();
const detailOverrideReason = ref("");
let controller: AbortController | undefined;

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function scoreClass(score: number, limit: number) {
  return score < limit ? "below" : "pass";
}

function scoreSummary(record: BusinessRecord) {
  const result = reviewFromFields(record.fields);
  return aestheticDimensionOrder.map(key => `${aestheticDimensionLabels[key]} ${result.scores[key]}`).join(" · ");
}

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) { records.value = []; return; }
  loading.value = true;
  try {
    const list = await readBusinessRecords(directory, "aesthetic");
    if (workspace.project?.directory !== directory) return;
    records.value = list.slice().reverse();
  } catch (error) {
    ElMessage.error(`评审记录加载失败：${errorText(error)}`);
  } finally {
    loading.value = false;
  }
}

async function runReview() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  const text = content.value.trim();
  if (!text) { ElMessage.warning("请先填写待评审内容"); return; }
  reviewing.value = true;
  reviewError.value = "";
  review.value = undefined;
  savedRecord.value = undefined;
  overrideReason.value = "";
  controller = new AbortController();
  const currentThreshold = Math.min(100, Math.max(1, Math.round(threshold.value)));
  try {
    const raw = await requestAgentText(buildAestheticPrompt(text), { signal: controller.signal });
    const result = parseAestheticReview(raw, currentThreshold);
    review.value = result;
    const title = reviewTitle.value.trim() || `美学评审 · ${new Date().toLocaleString()}`;
    try {
      const record = await addBusinessRecord(directory, "aesthetic", {
        title,
        status: result.belowThreshold ? "pending" : "done",
        fields: {
          content: text,
          threshold: result.threshold,
          scores: result.scores,
          notes: result.notes,
          skillsUsed: result.skillsUsed,
          belowThreshold: result.belowThreshold,
          overridden: false,
          overrideReason: "",
        },
      });
      if (workspace.project?.directory === directory) {
        savedRecord.value = record;
        await reload();
      }
    } catch (error) {
      ElMessage.warning(`评审结果已生成，但保存失败：${errorText(error)}`);
    }
    ElMessage.success(result.belowThreshold ? "评审完成，低于阈值的维度已标记待优化" : "评审完成，已达到阈值");
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") return;
    reviewError.value = `评审失败：${errorText(error)}`;
    ElMessage.error(reviewError.value);
  } finally {
    reviewing.value = false;
    controller = undefined;
  }
}

async function applyOverride(record: BusinessRecord, reason: string) {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  const text = reason.trim();
  if (!text) { ElMessage.warning("请填写人工覆盖理由"); return; }
  overriding.value = true;
  try {
    await updateBusinessRecord(directory, "aesthetic", record.id, {
      status: "approved",
      fields: { ...record.fields, overridden: true, overrideReason: text, overriddenAt: Date.now() },
    });
    await reload();
    if (detail.value?.id === record.id) {
      detail.value = { ...record, status: "approved", fields: { ...record.fields, overridden: true, overrideReason: text, overriddenAt: Date.now() } };
    }
    if (savedRecord.value?.id === record.id) {
      savedRecord.value = { ...record, status: "approved", fields: { ...record.fields, overridden: true, overrideReason: text, overriddenAt: Date.now() } };
    }
    overrideReason.value = "";
    detailOverrideReason.value = "";
    ElMessage.success("已覆盖评审结论");
  } catch (error) {
    ElMessage.error(`覆盖失败：${errorText(error)}`);
  } finally {
    overriding.value = false;
  }
}

function openDetail(record: BusinessRecord) {
  detail.value = record;
  detailReview.value = reviewFromFields(record.fields);
  detailOverrideReason.value = "";
  detailVisible.value = true;
}

function stop() {
  controller?.abort();
  ElMessage.info("已停止生成");
}

onMounted(reload);
watch(() => workspace.project?.directory, () => { void reload(); });
onBeforeUnmount(() => { controller?.abort(); });
</script>

<style scoped lang="scss">
.aestheticPanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;

  .aeHeader {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;

    .aeTitle { margin: 0; font-size: 18px; font-weight: 600; }
    .aeSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
  }

  .aeSection {
    border: 1px solid var(--el-border-color-light);
    border-radius: 10px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;

    h3 { margin: 0; font-size: 14px; }
  }

  .aeSkills {
    border: 1px dashed var(--el-border-color);
    border-radius: 8px;
    padding: 8px 10px;

    summary { cursor: pointer; font-size: 13px; }

    .aeSkillGrid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 8px;
      margin-top: 10px;

      .aeSkillItem {
        display: flex;
        flex-direction: column;
        gap: 4px;
        border: 1px solid var(--el-border-color-lighter);
        border-radius: 6px;
        padding: 8px;
        font-size: 12px;

        span { color: var(--el-text-color-secondary); line-height: 1.5; }
      }
    }
  }

  .aeFormRow {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;

    .aeTitleInput { width: 240px; }
    .aeThresholdField { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; }
  }

  .aeResult {
    border: 1px solid var(--el-border-color-light);
    border-radius: 8px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;

    .aeResultHead {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;

      h3 { margin: 0; }
    }
  }

  .aeScores {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
    gap: 10px;

    .aeScoreCard {
      border: 1px solid var(--el-border-color-light);
      border-radius: 8px;
      padding: 10px;
      display: flex;
      flex-direction: column;
      gap: 4px;

      &.pass { border-color: var(--el-color-success); }
      &.below { border-color: var(--el-color-warning); }

      .aeScoreValue { font-size: 22px; font-weight: 700; }
      .aeScoreLabel { font-size: 13px; font-weight: 600; }
      .aeScoreNote { font-size: 12px; color: var(--el-text-color-secondary); line-height: 1.5; }
      &.pass .aeScoreValue { color: var(--el-color-success); }
      &.below .aeScoreValue { color: var(--el-color-warning); }
    }
  }

  .aeSkillsUsed {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    font-size: 12px;
    color: var(--el-text-color-secondary);
  }

  .aeOverrideBox {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
}
</style>
