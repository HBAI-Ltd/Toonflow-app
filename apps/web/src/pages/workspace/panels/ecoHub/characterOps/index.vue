<template>
  <div class="charOpsPanel">
    <header class="coHeader">
      <div>
        <h2 class="coTitle">角色运营</h2>
        <p class="coSubtitle">AI 角色运营档案 · 4 类衍生需求池 · 同名同分类合并</p>
      </div>
      <el-button size="small" type="primary" :icon="Plus" @click="editorVisible = true">登记衍生需求</el-button>
    </header>

    <div class="coStats">
      <div class="statCard"><span class="statValue">{{ records.length }}</span><span class="statLabel">运营条目</span></div>
      <div class="statCard"><span class="statValue">{{ roleCount }}</span><span class="statLabel">覆盖角色</span></div>
      <div class="statCard"><span class="statValue">{{ totalDemands }}</span><span class="statLabel">需求总数</span></div>
      <div class="statCard"><span class="statValue">{{ profiledCount }}</span><span class="statLabel">已建档案</span></div>
    </div>

    <section v-if="recentApplied.length" class="coSection">
      <h3>最近 AI 档案应用</h3>
      <div class="appliedList">
        <div v-for="record in recentApplied" :key="record.id" class="appliedItem">
          <strong>{{ record.fields.role }}</strong>
          <span class="appliedCategory">{{ record.fields.category }}</span>
          <span class="appliedTime">{{ new Date(record.updatedAt).toLocaleString() }}</span>
        </div>
      </div>
    </section>

    <section class="coSection">
      <h3>衍生需求池</h3>
      <el-table :data="records" size="small" border empty-text="暂无衍生需求">
        <el-table-column label="角色" width="120"><template #default="{ row }">{{ row.fields.role }}</template></el-table-column>
        <el-table-column label="类别" width="90"><template #default="{ row }">{{ row.fields.category }}</template></el-table-column>
        <el-table-column label="需求" min-width="200">
          <template #default="{ row }">{{ (row.fields.demands as string[] ?? []).join("；") }}</template>
        </el-table-column>
        <el-table-column label="合并次数" width="90" align="right"><template #default="{ row }">{{ row.fields.refs }}</template></el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }"><el-tag size="small" :type="statusTag(row.status)">{{ statusText(row.status) }}</el-tag></template>
        </el-table-column>
        <el-table-column label="操作" width="250">
          <template #default="{ row }">
            <el-button size="small" text type="primary" :loading="aiLoadingId === row.id" @click="generateProfile(row as BusinessRecord)">AI 档案</el-button>
            <el-button v-if="row.status !== 'operating'" size="small" text type="success" @click="advance(row.id, row.status)">{{ row.status === 'researching' ? '筹备' : '运营' }}</el-button>
            <el-button size="small" text type="danger" @click="remove(row.id)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>

    <el-dialog v-model="profileVisible" :title="`${profileRecord ? String(profileRecord.fields.role) : ''} · AI 运营档案`" width="min(640px, calc(100vw - 32px))">
      <pre class="profileText">{{ profileText }}</pre>
      <template #footer>
        <el-button size="small" @click="profileVisible = false">关闭</el-button>
        <el-button size="small" type="primary" @click="applyProfile">应用档案</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="editorVisible" title="登记衍生需求" width="min(520px, calc(100vw - 32px))">
      <el-form label-position="top" size="small">
        <div class="formRow">
          <el-form-item label="角色名" class="formCol"><el-input v-model="form.role" /></el-form-item>
          <el-form-item label="衍生类别" class="formCol">
            <el-select v-model="form.category"><el-option v-for="item in categories" :key="item" :label="item" :value="item" /></el-select>
          </el-form-item>
        </div>
        <el-form-item label="需求描述"><el-input v-model="form.demand" type="textarea" :rows="3" resize="vertical" placeholder="如：Q 版手办 / 主题咖啡店 / 角色生日海报 / 声优见面会" /></el-form-item>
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
import { requestAgentText } from "@/lib/agentText";

const categories = ["商品", "空间", "宣传", "演出"];
const statusLabels: Record<string, string> = { researching: "调研中", preparing: "筹备中", operating: "运营中", paused: "已暂停" };

const workspace = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const editorVisible = ref(false);
const saving = ref(false);
const profileVisible = ref(false);
const profileRecord = ref<BusinessRecord>();
const profileText = ref("");
const aiLoadingId = ref("");
const form = reactive({ role: "", category: "商品", demand: "" });

