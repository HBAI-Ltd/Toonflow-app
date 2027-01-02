<template>
  <div class="policyPanel">
    <header class="plHeader">
      <div>
        <h2 class="plTitle">政策规则</h2>
        <p class="plSubtitle">平台政策登记 · 影响等级 · 跟踪到处置状态流转</p>
      </div>
      <el-button size="small" type="primary" :icon="Plus" @click="editorVisible = true">登记政策</el-button>
    </header>

    <div class="plStats">
      <div class="statCard"><span class="statValue">{{ records.length }}</span><span class="statLabel">政策总数</span></div>
      <div class="statCard"><span class="statValue danger">{{ highImpact }}</span><span class="statLabel">高影响</span></div>
      <div class="statCard"><span class="statValue">{{ countByStatus("tracking") }}</span><span class="statLabel">跟踪中</span></div>
      <div class="statCard"><span class="statValue">{{ countByStatus("acted") }}</span><span class="statLabel">已处置</span></div>
    </div>

    <section v-if="typeStats.length" class="plSection">
      <h3>高频政策类型</h3>
      <div class="typeTags">
        <el-tag v-for="item in typeStats" :key="item.type" size="small" effect="plain" class="typeTag">{{ item.type }} × {{ item.count }}</el-tag>
      </div>
    </section>

    <section class="plSection">
      <h3>政策列表</h3>
      <el-table :data="records" size="small" border empty-text="暂无政策记录，点击右上角登记">
        <el-table-column prop="title" label="政策" min-width="180" show-overflow-tooltip />
        <el-table-column label="平台" width="110">
          <template #default="{ row }">{{ row.fields.platform || "通用" }}</template>
        </el-table-column>
        <el-table-column label="类型" width="100">
          <template #default="{ row }">{{ row.fields.type }}</template>
        </el-table-column>
        <el-table-column label="影响" width="90">
          <template #default="{ row }"><el-tag size="small" :type="impactTag(row.fields.impact)">{{ impactText(row.fields.impact) }}</el-tag></template>
        </el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }"><el-tag size="small" :type="statusTag(row.status)">{{ statusText(row.status) }}</el-tag></template>
        </el-table-column>
        <el-table-column label="操作" width="200">
          <template #default="{ row }">
            <el-button v-if="row.status === 'tracking'" size="small" text type="primary" @click="advance(row.id, 'assessed')">已评估</el-button>
            <el-button v-if="row.status === 'assessed'" size="small" text type="success" @click="advance(row.id, 'acted')">已处置</el-button>
            <el-button size="small" text type="danger" @click="remove(row.id)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>

    <el-dialog v-model="editorVisible" title="登记平台政策" width="min(560px, calc(100vw - 32px))">
      <el-form label-position="top" size="small">
        <el-form-item label="政策标题"><el-input v-model="form.title" placeholder="如：抖音 AI 内容标识新规" /></el-form-item>
        <div class="formRow">
          <el-form-item label="平台" class="formCol"><el-input v-model="form.platform" placeholder="如：抖音 / 红果" /></el-form-item>
          <el-form-item label="政策类型" class="formCol">
            <el-select v-model="form.type"><el-option v-for="type in policyTypes" :key="type" :label="type" :value="type" /></el-select>
          </el-form-item>
        </div>
        <el-form-item label="影响等级">
          <el-radio-group v-model="form.impact">
            <el-radio-button value="high">高</el-radio-button>
            <el-radio-button value="medium">中</el-radio-button>
            <el-radio-button value="low">低</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="政策内容与应对"><el-input v-model="form.description" type="textarea" :rows="4" resize="vertical" placeholder="政策要点、生效时间、需要调整的制作或发布动作" /></el-form-item>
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

const policyTypes = ["内容审核", "AI 标识", "版权", "分成结算", "账号管理", "其他"];
const statusLabels: Record<string, string> = { tracking: "跟踪中", assessed: "已评估", acted: "已处置" };
const impactLabels: Record<string, string> = { high: "高", medium: "中", low: "低" };

const workspace = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const editorVisible = ref(false);
const saving = ref(false);
const form = reactive({ title: "", platform: "", type: "内容审核", impact: "medium", description: "" });

const highImpact = computed(() => records.value.filter(record => record.fields.impact === "high" && record.status !== "acted").length);
const typeStats = computed(() => {
  const counts = new Map<string, number>();
  for (const record of records.value) {
    const type = String(record.fields.type ?? "其他");
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  return [...counts.entries()].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count);
});

function countByStatus(status: string) {
  return records.value.filter(record => record.status === status).length;
}

function statusText(status: string) { return statusLabels[status] ?? status; }
function statusTag(status: string) { return status === "acted" ? "success" : status === "assessed" ? "primary" : "warning"; }
function impactText(value: unknown) { return impactLabels[String(value)] ?? "中"; }
function impactTag(value: unknown) { return value === "high" ? "danger" : value === "medium" ? "warning" : "info"; }

async function save() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (!form.title.trim()) { ElMessage.warning("请填写政策标题"); return; }
  saving.value = true;
  try {
    await addBusinessRecord(directory, "policy", {
      title: form.title.trim(),
      status: "tracking",
      fields: { platform: form.platform.trim(), type: form.type, impact: form.impact, description: form.description.trim() },
    });
    Object.assign(form, { title: "", platform: "", type: "内容审核", impact: "medium", description: "" });
    editorVisible.value = false;
    await reload();
    ElMessage.success("政策已登记");
  } catch (error) {
    ElMessage.error(`登记失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    saving.value = false;
  }
}

async function advance(id: string, status: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  await updateBusinessRecord(directory, "policy", id, { status });
  await reload();
}

async function remove(id: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  await removeBusinessRecord(directory, "policy", id);
  await reload();
}

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  try {
    records.value = (await readBusinessRecords(directory, "policy")).reverse();
  } catch (error) {
    ElMessage.error(`加载失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

onMounted(reload);
</script>

<style scoped lang="scss">
.policyPanel {
  height: 100%;
  overflow: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.plHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  .plTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .plSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.plStats {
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

.plSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;

  h3 { margin: 0 0 10px; font-size: 14px; }
}

.typeTags { display: flex; flex-wrap: wrap; gap: 8px; }
.typeTag { margin: 0; }

.formRow { display: flex; gap: 12px; }
.formCol { flex: 1; }
</style>
