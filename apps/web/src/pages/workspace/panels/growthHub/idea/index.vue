<template>
  <div class="ideaPanel">
    <header class="idHeader">
      <div>
        <h2 class="idTitle">灵感选题</h2>
        <p class="idSubtitle">选题池 · 赛道热度与立项潜力 · 四段流转</p>
      </div>
      <el-button size="small" type="primary" :icon="Plus" @click="editorVisible = true">登记选题</el-button>
    </header>

    <div class="idStats">
      <div class="statCard"><span class="statValue">{{ records.length }}</span><span class="statLabel">选题总数</span></div>
      <div class="statCard"><span class="statValue">{{ countByStatus("approved") }}</span><span class="statLabel">已立项</span></div>
      <div class="statCard"><span class="statValue">{{ highPotential }}</span><span class="statLabel">高潜力</span></div>
      <div class="statCard"><span class="statValue">{{ countByStatus("dropped") }}</span><span class="statLabel">已放弃</span></div>
    </div>

    <section class="idSection recommendSection">
      <div class="recommendHeader">
        <div>
          <h3>智能题材推荐</h3>
          <p class="recommendHint">根据本项目真实的立项 / 放弃记录在线学习；输入选题标题或说明时，同时理解题材内容。</p>
        </div>
        <span v-if="loopStats.learnedDecisions" class="learnedCount">
          已学习 {{ loopStats.learnedDecisions }} 次决策
          <template v-if="loopStats.hitRate !== null"> · 推荐命中率 {{ loopStats.hitRate }}%</template>
          <template v-if="loopStats.sampleEpisodes"> · 已接入 {{ loopStats.sampleEpisodes }} 集真实反馈</template>
        </span>
      </div>
      <el-input v-model="analysisText" type="textarea" :rows="2" resize="vertical"
        placeholder="粘贴选题标题或梗概，实时识别人设、场景与冲突关键词，例如：废柴少年在宗门渡劫逆袭" />
      <div v-if="recommendations.length" class="recommendList">
        <button v-for="item in recommendations" :key="item.genre" type="button" class="recommendCard" @click="applyRecommendation(item)">
          <span class="recommendTop">
            <strong>{{ item.genre }}</strong>
            <el-tag size="small" type="success" effect="plain">匹配度 {{ item.score }}</el-tag>
          </span>
          <span class="recommendReason">{{ item.reason || "基于题材名称推荐" }}</span>
          <span class="recommendAction">点击带入选题表单</span>
        </button>
      </div>
      <p v-else class="recommendEmpty">
        {{ learnedDecisionCount ? "当前样本下暂无正向偏好题材，可粘贴新的选题梗概获取内容匹配。" : "暂无学习样本。登记选题并标记「立项」或「放弃」后生成偏好推荐；也可以粘贴梗概直接获取内容匹配。" }}
      </p>
      <div v-if="feedbackHints.length" class="feedbackBlock">
        <span class="feedbackTitle">下一条创作提示（来自真实投放结果）</span>
        <ul>
          <li v-for="hint in feedbackHints" :key="hint.label">
            <strong>{{ hint.label }}</strong>
            <span>{{ hint.detail }}</span>
          </li>
        </ul>
      </div>
    </section>

    <section class="idSection">
      <h3>选题池</h3>
      <el-table :data="records" size="small" border empty-text="暂无选题，点击右上角登记">
        <el-table-column prop="title" label="选题" min-width="180" show-overflow-tooltip />
        <el-table-column label="题材" width="100">
          <template #default="{ row }">{{ row.fields.genre || "未填" }}</template>
        </el-table-column>
        <el-table-column label="赛道热度" width="90">
          <template #default="{ row }"><el-tag size="small" :type="levelTag(row.fields.heat)" effect="plain">{{ row.fields.heat }}</el-tag></template>
        </el-table-column>
        <el-table-column label="立项潜力" width="90">
          <template #default="{ row }"><el-tag size="small" :type="levelTag(row.fields.potential)">{{ row.fields.potential }}</el-tag></template>
        </el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }"><el-tag size="small" :type="statusTag(row.status)">{{ statusText(row.status) }}</el-tag></template>
        </el-table-column>
        <el-table-column label="操作" width="210">
          <template #default="{ row }">
            <el-button v-if="row.status === 'reserved'" size="small" text type="primary" @click="advance(row.id, 'evaluating')">评估</el-button>
            <el-button v-if="row.status === 'evaluating'" size="small" text type="success" @click="advance(row.id, 'approved')">立项</el-button>
            <el-button v-if="row.status === 'reserved' || row.status === 'evaluating'" size="small" text type="warning" @click="advance(row.id, 'dropped')">放弃</el-button>
            <el-button size="small" text type="danger" @click="remove(row.id)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>

    <el-dialog v-model="editorVisible" title="登记灵感选题" width="min(560px, calc(100vw - 32px))" @closed="pendingRecommendation = null">
      <el-form label-position="top" size="small">
        <el-form-item label="选题标题"><el-input v-model="form.title" placeholder="如：外卖员竟是隐藏股神" /></el-form-item>
        <el-form-item label="题材"><el-input v-model="form.genre" placeholder="如：都市 / 逆袭" /></el-form-item>
        <div class="formRow">
          <el-form-item label="赛道热度" class="formCol">
            <el-radio-group v-model="form.heat"><el-radio-button value="高">高</el-radio-button><el-radio-button value="中">中</el-radio-button><el-radio-button value="低">低</el-radio-button></el-radio-group>
          </el-form-item>
          <el-form-item label="立项潜力" class="formCol">
            <el-radio-group v-model="form.potential"><el-radio-button value="高">高</el-radio-button><el-radio-button value="中">中</el-radio-button><el-radio-button value="低">低</el-radio-button></el-radio-group>
          </el-form-item>
        </div>
        <el-form-item label="选题说明"><el-input v-model="form.note" type="textarea" :rows="3" resize="vertical" placeholder="核心钩子、目标观众、参考对标" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="editorVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="save">登记</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { IconPlus as Plus } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { addBusinessRecord, readBusinessRecords, updateBusinessRecord, removeBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";
