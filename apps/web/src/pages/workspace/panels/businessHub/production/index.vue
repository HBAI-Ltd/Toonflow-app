<template>
  <div class="productionPanel">
    <header class="pdHeader">
      <div>
        <h2 class="pdTitle">制片协同</h2>
        <p class="pdSubtitle">7 阶段任务板 · 负载与逾期警示</p>
      </div>
      <el-button size="small" type="primary" :icon="Plus" @click="editorVisible = true">新建任务</el-button>
    </header>

    <div class="pdStats">
      <div class="statCard"><span class="statValue">{{ records.length }}</span><span class="statLabel">任务总数</span></div>
      <div class="statCard"><span class="statValue danger">{{ overdueCount }}</span><span class="statLabel">已逾期</span></div>
      <div class="statCard"><span class="statValue">{{ countByStatus("doing") }}</span><span class="statLabel">进行中</span></div>
      <div class="statCard"><span class="statValue">{{ countByStatus("done") }}</span><span class="statLabel">已完成</span></div>
    </div>

    <section v-if="workload.length" class="pdSection">
      <h3>负责人负载 Top5</h3>
      <div class="workloadBars">
        <div v-for="item in workload" :key="item.assignee" class="workloadRow">
          <span class="workloadName">{{ item.assignee }}</span>
          <div class="workloadTrack"><div class="workloadFill" :class="{ danger: item.count >= 5 }" :style="{ width: `${(item.count / workload[0]!.count) * 100}%` }" /></div>
          <span class="workloadCount">{{ item.count }}</span>
        </div>
      </div>
    </section>

    <div class="stageBoard">
      <section v-for="stage in stages" :key="stage" class="stageColumn">
        <h3>{{ stage }}<span class="stageCount">{{ tasksOf(stage).length }}</span></h3>
        <div v-for="task in tasksOf(stage)" :key="task.id" class="taskCard" :class="{ overdue: isOverdue(task), blocked: task.status === 'blocked' }">
          <strong>{{ task.title }}</strong>
          <div class="taskMeta">
            <span>{{ task.fields.assignee || "未分配" }}</span>
            <span v-if="task.fields.dueAt">{{ formatDue(task.fields.dueAt) }}</span>
          </div>
          <div class="taskActions">
            <el-tag size="small" :type="statusTag(task.status)">{{ statusText(task.status) }}</el-tag>
            <el-button v-if="task.status !== 'done'" size="small" text type="primary" @click="advance(task)">{{ nextLabel(task.status) }}</el-button>
            <el-button size="small" text type="danger" @click="remove(task.id)">删除</el-button>
          </div>
        </div>
        <p v-if="!tasksOf(stage).length" class="stageEmpty">无任务</p>
      </section>
    </div>

    <el-dialog v-model="editorVisible" title="新建制片任务" width="min(520px, calc(100vw - 32px))">
      <el-form label-position="top" size="small">
        <el-form-item label="任务名称"><el-input v-model="form.title" /></el-form-item>
        <div class="formRow">
          <el-form-item label="阶段" class="formCol">
            <el-select v-model="form.stage"><el-option v-for="stage in stages" :key="stage" :label="stage" :value="stage" /></el-select>
          </el-form-item>
          <el-form-item label="负责人" class="formCol"><el-input v-model="form.assignee" /></el-form-item>
        </div>
        <div class="formRow">
          <el-form-item label="截止日期" class="formCol"><el-date-picker v-model="form.dueAt" type="date" value-format="x" class="duePicker" /></el-form-item>
          <el-form-item label="预算（元）" class="formCol"><el-input-number v-model="form.budget" :min="0" :max="10000000" /></el-form-item>
        </div>
      </el-form>
      <template #footer>
        <el-button size="small" @click="editorVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="save">创建</el-button>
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

const stages = ["选题", "剧本", "分镜", "资产", "配音", "剪辑", "发布"];
const statusLabels: Record<string, string> = { todo: "待办", doing: "进行中", blocked: "阻塞", done: "完成" };
const nextLabels: Record<string, string> = { todo: "开始", doing: "完成", blocked: "解除阻塞" };

const workspace = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const editorVisible = ref(false);
const saving = ref(false);
const form = reactive({ title: "", stage: "选题", assignee: "", dueAt: "", budget: 0 });

