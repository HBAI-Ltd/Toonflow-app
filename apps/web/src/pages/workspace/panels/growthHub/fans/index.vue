<template>
  <div class="fansPanel">
    <header class="fnHeader">
      <div>
        <h2 class="fnTitle">粉丝互动</h2>
        <p class="fnSubtitle">5 类运营动作 · 健康度自检 · 涨粉与参与度</p>
      </div>
      <el-button size="small" :icon="Refresh" :loading="loading" @click="reload">刷新</el-button>
    </header>

    <div class="fnStats">
      <div class="statCard"><span class="statValue">{{ totalFansGain.toLocaleString() }}</span><span class="statLabel">累计涨粉</span></div>
      <div class="statCard"><span class="statValue">{{ avgEngagement }}%</span><span class="statLabel">平均参与度</span></div>
      <div class="statCard"><span class="statValue">{{ runningCount }}</span><span class="statLabel">进行中动作</span></div>
      <div class="statCard"><span class="statValue">{{ redCount }}</span><span class="statLabel">健康度红</span></div>
    </div>

    <section class="fnSection">
      <h3>登记运营动作</h3>
      <div class="fnForm">
        <div class="formRow">
          <el-select v-model="form.actionType" size="small" class="actionSelect" aria-label="动作类型">
            <el-option v-for="type in actionTypes" :key="type" :label="type" :value="type" />
          </el-select>
          <el-input v-model="form.title" size="small" placeholder="动作描述，如：第 3 集评论区集中回复" class="actionTitle" />
        </div>
        <div class="formRow">
          <span class="fieldLabel">涨粉</span>
          <el-input-number v-model="form.fansGain" size="small" :min="0" :max="1000000" />
          <span class="fieldLabel">参与度 %</span>
          <el-input-number v-model="form.engagement" size="small" :min="0" :max="100" />
        </div>
        <div class="formRow">
          <el-input v-model="form.episodeId" size="small" placeholder="关联剧集（可选）" />
          <el-input v-model="form.shotId" size="small" placeholder="关联镜头（可选）" />
          <el-input v-model="form.accountId" size="small" placeholder="关联账号（可选）" />
          <el-select v-model="form.source" size="small" class="sourceSelect" aria-label="数据来源">
            <el-option label="手工" value="manual" />
            <el-option label="导入" value="import" />
            <el-option label="平台" value="platform" />
          </el-select>
        </div>
        <div class="checklistRow">
          <el-checkbox v-for="item in healthChecks" :key="item" v-model="form.checklist[item]">{{ item }}</el-checkbox>
        </div>
        <el-button type="primary" size="small" :loading="saving" @click="save">登记</el-button>
      </div>
    </section>

    <section class="fnSection">
      <h3>动作列表</h3>
      <el-table :data="records" size="small" border empty-text="暂无运营动作">
        <el-table-column label="类型" width="110">
          <template #default="{ row }">{{ row.fields.actionType }}</template>
        </el-table-column>
        <el-table-column prop="title" label="动作" min-width="180" show-overflow-tooltip />
        <el-table-column label="涨粉" width="90" align="right">
          <template #default="{ row }">{{ Number(row.fields.fansGain ?? 0).toLocaleString() }}</template>
        </el-table-column>
        <el-table-column label="参与度" width="80" align="right">
          <template #default="{ row }">{{ row.fields.engagement }}%</template>
        </el-table-column>
        <el-table-column label="内容关联" width="150">
          <template #default="{ row }">{{ relationText(row) }}</template>
        </el-table-column>
        <el-table-column label="健康度" width="90">
          <template #default="{ row }"><el-tag size="small" :type="healthOf(row.fields.checklist).tag">{{ healthOf(row.fields.checklist).text }}</el-tag></template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }"><el-tag size="small" :type="row.status === 'done' ? 'success' : 'primary'">{{ row.status === 'done' ? '已完成' : '进行中' }}</el-tag></template>
        </el-table-column>
        <el-table-column label="操作" width="190">
          <template #default="{ row }">
            <el-button size="small" text @click="inspectRelated(row)">反查</el-button>
            <el-button v-if="row.status !== 'done'" size="small" text type="success" @click="finish(row.id)">完成</el-button>
            <el-button size="small" text type="danger" @click="remove(row.id)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconRefresh as Refresh } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { byContent } from "@/lib/businessRelations";
