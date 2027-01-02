<template>
  <div class="crisisPanel">
    <inboxBanner module="crisis" :directory="directory" @read="reload" />
    <header class="crHeader">
      <div>
        <h2 class="crTitle">舆情预警</h2>
        <p class="crSubtitle">事件四段流转 · 预案自检 · 月度舆情</p>
      </div>
      <el-button size="small" type="primary" :icon="Plus" @click="editorVisible = true">登记事件</el-button>
    </header>

    <div class="crStats">
      <div class="statCard"><span class="statValue danger">{{ activeCount }}</span><span class="statLabel">未闭环事件</span></div>
      <div class="statCard"><span class="statValue danger">{{ negativeActive }}</span><span class="statLabel">负面未闭环</span></div>
      <div class="statCard"><span class="statValue">{{ records.length }}</span><span class="statLabel">事件总数</span></div>
      <div class="statCard"><span class="statValue">{{ highHeatCount }}</span><span class="statLabel">高热事件</span></div>
    </div>

    <section class="crSection">
      <h3>近 12 个月舆情</h3>
      <div class="monthlyChart">
        <div v-for="month in monthlyStats" :key="month.key" class="monthCol" :title="`${month.key}：负面 ${month.negative}，其他 ${month.other}`">
          <div class="monthBars">
            <div class="monthBar negative" :style="{ height: `${(month.negative / monthMax) * 120}px` }" />
            <div class="monthBar other" :style="{ height: `${(month.other / monthMax) * 120}px` }" />
          </div>
          <span class="monthLabel">{{ month.key.slice(5) }}</span>
        </div>
      </div>
      <p class="chartLegend">红=负面事件，金=其他事件</p>
    </section>

    <section class="crSection">
      <h3>事件列表</h3>
      <el-table :data="records" size="small" border empty-text="暂无舆情事件">
        <el-table-column prop="title" label="事件" min-width="170" show-overflow-tooltip />
        <el-table-column label="来源" width="90">
          <template #default="{ row }">{{ row.fields.source }}</template>
        </el-table-column>
        <el-table-column label="倾向" width="80">
          <template #default="{ row }"><el-tag size="small" :type="row.fields.sentiment === '负面' ? 'danger' : row.fields.sentiment === '正面' ? 'success' : 'info'">{{ row.fields.sentiment }}</el-tag></template>
        </el-table-column>
        <el-table-column label="热度" width="90">
          <template #default="{ row }">{{ heatText(row.fields.heat) }}</template>
        </el-table-column>
        <el-table-column label="预案" width="80" align="center">
          <template #default="{ row }">{{ planCount(row.fields.plan) }}/5</template>
        </el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }"><el-tag size="small" :type="statusTag(row.status)">{{ statusText(row.status) }}</el-tag></template>
        </el-table-column>
        <el-table-column label="操作" width="160">
          <template #default="{ row }">
            <el-button v-if="row.status !== 'closed'" size="small" text type="primary" @click="advance(row.id, row.status)">{{ nextLabel(row.status) }}</el-button>
            <el-button size="small" text type="danger" @click="remove(row.id)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>

    <el-dialog v-model="editorVisible" title="登记舆情事件" width="min(560px, calc(100vw - 32px))">
      <el-form label-position="top" size="small">
        <el-form-item label="事件标题"><el-input v-model="form.title" placeholder="如：第 5 集剧情争议" /></el-form-item>
        <div class="formRow">
          <el-form-item label="来源" class="formCol">
            <el-select v-model="form.source"><el-option v-for="source in sources" :key="source" :label="source" :value="source" /></el-select>
          </el-form-item>
          <el-form-item label="倾向" class="formCol">
            <el-select v-model="form.sentiment"><el-option label="负面" value="负面" /><el-option label="中性" value="中性" /><el-option label="正面" value="正面" /></el-select>
          </el-form-item>
          <el-form-item label="热度" class="formCol"><el-input-number v-model="form.heat" :min="0" :max="100" /></el-form-item>
        </div>
        <el-form-item label="预案自检">
          <el-checkbox-group v-model="form.planChecked">
            <el-checkbox v-for="item in planItems" :key="item" :value="item">{{ item }}</el-checkbox>
          </el-checkbox-group>
        </el-form-item>
        <el-form-item label="事件描述"><el-input v-model="form.content" type="textarea" :rows="3" resize="vertical" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="editorVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="save">登记</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconPlus as Plus } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { addBusinessRecord, readBusinessRecords, updateBusinessRecord, removeBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";
import inboxBanner from "../components/inboxBanner.vue";