import { listConsumption, type ConsumptionRecord } from "@/lib/consumption";
import { buildRecommendationLoop } from "@/lib/recommendationLoop";

const statusLabels: Record<string, string> = { reserved: "已储备", evaluating: "评估中", approved: "已立项", dropped: "已放弃" };

const workspace = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const editorVisible = ref(false);
const saving = ref(false);
const form = reactive({ title: "", genre: "", heat: "中", potential: "中", note: "" });
const analysisText = ref("");

const highPotential = computed(() => records.value.filter(record => record.fields.potential === "高" && record.status !== "dropped").length);
const consumptionRecords = ref<ConsumptionRecord[]>([]);
const pendingRecommendation = ref<{ genre: string; score: number; keywords: string[]; samples: number } | null>(null);

// ACT: 推荐闭环 = 立项/放弃递推偏好 + 真实完播/留存结果软加权；采纳来源写回记录，供命中率统计。
const loopResult = computed(() => buildRecommendationLoop({
  records: records.value,
  consumption: consumptionRecords.value,
  text: `${analysisText.value}\n${form.title}\n${form.genre}\n${form.note}`,
}));
const recommendations = computed(() => loopResult.value.items);
const loopStats = computed(() => loopResult.value.stats);
const feedbackHints = computed(() => loopResult.value.outcome.hints);
const learnedDecisionCount = computed(() => loopStats.value.learnedDecisions);

function applyRecommendation(item: { genre: string; score: number; matchedKeywords: string[]; samples: number }) {
  form.genre = item.genre;
  pendingRecommendation.value = { genre: item.genre, score: item.score, keywords: item.matchedKeywords, samples: item.samples };
  editorVisible.value = true;
}

function countByStatus(status: string) { return records.value.filter(record => record.status === status).length; }
function statusText(status: string) { return statusLabels[status] ?? status; }
function statusTag(status: string) { return status === "approved" ? "success" : status === "dropped" ? "info" : status === "evaluating" ? "primary" : "warning"; }
function levelTag(value: unknown) { return value === "高" ? "danger" : value === "中" ? "warning" : "info"; }