import { addBusinessRecord, readBusinessRecords, updateBusinessRecord, removeBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";

const actionTypes = ["评论回复", "直播互动", "粉丝群运营", "抽奖活动", "二创征集"];
const healthChecks = ["及时回复", "置顶引导", "粉丝群维护", "活动跟进", "数据复盘"];

const workspace = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const loading = ref(false);
const saving = ref(false);
const form = reactive({
  actionType: actionTypes[0],
  title: "",
  fansGain: 0,
  engagement: 0,
  episodeId: "",
  shotId: "",
  accountId: "",
  source: "manual" as "manual" | "import" | "platform",
  checklist: Object.fromEntries(healthChecks.map(item => [item, false])) as Record<string, boolean>,
});

const totalFansGain = computed(() => records.value.reduce((sum, record) => sum + Number(record.fields.fansGain ?? 0), 0));
const avgEngagement = computed(() => records.value.length
  ? Math.round(records.value.reduce((sum, record) => sum + Number(record.fields.engagement ?? 0), 0) / records.value.length)
  : 0);
const runningCount = computed(() => records.value.filter(record => record.status !== "done").length);
const redCount = computed(() => records.value.filter(record => healthOf(record.fields.checklist).tag === "danger").length);

/** 健康度本地规则：5 项全勾绿 / ≥3 黄 / 否则红 */
function healthOf(checklist: unknown): { tag: "success" | "warning" | "danger"; text: string } {
  const checked = healthChecks.filter(item => (checklist as Record<string, boolean> | undefined)?.[item] === true).length;
  if (checked === 5) return { tag: "success", text: "绿" };
  if (checked >= 3) return { tag: "warning", text: "黄" };
  return { tag: "danger", text: "红" };
}

function relationText(row: { fields?: Record<string, unknown> }) {
  const ref = row.fields?.contentRef as { episodeId?: string; shotId?: string; accountId?: string } | undefined;
  if (!ref) return "—";
  const parts = [ref.episodeId, ref.shotId, ref.accountId].filter(Boolean);
  return parts.length ? parts.join(" / ") : "仅项目";
}

async function inspectRelated(row: { fields?: Record<string, unknown> }) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  const ref = row.fields?.contentRef as { projectRef?: string; episodeId?: string; shotId?: string; accountId?: string } | undefined;
  if (!ref?.projectRef) { ElMessage.info("该动作未关联内容"); return; }
  const modules = ["fans", "audience", "crisis", "release", "schedule", "accountMatrix"] as const;
  const recordsByModule: Record<string, BusinessRecord[]> = {};
  for (const module of modules) recordsByModule[module] = await readBusinessRecords(directory, module);
  const matches = byContent(recordsByModule, {
    projectRef: ref.projectRef,
    episodeId: ref.episodeId,
    shotId: ref.shotId,
    accountId: ref.accountId,
  });
  await ElMessageBox.alert(
    matches.length ? matches.map(item => `${item.module}：${item.record.title}`).join("\n") : "未找到关联动作",
    "相关动作",
  );
}

async function save() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (!form.title.trim()) { ElMessage.warning("请填写动作描述"); return; }
  saving.value = true;
  try {
    await addBusinessRecord(directory, "fans", {
      title: form.title.trim(),
      status: "running",
      fields: {
        actionType: form.actionType,
        fansGain: form.fansGain,
        engagement: Math.min(100, Math.max(0, form.engagement)),
        checklist: { ...form.checklist },
        source: form.source,
        contentRef: {
          projectRef: workspace.project?.name ?? "未命名项目",
          ...(form.episodeId.trim() ? { episodeId: form.episodeId.trim() } : {}),
          ...(form.shotId.trim() ? { shotId: form.shotId.trim() } : {}),
          ...(form.accountId.trim() ? { accountId: form.accountId.trim() } : {}),
        },
      },
    });
    form.title = "";
    form.fansGain = 0;
    form.engagement = 0;
    for (const item of healthChecks) form.checklist[item] = false;
    await reload();
  } catch (error) {
    ElMessage.error(`登记失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    saving.value = false;
  }
}

async function finish(id: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  await updateBusinessRecord(directory, "fans", id, { status: "done" });
  await reload();
}

async function remove(id: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  await removeBusinessRecord(directory, "fans", id);
  await reload();
}

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  loading.value = true;
  try {
    records.value = (await readBusinessRecords(directory, "fans")).reverse();
  } catch (error) {
    ElMessage.error(`加载失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    loading.value = false;
  }
}

onMounted(reload);
</script>

<style scoped lang="scss">
.fansPanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.fnHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  .fnTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .fnSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.fnStats {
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

.fnSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;

  h3 { margin: 0 0 10px; font-size: 14px; }
}

.fnForm {
  display: flex;
  flex-direction: column;
  gap: 10px;

  .formRow { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .actionSelect { width: 140px; }
  .actionTitle { flex: 1; min-width: 220px; }
  .fieldLabel { font-size: 12px; color: var(--el-text-color-secondary); }
  .checklistRow { display: flex; flex-wrap: wrap; gap: 4px 12px; }
}
</style>
