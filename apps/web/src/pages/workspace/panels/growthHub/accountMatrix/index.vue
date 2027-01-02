<template>
  <div class="accountPanel">
    <header class="acHeader">
      <div>
        <h2 class="acTitle">账号矩阵</h2>
        <p class="acSubtitle">9 平台账号 · 认证/同步/健康三态 · 粉丝汇总</p>
      </div>
      <el-button size="small" type="primary" :icon="Plus" @click="editorVisible = true">登记账号</el-button>
    </header>

    <div class="acStats">
      <div class="statCard"><span class="statValue">{{ records.length }}</span><span class="statLabel">账号总数</span></div>
      <div class="statCard"><span class="statValue">{{ formatFans(totalFans) }}</span><span class="statLabel">累计粉丝</span></div>
      <div class="statCard"><span class="statValue danger">{{ riskCount }}</span><span class="statLabel">风险账号</span></div>
      <div class="statCard"><span class="statValue danger">{{ dormantCount }}</span><span class="statLabel">停更账号</span></div>
    </div>

    <el-alert v-if="riskCount || dormantCount" type="error" :closable="false" show-icon :title="warningText" />

    <section class="acSection">
      <h3>账号列表</h3>
      <el-table :data="records" size="small" border empty-text="暂无账号，点击右上角登记">
        <el-table-column prop="title" label="账号" min-width="150" show-overflow-tooltip />
        <el-table-column label="平台" width="100">
          <template #default="{ row }">{{ row.fields.platform }}</template>
        </el-table-column>
        <el-table-column label="类型" width="90">
          <template #default="{ row }">{{ row.fields.accountType }}</template>
        </el-table-column>
        <el-table-column label="粉丝" width="90" align="right">
          <template #default="{ row }">{{ formatFans(Number(row.fields.fans ?? 0)) }}</template>
        </el-table-column>
        <el-table-column label="认证" width="90">
          <template #default="{ row }"><el-tag size="small" :type="row.fields.verified === '已认证' ? 'success' : 'info'" effect="plain">{{ row.fields.verified }}</el-tag></template>
        </el-table-column>
        <el-table-column label="同步" width="80">
          <template #default="{ row }"><el-tag size="small" :type="row.fields.syncStatus === '正常' ? 'success' : row.fields.syncStatus === '中断' ? 'danger' : 'warning'" effect="plain">{{ row.fields.syncStatus }}</el-tag></template>
        </el-table-column>
        <el-table-column label="健康" width="80">
          <template #default="{ row }"><el-tag size="small" :type="row.fields.health === '健康' ? 'success' : 'danger'">{{ row.fields.health }}</el-tag></template>
        </el-table-column>
        <el-table-column label="来源" width="90">
          <template #default="{ row }">{{ sourceLabel(row.fields.source) }}</template>
        </el-table-column>
        <el-table-column label="时效" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="staleState(row).stale ? 'warning' : 'success'" effect="plain">{{ staleState(row).label }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }">{{ statusText(row.status) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="150">
          <template #default="{ row }">
            <el-button v-if="row.status === 'opened'" size="small" text type="warning" @click="advance(row.id, 'paused')">暂停</el-button>
            <el-button v-if="row.status === 'paused'" size="small" text type="success" @click="advance(row.id, 'opened')">恢复</el-button>
            <el-button v-if="row.status !== 'closed'" size="small" text type="danger" @click="advance(row.id, 'closed')">关闭</el-button>
            <el-button size="small" text type="danger" @click="remove(row.id)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>

    <el-dialog v-model="editorVisible" title="登记平台账号" width="min(560px, calc(100vw - 32px))">
      <el-form label-position="top" size="small">
        <el-form-item label="账号名称"><el-input v-model="form.title" /></el-form-item>
        <div class="formRow">
          <el-form-item label="平台" class="formCol">
            <el-select v-model="form.platform"><el-option v-for="platform in platforms" :key="platform" :label="platform" :value="platform" /></el-select>
          </el-form-item>
          <el-form-item label="类型" class="formCol">
            <el-select v-model="form.accountType"><el-option label="主号" value="主号" /><el-option label="矩阵号" value="矩阵号" /><el-option label="角色号" value="角色号" /></el-select>
          </el-form-item>
          <el-form-item label="粉丝数" class="formCol"><el-input-number v-model="form.fans" :min="0" :max="1000000000" /></el-form-item>
        </div>
        <div class="formRow">
          <el-form-item label="认证" class="formCol">
            <el-select v-model="form.verified"><el-option label="已认证" value="已认证" /><el-option label="未认证" value="未认证" /><el-option label="审核中" value="审核中" /></el-select>
          </el-form-item>
          <el-form-item label="内容同步" class="formCol">
            <el-select v-model="form.syncStatus"><el-option label="正常" value="正常" /><el-option label="延迟" value="延迟" /><el-option label="中断" value="中断" /></el-select>
          </el-form-item>
          <el-form-item label="健康度" class="formCol">
            <el-select v-model="form.health"><el-option label="健康" value="健康" /><el-option label="风险" value="风险" /><el-option label="停更" value="停更" /></el-select>
          </el-form-item>
        </div>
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
import { staleOf } from "@/lib/businessRelations";

