<template>
  <div class="audiencePanel">
    <header class="auHeader">
      <div>
        <h2 class="auTitle">观众洞察</h2>
        <p class="auSubtitle">画像标签 · 情绪口碑 · 负面待跟进</p>
      </div>
      <el-button size="small" :icon="Refresh" :loading="loading" @click="reload">刷新</el-button>
    </header>

    <div class="auStats">
      <div class="statCard"><span class="statValue">{{ positiveRate }}%</span><span class="statLabel">正面占比</span></div>
      <div class="statCard"><span class="statValue">{{ avgHeat }}</span><span class="statLabel">平均热度</span></div>
      <div class="statCard"><span class="statValue danger">{{ negativeRecords.length }}</span><span class="statLabel">待跟进负面</span></div>
      <div class="statCard"><span class="statValue">{{ records.length }}</span><span class="statLabel">反馈总数</span></div>
    </div>

    <section v-if="negativeRecords.length" class="auSection negativeSection">
      <h3>待跟进负面 Top3</h3>
      <div class="negativeCards">
        <div v-for="record in negativeRecords" :key="record.id" class="negativeCard">
          <strong>{{ record.title }}</strong>
          <p>{{ record.fields.comment || "无评论内容" }}</p>
          <el-button size="small" text type="success" @click="followUp(record.id)">已跟进</el-button>
        </div>
      </div>
    </section>

    <section class="auSection">
      <h3>登记观众反馈</h3>
      <div class="auForm">
        <el-input v-model="form.title" placeholder="反馈标题或观众昵称" />
        <el-checkbox-group v-model="form.tags">
          <el-checkbox v-for="tag in tagOptions" :key="tag" :value="tag">{{ tag }}</el-checkbox>
        </el-checkbox-group>
        <div class="formRow">
          <el-radio-group v-model="form.sentiment" size="small">
            <el-radio-button value="positive">正面</el-radio-button>
            <el-radio-button value="neutral">中性</el-radio-button>
            <el-radio-button value="negative">负面</el-radio-button>
          </el-radio-group>
          <el-slider v-model="form.heat" :min="0" :max="100" class="heatSlider" aria-label="热度" />
          <span class="heatValue">{{ form.heat }}</span>
        </div>
        <el-input v-model="form.comment" type="textarea" :rows="2" resize="vertical" placeholder="评论内容" />
        <el-button type="primary" size="small" :loading="saving" @click="save">登记</el-button>
      </div>
    </section>

    <section class="auSection">
      <h3>反馈列表</h3>
      <el-table :data="records" size="small" border empty-text="暂无观众反馈">
        <el-table-column prop="title" label="标题" min-width="140" show-overflow-tooltip />
        <el-table-column label="画像" min-width="180">
          <template #default="{ row }">{{ (row.fields.tags as string[] ?? []).join("、") || "未标注" }}</template>
        </el-table-column>
        <el-table-column label="情绪" width="80">
          <template #default="{ row }"><el-tag size="small" :type="sentimentTag(row.fields.sentiment)">{{ sentimentText(row.fields.sentiment) }}</el-tag></template>
        </el-table-column>
        <el-table-column label="热度" width="70" align="right">
          <template #default="{ row }">{{ row.fields.heat }}</template>
        </el-table-column>
        <el-table-column label="操作" width="80">
          <template #default="{ row }"><el-button size="small" text type="danger" @click="remove(row.id)">删除</el-button></template>
        </el-table-column>
      </el-table>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconRefresh as Refresh } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { addBusinessRecord, readBusinessRecords, updateBusinessRecord, removeBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";

const tagOptions = ["18-24", "25-34", "35+", "男性向", "女性向", "下沉市场", "一二线", "海外"];
const sentimentLabels: Record<string, string> = { positive: "正面", neutral: "中性", negative: "负面" };

const workspace = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const loading = ref(false);
const saving = ref(false);
const form = reactive({ title: "", tags: [] as string[], sentiment: "neutral", heat: 50, comment: "" });

const positiveRate = computed(() => {
  if (!records.value.length) return 0;
  return Math.round((records.value.filter(record => record.fields.sentiment === "positive").length / records.value.length) * 100);
});

const avgHeat = computed(() => {
  if (!records.value.length) return 0;
  return Math.round(records.value.reduce((sum, record) => sum + Number(record.fields.heat ?? 0), 0) / records.value.length);
});

const negativeRecords = computed(() => records.value
  .filter(record => record.fields.sentiment === "negative" && record.status !== "done")
  .sort((a, b) => Number(b.fields.heat ?? 0) - Number(a.fields.heat ?? 0))
  .slice(0, 3));

function sentimentText(value: unknown) { return sentimentLabels[String(value)] ?? "中性"; }
function sentimentTag(value: unknown) { return value === "positive" ? "success" : value === "negative" ? "danger" : "info"; }

async function save() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (!form.title.trim()) { ElMessage.warning("请填写反馈标题"); return; }
  saving.value = true;
  try {
    await addBusinessRecord(directory, "audience", {
      title: form.title.trim(),
      status: form.sentiment === "negative" ? "todo" : "done",
      fields: { tags: [...form.tags], sentiment: form.sentiment, heat: Math.min(100, Math.max(0, form.heat)), comment: form.comment.trim() },
    });
    Object.assign(form, { title: "", tags: [], sentiment: "neutral", heat: 50, comment: "" });
    await reload();
  } catch (error) {
    ElMessage.error(`登记失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    saving.value = false;
  }
}

async function followUp(id: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  await updateBusinessRecord(directory, "audience", id, { status: "done" });
  await reload();
}

async function remove(id: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  await removeBusinessRecord(directory, "audience", id);
  await reload();
}

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  loading.value = true;
  try {
    records.value = (await readBusinessRecords(directory, "audience")).reverse();
  } catch (error) {
    ElMessage.error(`加载失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    loading.value = false;
  }
}

onMounted(reload);
</script>

<style scoped lang="scss">
.audiencePanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.auHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  .auTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .auSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.auStats {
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
    .statValue.danger { color: var(--el-color-danger); }
    .statLabel { font-size: 12px; color: var(--el-text-color-secondary); }
  }
}

.auSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;

  h3 { margin: 0 0 10px; font-size: 14px; }
}

.negativeSection { border-color: var(--el-color-danger-light-5); }

.negativeCards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 8px;

  .negativeCard {
    padding: 10px 12px;
    border-radius: 8px;
    background: var(--el-color-danger-light-9);

    p { margin: 6px 0; font-size: 12px; color: var(--el-text-color-regular); }
  }
}

.auForm {
  display: flex;
  flex-direction: column;
  gap: 10px;

  .formRow { display: flex; align-items: center; gap: 12px; }
  .heatSlider { flex: 1; }
  .heatValue { width: 30px; text-align: right; font-size: 13px; }
}
</style>
