<template>
  <div class="schedulePanel">
    <inboxBanner module="schedule" :directory="directory" @read="reload" />
    <header class="scHeader">
      <div>
        <h2 class="scTitle">档期排播</h2>
        <p class="scSubtitle">排播登记 · 制作进度 5 档 · 月度排播双图</p>
      </div>
      <el-button size="small" type="primary" :icon="Plus" @click="editorVisible = true">登记排播</el-button>
    </header>

    <div class="scStats">
      <div class="statCard"><span class="statValue">{{ records.length }}</span><span class="statLabel">排播总数</span></div>
      <div class="statCard"><span class="statValue">{{ upcomingCount }}</span><span class="statLabel">待上线</span></div>
      <div class="statCard"><span class="statValue danger">{{ conflictCount }}</span><span class="statLabel">紧张/延期</span></div>
      <div class="statCard"><span class="statValue">{{ releasedCount }}</span><span class="statLabel">已上线</span></div>
    </div>

    <section class="scSection">
      <h3>月度排播（按上线日期）</h3>
      <div class="monthlyChart">
        <div v-for="month in launchStats" :key="month.key" class="monthCol" :title="`${month.key}：${month.count} 部`">
          <div class="monthBar launch" :style="{ height: `${(month.count / monthMax) * 120}px` }" />
          <span class="monthLabel">{{ month.key.slice(5) }}</span>
        </div>
      </div>
    </section>

    <section class="scSection">
      <h3>月度登记（按登记时间）</h3>
      <div class="monthlyChart">
        <div v-for="month in createdStats" :key="month.key" class="monthCol" :title="`${month.key}：${month.count} 条`">
          <div class="monthBar created" :style="{ height: `${(month.count / monthMax) * 120}px` }" />
          <span class="monthLabel">{{ month.key.slice(5) }}</span>
        </div>
      </div>
    </section>

    <section class="scSection">
      <h3>排播列表</h3>
      <el-table :data="records" size="small" border empty-text="暂无排播，点击右上角登记">
        <el-table-column prop="title" label="项目" min-width="150" show-overflow-tooltip />
        <el-table-column label="上线日期" width="110">
          <template #default="{ row }">{{ row.fields.launchDate || "未定" }}</template>
        </el-table-column>
        <el-table-column label="平台" width="90">
          <template #default="{ row }">{{ row.fields.platform }}</template>
        </el-table-column>
        <el-table-column label="制作进度" width="100">
          <template #default="{ row }"><el-tag size="small" effect="plain">{{ row.fields.progress }}</el-tag></template>
        </el-table-column>
        <el-table-column label="健康度" width="90">
          <template #default="{ row }"><el-tag size="small" :type="healthTag(row.fields.health)">{{ row.fields.health }}</el-tag></template>
        </el-table-column>
        <el-table-column label="冲突说明" min-width="150" show-overflow-tooltip>
          <template #default="{ row }">{{ row.fields.conflictNote || "—" }}</template>
        </el-table-column>
        <el-table-column label="操作" width="150">
          <template #default="{ row }">
            <el-button v-if="row.status !== 'released'" size="small" text type="success" @click="markReleased(row.id)">已上线</el-button>
            <el-button size="small" text type="danger" @click="remove(row.id)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>

    <el-dialog v-model="editorVisible" title="登记档期排播" width="min(560px, calc(100vw - 32px))">
      <el-form label-position="top" size="small">
        <el-form-item label="项目名称"><el-input v-model="form.title" /></el-form-item>
        <div class="formRow">
          <el-form-item label="上线日期（YYYY-MM）" class="formCol"><el-input v-model="form.launchDate" placeholder="2026-01" /></el-form-item>
          <el-form-item label="平台" class="formCol">
            <el-select v-model="form.platform"><el-option v-for="platform in platforms" :key="platform" :label="platform" :value="platform" /></el-select>
          </el-form-item>
        </div>
        <div class="formRow">
          <el-form-item label="制作进度" class="formCol">
            <el-select v-model="form.progress"><el-option v-for="item in progressOptions" :key="item" :label="item" :value="item" /></el-select>
          </el-form-item>
          <el-form-item label="健康度" class="formCol">
            <el-select v-model="form.health"><el-option label="正常" value="正常" /><el-option label="紧张" value="紧张" /><el-option label="延期" value="延期" /></el-select>
          </el-form-item>
        </div>
        <div class="formRow">
          <el-form-item label="关联剧集（可选）" class="formCol">
            <el-input v-model="form.episodeId" placeholder="如 ep01" />
          </el-form-item>
          <el-form-item label="发布指纹（可选）" class="formCol">
            <el-input v-model="form.releaseFingerprint" placeholder="发布阶段生成，用于双向关联" />
          </el-form-item>
        </div>
        <el-form-item label="冲突说明（健康度非正常时必填）">
          <el-input v-model="form.conflictNote" type="textarea" :rows="2" resize="vertical" placeholder="资源冲突、人员档期或延期原因" />
        </el-form-item>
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

