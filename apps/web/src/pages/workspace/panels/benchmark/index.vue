<template>
  <div class="benchmarkPanel">
    <header class="bmHeader">
      <div>
        <h2 class="bmTitle">爆款拆解</h2>
        <p class="bmSubtitle">对标作品 8 维拆解 · 要素库 · 高频题材统计</p>
      </div>
      <el-button size="small" type="primary" :icon="Plus" @click="openCreate">登记对标作品</el-button>
    </header>

    <div class="bmStats">
      <div class="statCard"><span class="statValue">{{ records.length }}</span><span class="statLabel">对标作品</span></div>
      <div class="statCard"><span class="statValue">{{ countByStatus("studying") }}</span><span class="statLabel">研究中</span></div>
      <div class="statCard"><span class="statValue">{{ countByStatus("benchmarked") }}</span><span class="statLabel">已拆解</span></div>
      <div class="statCard"><span class="statValue">{{ countByStatus("applied") }}</span><span class="statLabel">已应用</span></div>
    </div>

    <section v-if="genreStats.length" class="bmSection">
      <h3>高频题材</h3>
      <div class="genreBars">
        <div v-for="item in genreStats" :key="item.genre" class="genreRow">
          <span class="genreName">{{ item.genre }}</span>
          <div class="genreTrack"><div class="genreFill" :style="{ width: `${(item.count / genreStats[0]!.count) * 100}%` }" /></div>
          <span class="genreCount">{{ item.count }}</span>
        </div>
      </div>
    </section>

    <section class="bmSection">
      <h3>对标列表</h3>
      <el-table :data="records" size="small" border empty-text="暂无对标作品，点击右上角登记">
        <el-table-column prop="title" label="作品" min-width="150" show-overflow-tooltip />
        <el-table-column label="题材" width="100">
          <template #default="{ row }">{{ row.fields.genre || "未填" }}</template>
        </el-table-column>
        <el-table-column label="热度" width="90">
          <template #default="{ row }"><el-tag size="small" :type="heatTag(row.fields.heat)">{{ heatText(row.fields.heat) }}</el-tag></template>
        </el-table-column>
        <el-table-column label="对标度" width="90">
          <template #default="{ row }">{{ alignmentText(row.fields.alignment) }}</template>
        </el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }"><el-tag size="small" :type="statusTag(row.status)">{{ statusText(row.status) }}</el-tag></template>
        </el-table-column>
        <el-table-column label="操作" width="210">
          <template #default="{ row }">
            <el-button size="small" text type="primary" @click="openDetail(row as BusinessRecord)">详情</el-button>
            <el-button v-if="row.status !== 'applied'" size="small" text type="success" @click="advance(row.id, row.status)">{{ row.status === 'studying' ? '完成拆解' : '标记应用' }}</el-button>
            <el-button size="small" text type="danger" @click="remove(row.id)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>

    <el-dialog v-model="editorVisible" :title="editingId ? '对标详情' : '登记对标作品'" width="min(720px, calc(100vw - 32px))">
      <el-form label-position="top" size="small">
        <div class="formRow">
          <el-form-item label="作品名称" class="formCol"><el-input v-model="form.title" :disabled="Boolean(editingId)" /></el-form-item>
          <el-form-item label="题材" class="formCol"><el-input v-model="form.genre" placeholder="如：都市 / 甜宠" /></el-form-item>
        </div>
        <div class="formRow">
          <el-form-item label="热度" class="formCol">
            <el-select v-model="form.heat"><el-option label="顶流" value="top" /><el-option label="热门" value="hot" /><el-option label="上升" value="rising" /></el-select>
          </el-form-item>
          <el-form-item label="对标度" class="formCol">
            <el-select v-model="form.alignment"><el-option label="可对标" value="pass" /><el-option label="有差距" value="gap" /><el-option label="待评估" value="pending" /></el-select>
          </el-form-item>
        </div>
        <el-form-item v-for="dim in dimensions" :key="dim.key" :label="dim.label">
          <el-input v-model="form[dim.key]" type="textarea" :rows="2" resize="vertical" :placeholder="dim.placeholder" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="editorVisible = false">关闭</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="save">{{ editingId ? "保存修改" : "登记" }}</el-button>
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

type DimensionKey = "hook" | "pacing" | "satisfaction" | "characterization" | "visual" | "traffic" | "reusable" | "note";