const roleCount = computed(() => new Set(records.value.map(record => record.fields.role)).size);
const totalDemands = computed(() => records.value.reduce((sum, record) => sum + (record.fields.demands as string[] ?? []).length, 0));
const profiledCount = computed(() => records.value.filter(record => record.fields.profile).length);
const recentApplied = computed(() => records.value.filter(record => record.fields.profile).slice(0, 3));

function statusText(status: string) { return statusLabels[status] ?? status; }
function statusTag(status: string) { return status === "operating" ? "success" : status === "paused" ? "info" : "primary"; }

async function save() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (!form.role.trim() || !form.demand.trim()) { ElMessage.warning("请填写角色名与需求描述"); return; }
  saving.value = true;
  try {
    const all = await readBusinessRecords(directory, "characterOps");
    // 同名同分类合并：需求追加到既有条目并累计引用次数
    const existing = all.find(record => record.fields.role === form.role.trim() && record.fields.category === form.category);
    if (existing) {
      await updateBusinessRecord(directory, "characterOps", existing.id, {
        fields: { ...existing.fields, demands: [...(existing.fields.demands as string[] ?? []), form.demand.trim()], refs: Number(existing.fields.refs ?? 1) + 1 },
      });
      ElMessage.success("已合并到同角色同分类条目");
    } else {
      await addBusinessRecord(directory, "characterOps", {
        title: `${form.role.trim()} · ${form.category}`,
        status: "researching",
        fields: { role: form.role.trim(), category: form.category, demands: [form.demand.trim()], refs: 1 },
      });
      ElMessage.success("衍生需求已登记");
    }
    Object.assign(form, { role: "", demand: "" });
    editorVisible.value = false;
    await reload();
  } catch (error) {
    ElMessage.error(`登记失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    saving.value = false;
  }
}

async function generateProfile(record: BusinessRecord) {
  aiLoadingId.value = record.id;
  try {
    profileText.value = await requestAgentText([
      `你是漫剧角色运营专家。为角色「${record.fields.role}」生成运营档案。`,
      `衍生类别：${record.fields.category}；已登记需求：${(record.fields.demands as string[] ?? []).join("；")}。`,
      "输出四段：人设标签 / 粉丝画像 / 运营节奏 / 衍生方向。每段 2-3 句，纯文本。",
    ].join("\n"));
    profileRecord.value = record;
    profileVisible.value = true;
  } catch (error) {
    ElMessage.error(`AI 档案生成失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    aiLoadingId.value = "";
  }
}

async function applyProfile() {
  const directory = workspace.project?.directory;
  if (!directory || !profileRecord.value) return;
  await updateBusinessRecord(directory, "characterOps", profileRecord.value.id, {
    fields: { ...profileRecord.value.fields, profile: profileText.value },
    status: profileRecord.value.status === "researching" ? "preparing" : profileRecord.value.status,
  });
  profileVisible.value = false;
  await reload();
  ElMessage.success("档案已应用");
}

async function advance(id: string, status: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  await updateBusinessRecord(directory, "characterOps", id, { status: status === "researching" ? "preparing" : "operating" });
  await reload();
}

async function remove(id: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  await removeBusinessRecord(directory, "characterOps", id);
  await reload();
}

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  try {
    records.value = (await readBusinessRecords(directory, "characterOps")).reverse();
  } catch (error) {
    ElMessage.error(`加载失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

onMounted(reload);
</script>

<style scoped lang="scss">
.charOpsPanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.coHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  .coTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .coSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.coStats {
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

.coSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;

  h3 { margin: 0 0 10px; font-size: 14px; }
}

.appliedList {
  display: flex;
  flex-direction: column;
  gap: 6px;

  .appliedItem {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 13px;
    padding: 6px 10px;
    border-radius: 6px;
    background: var(--el-fill-color-light);

    .appliedCategory { font-size: 12px; color: var(--el-color-primary); }
    .appliedTime { margin-left: auto; font-size: 12px; color: var(--el-text-color-secondary); }
  }
}

.profileText {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: inherit;
  font-size: 13px;
  line-height: 1.7;
  max-height: 420px;
  overflow: auto;
}

.formRow { display: flex; gap: 12px; }
.formCol { flex: 1; }
</style>