const sources = ["微博", "抖音", "快手", "B站", "小红书", "豆瓣", "其他"];
const planItems = ["事实核查", "统一口径", "官方回应", "评论区引导", "复盘改进"];
const statusFlow = ["monitoring", "responding", "handling", "closed"];
const statusLabels: Record<string, string> = { monitoring: "监测中", responding: "回应中", handling: "处置中", closed: "已闭环" };
const nextLabels: Record<string, string> = { monitoring: "开始回应", responding: "开始处置", handling: "闭环" };

const workspace = useWorkspaceStore();
const directory = computed(() => workspace.project?.directory);
const records = ref<BusinessRecord[]>([]);
const editorVisible = ref(false);
const saving = ref(false);
const form = reactive({ title: "", source: "微博", sentiment: "负面", heat: 50, planChecked: [] as string[], content: "" });

const activeCount = computed(() => records.value.filter(record => record.status !== "closed").length);
const negativeActive = computed(() => records.value.filter(record => record.status !== "closed" && record.fields.sentiment === "负面").length);
const highHeatCount = computed(() => records.value.filter(record => Number(record.fields.heat ?? 0) >= 80).length);

const monthlyStats = computed(() => {
  const months: { key: string; negative: number; other: number }[] = [];
  const now = new Date();
  for (let offset = 11; offset >= 0; offset -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    months.push({ key, negative: 0, other: 0 });
  }
  for (const record of records.value) {
    const key = new Date(record.createdAt).toISOString().slice(0, 7);
    const month = months.find(item => item.key === key);
    if (!month) continue;
    if (record.fields.sentiment === "负面") month.negative += 1;
    else month.other += 1;
  }
  return months;
});

const monthMax = computed(() => Math.max(1, ...monthlyStats.value.map(month => month.negative + month.other)));

function heatText(value: unknown) {
  const heat = Number(value ?? 0);
  return `${heat} · ${heat >= 80 ? "高热" : heat >= 50 ? "中热" : "低热"}`;
}

function planCount(plan: unknown) {
  return planItems.filter(item => (plan as string[] | undefined)?.includes(item)).length;
}

function statusText(status: string) { return statusLabels[status] ?? status; }
function statusTag(status: string) { return status === "closed" ? "success" : status === "monitoring" ? "danger" : "warning"; }
function nextLabel(status: string) { return nextLabels[status] ?? "推进"; }

async function save() {
  if (!directory.value) { ElMessage.warning("请先选择工作目录"); return; }
  if (!form.title.trim()) { ElMessage.warning("请填写事件标题"); return; }
  saving.value = true;
  try {
    await addBusinessRecord(directory.value, "crisis", {
      title: form.title.trim(),
      status: "monitoring",
      fields: { source: form.source, sentiment: form.sentiment, heat: Math.min(100, Math.max(0, form.heat)), plan: [...form.planChecked], content: form.content.trim() },
    });
    Object.assign(form, { title: "", source: "微博", sentiment: "负面", heat: 50, planChecked: [], content: "" });
    editorVisible.value = false;
    await reload();
  } catch (error) {
    ElMessage.error(`登记失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    saving.value = false;
  }
}

async function advance(id: string, status: string) {
  if (!directory.value) return;
  const next = statusFlow[statusFlow.indexOf(status) + 1];
  if (!next) return;
  await updateBusinessRecord(directory.value, "crisis", id, { status: next });
  await reload();
}

async function remove(id: string) {
  if (!directory.value) return;
  await removeBusinessRecord(directory.value, "crisis", id);
  await reload();
}

async function reload() {
  if (!directory.value) return;
  try {
    records.value = (await readBusinessRecords(directory.value, "crisis")).reverse();
  } catch (error) {
    ElMessage.error(`加载失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

onMounted(reload);
</script>

<style scoped lang="scss">
.crisisPanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.crHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  .crTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .crSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.crStats {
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

.crSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;

  h3 { margin: 0 0 10px; font-size: 14px; }
}

.monthlyChart {
  display: flex;
  align-items: flex-end;
  gap: 6px;
  height: 140px;

  .monthCol {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    min-width: 0;
  }

  .monthBars { display: flex; align-items: flex-end; gap: 2px; height: 120px; }
  .monthBar { width: 10px; border-radius: 3px 3px 0 0; min-height: 2px; }
  .monthBar.negative { background: var(--el-color-danger); }
  .monthBar.other { background: var(--el-color-warning); }
  .monthLabel { font-size: 10px; color: var(--el-text-color-secondary); }
}

.chartLegend { margin: 6px 0 0; font-size: 11px; color: var(--el-text-color-secondary); }

.formRow { display: flex; gap: 12px; }
.formCol { flex: 1; }
</style>
