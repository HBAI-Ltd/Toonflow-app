<template>
  <div class="seriesPanel">
    <header class="srHeader">
      <div>
        <h2 class="srTitle">系列规划</h2>
        <p class="srSubtitle">4 类系列企划 · 一致性检查 · 四段流转</p>
      </div>
      <el-button size="small" type="primary" :icon="Plus" @click="editorVisible = true">新建系列</el-button>
    </header>

    <div class="srStats">
      <div class="statCard"><span class="statValue">{{ records.length }}</span><span class="statLabel">系列总数</span></div>
      <div class="statCard"><span class="statValue">{{ countByStatus("released") }}</span><span class="statLabel">已发布</span></div>
      <div class="statCard"><span class="statValue">{{ consistentCount }}</span><span class="statLabel">一致性全通过</span></div>
      <div class="statCard"><span class="statValue">{{ countByStatus("producing") }}</span><span class="statLabel">制作中</span></div>
    </div>

    <section class="srSection">
      <h3>系列列表</h3>
      <el-table :data="records" size="small" border empty-text="暂无系列企划">
        <el-table-column prop="title" label="系列" min-width="160" show-overflow-tooltip />
        <el-table-column label="类型" width="100"><template #default="{ row }">{{ row.fields.category }}</template></el-table-column>
        <el-table-column label="一致性" width="130">
          <template #default="{ row }">
            <el-tag size="small" :type="checkCount(row as BusinessRecord) === 4 ? 'success' : 'warning'">{{ checkCount(row as BusinessRecord) }}/4 通过</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }"><el-tag size="small" :type="statusTag(row.status)">{{ statusText(row.status) }}</el-tag></template>
        </el-table-column>
        <el-table-column label="操作" width="260">
          <template #default="{ row }">
            <el-button size="small" text type="primary" @click="openDetail(row as BusinessRecord)">一致性</el-button>
            <el-button v-if="row.status !== 'released'" size="small" text type="success" @click="advance(row.id, row.status)">{{ nextLabel(row.status) }}</el-button>
            <el-button size="small" text type="danger" @click="remove(row.id)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>

    <el-dialog v-model="editorVisible" title="新建系列企划" width="min(560px, calc(100vw - 32px))">
      <el-form label-position="top" size="small">
        <el-form-item label="系列名称"><el-input v-model="form.title" placeholder="如：《逆袭人生》第二季" /></el-form-item>
        <el-form-item label="类型">
          <el-radio-group v-model="form.category">
            <el-radio-button v-for="item in categories" :key="item" :value="item">{{ item }}</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="系列一致性检查">
          <el-checkbox-group v-model="form.checks">
            <el-checkbox value="总纲">总纲已统一</el-checkbox>
            <el-checkbox value="时间线">时间线无冲突</el-checkbox>
            <el-checkbox value="复用资产">复用资产已登记</el-checkbox>
            <el-checkbox value="主线角色">主线角色一致</el-checkbox>
          </el-checkbox-group>
        </el-form-item>
        <el-form-item label="企划说明"><el-input v-model="form.note" type="textarea" :rows="3" resize="vertical" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="editorVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="save">创建</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="detailVisible" :title="`${detail?.title ?? ''} · 一致性`" width="min(480px, calc(100vw - 32px))">
      <el-checkbox-group v-if="detail" v-model="detailChecks">
        <el-checkbox v-for="item in checkItems" :key="item" :value="item" class="detailCheck">{{ item }}</el-checkbox>
      </el-checkbox-group>
      <template #footer>
        <el-button size="small" @click="detailVisible = false">关闭</el-button>
        <el-button size="small" type="primary" @click="saveDetail">保存</el-button>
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

const categories = ["续集", "衍生", "宇宙", "角色前传"];
const checkItems = ["总纲", "时间线", "复用资产", "主线角色"];
const statusFlow = ["planning", "writing", "producing", "released"];
const statusLabels: Record<string, string> = { planning: "规划中", writing: "编剧期", producing: "制作期", released: "已发布" };
const nextLabels: Record<string, string> = { planning: "进入编剧", writing: "进入制作", producing: "发布" };

const workspace = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const editorVisible = ref(false);
const detailVisible = ref(false);
const detail = ref<BusinessRecord>();
const detailChecks = ref<string[]>([]);
const saving = ref(false);
const form = reactive({ title: "", category: "续集", checks: [] as string[], note: "" });

const consistentCount = computed(() => records.value.filter(record => (record.fields.checks as string[] ?? []).length === 4).length);

function countByStatus(status: string) { return records.value.filter(record => record.status === status).length; }
function statusText(status: string) { return statusLabels[status] ?? status; }
function statusTag(status: string) { return status === "released" ? "success" : status === "producing" ? "primary" : "info"; }
function nextLabel(status: string) { return nextLabels[status] ?? "推进"; }
function checkCount(record: BusinessRecord) { return (record.fields.checks as string[] ?? []).length; }

async function save() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (!form.title.trim()) { ElMessage.warning("请填写系列名称"); return; }
  saving.value = true;
  try {
    await addBusinessRecord(directory, "series", {
      title: form.title.trim(),
      status: "planning",
      fields: { category: form.category, checks: [...form.checks], note: form.note.trim() },
    });
    Object.assign(form, { title: "", category: "续集", checks: [], note: "" });
    editorVisible.value = false;
    await reload();
  } catch (error) {
    ElMessage.error(`创建失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    saving.value = false;
  }
}

function openDetail(record: BusinessRecord) {
  detail.value = record;
  detailChecks.value = [...(record.fields.checks as string[] ?? [])];
  detailVisible.value = true;
}

async function saveDetail() {
  const directory = workspace.project?.directory;
  if (!directory || !detail.value) return;
  await updateBusinessRecord(directory, "series", detail.value.id, { fields: { ...detail.value.fields, checks: [...detailChecks.value] } });
  detailVisible.value = false;
  await reload();
}

async function advance(id: string, status: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  const next = statusFlow[statusFlow.indexOf(status) + 1];
  if (!next) return;
  await updateBusinessRecord(directory, "series", id, { status: next });
  await reload();
}

async function remove(id: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  await removeBusinessRecord(directory, "series", id);
  await reload();
}

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  try {
    records.value = (await readBusinessRecords(directory, "series")).reverse();
  } catch (error) {
    ElMessage.error(`加载失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

onMounted(reload);
</script>

<style scoped lang="scss">
.seriesPanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.srHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  .srTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .srSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.srStats {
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

.srSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;

  h3 { margin: 0 0 10px; font-size: 14px; }
}

.detailCheck { display: flex; margin-bottom: 6px; }
</style>