async function save() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (!form.title.trim()) { ElMessage.warning("请填写选题标题"); return; }
  saving.value = true;
  try {
    await addBusinessRecord(directory, "idea", {
      title: form.title.trim(),
      status: "reserved",
      fields: {
        genre: form.genre.trim(), heat: form.heat, potential: form.potential, note: form.note.trim(),
        source: pendingRecommendation.value ? "recommendation" : "manual",
        ...(pendingRecommendation.value
          ? { recommendation: { ...pendingRecommendation.value, appliedAt: Date.now() } }
          : {}),
      },
    });
    Object.assign(form, { title: "", genre: "", heat: "中", potential: "中", note: "" });
    editorVisible.value = false;
    await reload();
  } catch (error) {
    ElMessage.error(`登记失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    saving.value = false;
  }
}

async function advance(id: string, status: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  const record = records.value.find(item => item.id === id);
  const terminal = status === "approved" || status === "dropped";
  await updateBusinessRecord(directory, "idea", id, {
    status,
    ...(terminal ? { fields: { ...record?.fields, decidedAt: record?.fields.decidedAt ?? Date.now() } } : {}),
  });
  await reload();
}

async function remove(id: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  await removeBusinessRecord(directory, "idea", id);
  await reload();
}

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) {
    records.value = [];
    consumptionRecords.value = [];
    return;
  }
  try {
    const [ideas, consumption] = await Promise.all([
      readBusinessRecords(directory, "idea"),
      listConsumption({ directory }).catch(() => ({ records: [] as ConsumptionRecord[] })),
    ]);
    records.value = ideas.reverse();
    consumptionRecords.value = consumption.records;
  } catch (error) {
    ElMessage.error(`加载失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

watch(() => workspace.project?.directory, directory => {
  if (directory) void reload();
}, { immediate: true });
</script>

<style scoped lang="scss">
.ideaPanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.idHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  .idTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .idSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.idStats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 10px;

  .statCard {
    padding: 10px 14px;
    border-radius: 10px;
    background: var(--el-fill-color-light);
    display: flex;
    flex-direction: column;
    gap: 4px;

    .statValue { font-size: 22px; font-weight: 700; color: var(--el-color-primary); }
    .statLabel { font-size: 12px; color: var(--el-text-color-secondary); }
  }
}

.idSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;

  h3 { margin: 0 0 10px; font-size: 14px; }
}

.recommendSection {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.recommendHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;

  h3 { margin-bottom: 4px; }
  .recommendHint { margin: 0; font-size: 12px; color: var(--el-text-color-secondary); }
  .learnedCount { flex: none; font-size: 12px; color: var(--el-color-success); }
}

.recommendList {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 8px;
}

.recommendCard {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 10px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  background: var(--el-bg-color);
  cursor: pointer;
  text-align: left;
  transition: border-color 0.15s, background 0.15s;

  &:hover { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); }

  .recommendTop { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .recommendTop strong { font-size: 13px; }
  .recommendReason { font-size: 12px; line-height: 1.5; color: var(--el-text-color-secondary); }
  .recommendAction { font-size: 12px; color: var(--el-color-primary); }
}

.recommendEmpty {
  margin: 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--el-fill-color-light);
  font-size: 12px;
  line-height: 1.6;
  color: var(--el-text-color-secondary);
}

.feedbackBlock {
  padding: 10px 12px;
  border: 1px dashed var(--el-color-warning-light-5);
  border-radius: 8px;
  background: var(--el-color-warning-light-9);

  .feedbackTitle { font-size: 12px; font-weight: 600; color: var(--el-color-warning-dark-2); }
  ul { margin: 6px 0 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; }
  li { font-size: 12px; line-height: 1.5; color: var(--el-text-color-regular); }
  li strong { margin-right: 6px; font-weight: 600; }
}

.formRow { display: flex; gap: 12px; }
.formCol { flex: 1; }
</style>