const overdueCount = computed(() => records.value.filter(isOverdue).length);
const workload = computed(() => {
  const counts = new Map<string, number>();
  for (const record of records.value) {
    if (record.status === "done") continue;
    const assignee = String(record.fields.assignee ?? "").trim() || "未分配";
    counts.set(assignee, (counts.get(assignee) ?? 0) + 1);
  }
  return [...counts.entries()].map(([assignee, count]) => ({ assignee, count })).sort((a, b) => b.count - a.count).slice(0, 5);
});

function tasksOf(stage: string) {
  return records.value.filter(record => record.fields.stage === stage);
}

function countByStatus(status: string) { return records.value.filter(record => record.status === status).length; }
function statusText(status: string) { return statusLabels[status] ?? status; }
function statusTag(status: string) { return status === "done" ? "success" : status === "blocked" ? "danger" : status === "doing" ? "primary" : "info"; }
function nextLabel(status: string) { return nextLabels[status] ?? "推进"; }

/** 时间戳兼容数字/数字字符串/ISO 三种历史形态 */
function normalizeTs(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const num = Number(value);
    if (!Number.isNaN(num) && num > 0) return num;
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

function isOverdue(task: BusinessRecord) {
  const due = normalizeTs(task.fields.dueAt);
  return due > 0 && due < Date.now() && task.status !== "done";
}

function formatDue(value: unknown) {
  const due = normalizeTs(value);
  return due ? `截止 ${new Date(due).toLocaleDateString()}` : "";
}

async function save() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (!form.title.trim()) { ElMessage.warning("请填写任务名称"); return; }
  saving.value = true;
  try {
    await addBusinessRecord(directory, "production", {
      title: form.title.trim(),
      status: "todo",
      fields: { stage: form.stage, assignee: form.assignee.trim(), dueAt: form.dueAt ? Number(form.dueAt) : 0, budget: form.budget },
    });
    Object.assign(form, { title: "", stage: "选题", assignee: "", dueAt: "", budget: 0 });
    editorVisible.value = false;
    await reload();
  } catch (error) {
    ElMessage.error(`创建失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    saving.value = false;
  }
}

async function advance(task: BusinessRecord) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  const next = task.status === "todo" ? "doing" : task.status === "blocked" ? "doing" : "done";
  await updateBusinessRecord(directory, "production", task.id, { status: next });
  await reload();
}

async function remove(id: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  await removeBusinessRecord(directory, "production", id);
  await reload();
}

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  try {
    records.value = (await readBusinessRecords(directory, "production")).reverse();
  } catch (error) {
    ElMessage.error(`加载失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

onMounted(reload);
</script>

<style scoped lang="scss">
.productionPanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pdHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  .pdTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .pdSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.pdStats {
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

.pdSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;

  h3 { margin: 0 0 10px; font-size: 14px; }
}

.workloadBars {
  display: flex;
  flex-direction: column;
  gap: 6px;

  .workloadRow { display: flex; align-items: center; gap: 8px; font-size: 12px; }
  .workloadName { width: 90px; flex-shrink: 0; }
  .workloadTrack { flex: 1; height: 10px; border-radius: 5px; background: var(--el-fill-color); overflow: hidden; }
  .workloadFill { height: 100%; border-radius: 5px; background: var(--el-color-primary); }
  .workloadFill.danger { background: var(--el-color-danger); }
  .workloadCount { width: 24px; text-align: right; color: var(--el-text-color-secondary); }
}

.stageBoard {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
  gap: 10px;
  align-items: start;

  .stageColumn {
    border: 1px solid var(--el-border-color-light);
    border-radius: 10px;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;

    h3 { margin: 0; font-size: 13px; display: flex; justify-content: space-between; }
    .stageCount { color: var(--el-text-color-secondary); font-weight: 400; }
    .stageEmpty { margin: 0; font-size: 12px; color: var(--el-text-color-placeholder); }
  }

  .taskCard {
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 8px;
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 12px;

    &.overdue { border-color: var(--el-color-danger); background: var(--el-color-danger-light-9); }
    &.blocked { border-color: var(--el-color-warning); }

    .taskMeta { display: flex; justify-content: space-between; gap: 6px; color: var(--el-text-color-secondary); flex-wrap: wrap; }
    .taskActions { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
  }
}

.formRow { display: flex; gap: 12px; }
.formCol { flex: 1; }
.duePicker { width: 100%; }
</style>