const dimensions: { key: DimensionKey; label: string; placeholder: string }[] = [
  { key: "hook", label: "钩子", placeholder: "前 3 秒/前 1 集如何抓人" },
  { key: "pacing", label: "节奏", placeholder: "单集时长、高潮分布、反转频率" },
  { key: "satisfaction", label: "爽点", placeholder: "打脸/逆袭/身份反转等爽点设计" },
  { key: "characterization", label: "人设", placeholder: "主角/反派/配角的人设标签" },
  { key: "visual", label: "视觉", placeholder: "画风、镜头语言、服化道特点" },
  { key: "traffic", label: "投流", placeholder: "投放素材形式、目标人群、转化点" },
  { key: "reusable", label: "可复用点", placeholder: "哪些手法可以直接用到自己的项目" },
  { key: "note", label: "备注", placeholder: "其他观察" },
];

const statusLabels: Record<string, string> = { studying: "研究中", benchmarked: "已拆解", applied: "已应用" };
const heatLabels: Record<string, string> = { top: "顶流", hot: "热门", rising: "上升" };
const alignmentLabels: Record<string, string> = { pass: "可对标", gap: "有差距", pending: "待评估" };

const workspace = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const editorVisible = ref(false);
const editingId = ref("");
const saving = ref(false);
const emptyForm = () => ({ title: "", genre: "", heat: "hot", alignment: "pending", hook: "", pacing: "", satisfaction: "", characterization: "", visual: "", traffic: "", reusable: "", note: "" });
const form = reactive(emptyForm());

const genreStats = computed(() => {
  const counts = new Map<string, number>();
  for (const record of records.value) {
    const genre = String(record.fields.genre ?? "").trim();
    if (genre) counts.set(genre, (counts.get(genre) ?? 0) + 1);
  }
  return [...counts.entries()].map(([genre, count]) => ({ genre, count })).sort((a, b) => b.count - a.count).slice(0, 6);
});

function countByStatus(status: string) {
  return records.value.filter(record => record.status === status).length;
}

function statusText(status: string) { return statusLabels[status] ?? status; }
function statusTag(status: string) { return status === "applied" ? "success" : status === "benchmarked" ? "primary" : "info"; }
function heatText(value: unknown) { return heatLabels[String(value)] ?? "未填"; }
function heatTag(value: unknown) { return value === "top" ? "danger" : value === "hot" ? "warning" : "info"; }
function alignmentText(value: unknown) { return alignmentLabels[String(value)] ?? "待评估"; }

function openCreate() {
  editingId.value = "";
  Object.assign(form, emptyForm());
  editorVisible.value = true;
}

function openDetail(record: BusinessRecord) {
  editingId.value = record.id;
  Object.assign(form, emptyForm(), { title: record.title }, record.fields);
  editorVisible.value = true;
}

async function save() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (!form.title.trim()) { ElMessage.warning("请填写作品名称"); return; }
  saving.value = true;
  const { title, ...fields } = form;
  try {
    if (editingId.value) await updateBusinessRecord(directory, "benchmark", editingId.value, { fields });
    else await addBusinessRecord(directory, "benchmark", { title: title.trim(), status: "studying", fields });
    editorVisible.value = false;
    await reload();
    ElMessage.success(editingId.value ? "已保存修改" : "对标作品已登记");
  } catch (error) {
    ElMessage.error(`保存失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    saving.value = false;
  }
}

async function advance(id: string, status: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  const next = status === "studying" ? "benchmarked" : "applied";
  await updateBusinessRecord(directory, "benchmark", id, { status: next });
  await reload();
}

async function remove(id: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  await removeBusinessRecord(directory, "benchmark", id);
  await reload();
}

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  try {
    records.value = (await readBusinessRecords(directory, "benchmark")).reverse();
  } catch (error) {
    ElMessage.error(`加载失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

onMounted(reload);
</script>

<style scoped lang="scss">
.benchmarkPanel {
  height: 100%;
  overflow: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.bmHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  .bmTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .bmSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.bmStats {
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

.bmSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;

  h3 { margin: 0 0 10px; font-size: 14px; }
}

.genreBars {
  display: flex;
  flex-direction: column;
  gap: 6px;

  .genreRow { display: flex; align-items: center; gap: 8px; font-size: 12px; }
  .genreName { width: 80px; flex-shrink: 0; }
  .genreTrack { flex: 1; height: 10px; border-radius: 5px; background: var(--el-fill-color); overflow: hidden; }
  .genreFill { height: 100%; border-radius: 5px; background: var(--el-color-primary); }
  .genreCount { width: 24px; text-align: right; color: var(--el-text-color-secondary); }
}

.formRow { display: flex; gap: 12px; }
.formCol { flex: 1; }
</style>
