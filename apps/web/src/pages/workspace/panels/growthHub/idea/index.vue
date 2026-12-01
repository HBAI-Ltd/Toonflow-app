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

    <el-dialog v-model="editorVisible" title="登记灵感选题" width="min(560px, calc(100vw - 32px))">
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
import { computed, onMounted, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconPlus as Plus } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { addBusinessRecord, readBusinessRecords, updateBusinessRecord, removeBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";

const statusLabels: Record<string, string> = { reserved: "已储备", evaluating: "评估中", approved: "已立项", dropped: "已放弃" };

const workspace = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const editorVisible = ref(false);
const saving = ref(false);
const form = reactive({ title: "", genre: "", heat: "中", potential: "中", note: "" });

const highPotential = computed(() => records.value.filter(record => record.fields.potential === "高" && record.status !== "dropped").length);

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
      fields: { genre: form.genre.trim(), heat: form.heat, potential: form.potential, note: form.note.trim() },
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
  await updateBusinessRecord(directory, "idea", id, { status });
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
  if (!directory) return;
  try {
    records.value = (await readBusinessRecords(directory, "idea")).reverse();
  } catch (error) {
    ElMessage.error(`加载失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

onMounted(reload);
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

.formRow { display: flex; gap: 12px; }
.formCol { flex: 1; }
</style>