const platforms = ["红果", "番茄", "抖音", "快手", "B站"];
const progressOptions = ["筹备", "制作中", "后期", "待上线", "已上线"];

const workspace = useWorkspaceStore();
const directory = computed(() => workspace.project?.directory);
const records = ref<BusinessRecord[]>([]);
const editorVisible = ref(false);
const saving = ref(false);
const form = reactive({
  title: "", launchDate: "", platform: "红果", progress: "筹备", health: "正常", conflictNote: "",
  episodeId: "", releaseFingerprint: "",
});

const upcomingCount = computed(() => records.value.filter(record => record.status !== "released").length);
const releasedCount = computed(() => records.value.filter(record => record.status === "released").length);
const conflictCount = computed(() => records.value.filter(record => record.fields.health !== "正常" && record.status !== "released").length);

function lastMonths() {
  const months: { key: string; count: number }[] = [];
  const now = new Date();
  for (let offset = 11; offset >= 0; offset -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    months.push({ key: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`, count: 0 });
  }
  return months;
}

const launchStats = computed(() => {
  const months = lastMonths();
  for (const record of records.value) {
    const key = String(record.fields.launchDate ?? "").slice(0, 7);
    const month = months.find(item => item.key === key);
    if (month) month.count += 1;
  }
  return months;
});

const createdStats = computed(() => {
  const months = lastMonths();
  for (const record of records.value) {
    const key = new Date(record.createdAt).toISOString().slice(0, 7);
    const month = months.find(item => item.key === key);
    if (month) month.count += 1;
  }
  return months;
});

const monthMax = computed(() => Math.max(1, ...launchStats.value.map(month => month.count), ...createdStats.value.map(month => month.count)));

function healthTag(value: unknown) { return value === "正常" ? "success" : value === "延期" ? "danger" : "warning"; }

async function save() {
  if (!directory.value) { ElMessage.warning("请先选择工作目录"); return; }
  if (!form.title.trim()) { ElMessage.warning("请填写项目名称"); return; }
  if (form.launchDate && !/^\d{4}-\d{2}$/.test(form.launchDate)) { ElMessage.warning("上线日期格式须为 YYYY-MM，如 2026-01"); return; }
  if (form.health !== "正常" && !form.conflictNote.trim()) { ElMessage.warning("健康度为紧张/延期时必须填写冲突说明"); return; }
  saving.value = true;
  try {
    await addBusinessRecord(directory.value, "schedule", {
      title: form.title.trim(),
      status: form.progress === "已上线" ? "released" : "scheduled",
      fields: {
        platform: form.platform,
        launchDate: form.launchDate,
        progress: form.progress,
        health: form.health,
        conflictNote: form.conflictNote.trim(),
        contentRef: {
          projectRef: workspace.project?.name ?? "未命名项目",
          ...(form.episodeId.trim() ? { episodeId: form.episodeId.trim() } : {}),
        },
        ...(form.releaseFingerprint.trim() ? { releaseFingerprint: form.releaseFingerprint.trim() } : {}),
      },
    });
    Object.assign(form, { title: "", launchDate: "", platform: "红果", progress: "筹备", health: "正常", conflictNote: "" });
    editorVisible.value = false;
    await reload();
  } catch (error) {
    ElMessage.error(`登记失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    saving.value = false;
  }
}

async function markReleased(id: string) {
  if (!directory.value) return;
  const record = records.value.find(item => item.id === id);
  await updateBusinessRecord(directory.value, "schedule", id, { status: "released", fields: { ...(record?.fields ?? {}), progress: "已上线" } });
  await reload();
}

async function remove(id: string) {
  if (!directory.value) return;
  await removeBusinessRecord(directory.value, "schedule", id);
  await reload();
}

async function reload() {
  if (!directory.value) return;
  try {
    records.value = (await readBusinessRecords(directory.value, "schedule")).reverse();
  } catch (error) {
    ElMessage.error(`加载失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

onMounted(reload);
</script>

<style scoped lang="scss">
.schedulePanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.scHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  .scTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .scSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.scStats {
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

.scSection {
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

  .monthBar { width: 60%; border-radius: 3px 3px 0 0; min-height: 2px; }
  .monthBar.launch { background: var(--el-color-primary); }
  .monthBar.created { background: var(--el-color-success); }
  .monthLabel { font-size: 10px; color: var(--el-text-color-secondary); }
}

.formRow { display: flex; gap: 12px; }
.formCol { flex: 1; }
</style>