const platforms = ["抖音", "快手", "红果", "番茄", "B站", "小红书", "视频号", "微博", "YouTube"];
const statusLabels: Record<string, string> = { opened: "运营中", paused: "已暂停", closed: "已关闭" };

const workspace = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const editorVisible = ref(false);
const saving = ref(false);
const form = reactive({
  title: "", platform: "抖音", accountType: "主号", fans: 0, verified: "未认证", syncStatus: "正常", health: "健康",
  source: "manual" as "manual" | "import" | "platform",
});

const totalFans = computed(() => records.value.reduce((sum, record) => sum + Number(record.fields.fans ?? 0), 0));
const riskCount = computed(() => records.value.filter(record => record.fields.health === "风险").length);
const dormantCount = computed(() => records.value.filter(record => record.fields.health === "停更").length);
const warningText = computed(() => [
  riskCount.value ? `${riskCount.value} 个账号处于风险状态` : "",
  dormantCount.value ? `${dormantCount.value} 个账号停更` : "",
].filter(Boolean).join("；") + "，请优先处理。");

function formatFans(value: number) {
  if (value >= 100000000) return `${(value / 100000000).toFixed(1)}亿`;
  if (value >= 10000) return `${(value / 10000).toFixed(1)}万`;
  return String(value);
}

function statusText(status: string) { return statusLabels[status] ?? status; }

function sourceLabel(value: unknown) {
  return value === "import" ? "导入" : value === "platform" ? "平台" : "手工";
}

function staleState(row: { fields?: Record<string, unknown> }) {
  const result = staleOf(row as unknown as BusinessRecord, Date.now(), 7 * 86400000);
  return { stale: result.stale, label: result.lastSyncedAt === null ? "未同步" : result.stale ? "已过期" : "新鲜" };
}

async function save() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (!form.title.trim()) { ElMessage.warning("请填写账号名称"); return; }
  saving.value = true;
  try {
    await addBusinessRecord(directory, "accountMatrix", {
      title: form.title.trim(),
      status: "opened",
      fields: {
        platform: form.platform,
        accountType: form.accountType,
        fans: form.fans,
        verified: form.verified,
        syncStatus: form.syncStatus,
        health: form.health,
        source: form.source,
        lastSyncedAt: Date.now(),
        staleAfterMs: 7 * 86400000,
      },
    });
    Object.assign(form, { title: "", platform: "抖音", accountType: "主号", fans: 0, verified: "未认证", syncStatus: "正常", health: "健康" });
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
  await updateBusinessRecord(directory, "accountMatrix", id, { status });
  await reload();
}

async function remove(id: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  await removeBusinessRecord(directory, "accountMatrix", id);
  await reload();
}

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  try {
    records.value = (await readBusinessRecords(directory, "accountMatrix")).reverse();
  } catch (error) {
    ElMessage.error(`加载失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

onMounted(reload);
</script>

<style scoped lang="scss">
.accountPanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.acHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  .acTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .acSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.acStats {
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

.acSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;

  h3 { margin: 0 0 10px; font-size: 14px; }
}

.formRow { display: flex; gap: 12px; }
.formCol { flex: 1; }
</style>
