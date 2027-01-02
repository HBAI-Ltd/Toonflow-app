<template>
  <div class="rivalPanel">
    <inboxBanner module="rival" :directory="directory" @read="reload" />
    <header class="riHeader">
      <div>
        <h2 class="riTitle">竞品监测</h2>
        <p class="riSubtitle">竞品 8 维登记 · 威胁等级 · 应对状态</p>
      </div>
      <el-button size="small" type="primary" :icon="Plus" @click="editorVisible = true">登记竞品</el-button>
    </header>

    <div class="riStats">
      <div class="statCard"><span class="statValue">{{ records.length }}</span><span class="statLabel">竞品总数</span></div>
      <div class="statCard"><span class="statValue danger">{{ highThreat }}</span><span class="statLabel">高威胁</span></div>
      <div class="statCard"><span class="statValue">{{ countByStatus("monitoring") }}</span><span class="statLabel">监测中</span></div>
      <div class="statCard"><span class="statValue">{{ countByStatus("responded") }}</span><span class="statLabel">已应对</span></div>
    </div>

    <section v-if="genreStats.length" class="riSection">
      <h3>高频题材</h3>
      <div class="typeTags">
        <el-tag v-for="item in genreStats" :key="item.genre" size="small" effect="plain">{{ item.genre }} × {{ item.count }}</el-tag>
      </div>
    </section>

    <section class="riSection">
      <h3>竞品列表</h3>
      <el-table :data="records" size="small" border empty-text="暂无竞品，点击右上角登记">
        <el-table-column prop="title" label="竞品" min-width="150" show-overflow-tooltip />
        <el-table-column label="题材" width="100">
          <template #default="{ row }">{{ row.fields.genre || "未填" }}</template>
        </el-table-column>
        <el-table-column label="威胁" width="80">
          <template #default="{ row }"><el-tag size="small" :type="threatTag(row.fields.threat)">{{ threatText(row.fields.threat) }}</el-tag></template>
        </el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }"><el-tag size="small" :type="statusTag(row.status)">{{ statusText(row.status) }}</el-tag></template>
        </el-table-column>
        <el-table-column label="操作" width="200">
          <template #default="{ row }">
            <el-button size="small" text type="primary" @click="openDetail(row as BusinessRecord)">详情</el-button>
            <el-button v-if="row.status === 'monitoring'" size="small" text type="primary" @click="advance(row.id, 'assessed')">已评估</el-button>
            <el-button v-if="row.status === 'assessed'" size="small" text type="success" @click="advance(row.id, 'responded')">已应对</el-button>
            <el-button size="small" text type="danger" @click="remove(row.id)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>

    <el-dialog v-model="editorVisible" :title="editingId ? '竞品详情' : '登记竞品'" width="min(720px, calc(100vw - 32px))">
      <el-form label-position="top" size="small">
        <div class="formRow">
          <el-form-item label="竞品名称" class="formCol"><el-input v-model="form.title" :disabled="Boolean(editingId)" /></el-form-item>
          <el-form-item label="题材" class="formCol"><el-input v-model="form.genre" /></el-form-item>
          <el-form-item label="威胁等级" class="formCol">
            <el-select v-model="form.threat"><el-option label="高" value="high" /><el-option label="中" value="medium" /><el-option label="低" value="low" /></el-select>
          </el-form-item>
        </div>
        <el-form-item v-for="dim in dimensions" :key="dim.key" :label="dim.label">
          <el-input v-model="form[dim.key]" type="textarea" :rows="2" resize="vertical" />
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
import inboxBanner from "../components/inboxBanner.vue";

type DimensionKey = "hook" | "characterization" | "visual" | "frequency" | "traffic" | "monetization" | "note";

const dimensions: { key: DimensionKey; label: string }[] = [
  { key: "hook", label: "钩子策略" },
  { key: "characterization", label: "人设打法" },
  { key: "visual", label: "视觉风格" },
  { key: "frequency", label: "更新频率" },
  { key: "traffic", label: "投流策略" },
  { key: "monetization", label: "商业变现" },
  { key: "note", label: "备注" },
];

const statusLabels: Record<string, string> = { monitoring: "监测中", assessed: "已评估", responded: "已应对" };
const threatLabels: Record<string, string> = { high: "高", medium: "中", low: "低" };

const workspace = useWorkspaceStore();
const directory = computed(() => workspace.project?.directory);
const records = ref<BusinessRecord[]>([]);
const editorVisible = ref(false);
const editingId = ref("");
const saving = ref(false);
const emptyForm = () => ({ title: "", genre: "", threat: "medium", hook: "", characterization: "", visual: "", frequency: "", traffic: "", monetization: "", note: "" });
const form = reactive(emptyForm());

const highThreat = computed(() => records.value.filter(record => record.fields.threat === "high" && record.status !== "responded").length);
const genreStats = computed(() => {
  const counts = new Map<string, number>();
  for (const record of records.value) {
    const genre = String(record.fields.genre ?? "").trim();
    if (genre) counts.set(genre, (counts.get(genre) ?? 0) + 1);
  }
  return [...counts.entries()].map(([genre, count]) => ({ genre, count })).sort((a, b) => b.count - a.count).slice(0, 6);
});

function countByStatus(status: string) { return records.value.filter(record => record.status === status).length; }
function statusText(status: string) { return statusLabels[status] ?? status; }
function statusTag(status: string) { return status === "responded" ? "success" : status === "assessed" ? "primary" : "warning"; }
function threatText(value: unknown) { return threatLabels[String(value)] ?? "中"; }
function threatTag(value: unknown) { return value === "high" ? "danger" : value === "medium" ? "warning" : "info"; }

function openDetail(record: BusinessRecord) {
  editingId.value = record.id;
  Object.assign(form, emptyForm(), { title: record.title }, record.fields);
  editorVisible.value = true;
}

async function save() {
  if (!directory.value) { ElMessage.warning("请先选择工作目录"); return; }
  if (!form.title.trim()) { ElMessage.warning("请填写竞品名称"); return; }
  saving.value = true;
  const { title, ...fields } = form;
  try {
    if (editingId.value) await updateBusinessRecord(directory.value, "rival", editingId.value, { fields });
    else await addBusinessRecord(directory.value, "rival", { title: title.trim(), status: "monitoring", fields });
    editorVisible.value = false;
    await reload();
  } catch (error) {
    ElMessage.error(`保存失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    saving.value = false;
  }
}

async function advance(id: string, status: string) {
  if (!directory.value) return;
  await updateBusinessRecord(directory.value, "rival", id, { status });
  await reload();
}

async function remove(id: string) {
  if (!directory.value) return;
  await removeBusinessRecord(directory.value, "rival", id);
  await reload();
}

async function reload() {
  if (!directory.value) return;
  try {
    records.value = (await readBusinessRecords(directory.value, "rival")).reverse();
  } catch (error) {
    ElMessage.error(`加载失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

onMounted(reload);
</script>

<style scoped lang="scss">
.rivalPanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.riHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  .riTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .riSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.riStats {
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

.riSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;

  h3 { margin: 0 0 10px; font-size: 14px; }
}

.typeTags { display: flex; flex-wrap: wrap; gap: 8px; }
.formRow { display: flex; gap: 12px; }
.formCol { flex: 1; }
</style>
