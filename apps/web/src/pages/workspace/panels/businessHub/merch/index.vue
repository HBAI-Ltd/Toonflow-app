<template>
  <div class="merchPanel">
    <header class="mcHeader">
      <div>
        <h2 class="mcTitle">衍生商业</h2>
        <p class="mcSubtitle">4 类衍生企划 · 风险四格 · AI 风险清单与 7 日动作</p>
      </div>
      <el-button size="small" type="primary" :icon="Plus" @click="editorVisible = true">新建企划</el-button>
    </header>

    <div class="mcStats">
      <div class="statCard"><span class="statValue">{{ records.length }}</span><span class="statLabel">企划总数</span></div>
      <div class="statCard"><span class="statValue">{{ countByStatus("launched") }}</span><span class="statLabel">已上线</span></div>
      <div class="statCard"><span class="statValue danger">{{ highRiskCount }}</span><span class="statLabel">高风险企划</span></div>
      <div class="statCard"><span class="statValue">{{ totalBudget.toLocaleString() }}</span><span class="statLabel">预算合计(元)</span></div>
    </div>

    <section v-if="pipeline.length" class="mcSection">
      <h3>TOP3 动作管线</h3>
      <div class="pipelineList">
        <div v-for="record in pipeline" :key="record.id" class="pipelineItem">
          <el-tag size="small" effect="plain">{{ record.fields.category }}</el-tag>
          <strong>{{ record.title }}</strong>
          <span class="pipelineStatus">{{ statusText(record.status) }}</span>
        </div>
      </div>
    </section>

    <section class="mcSection">
      <h3>企划列表</h3>
      <el-table :data="records" size="small" border empty-text="暂无衍生企划">
        <el-table-column prop="title" label="企划" min-width="150" show-overflow-tooltip />
        <el-table-column label="类型" width="100"><template #default="{ row }">{{ row.fields.category }}</template></el-table-column>
        <el-table-column label="风险四格" min-width="200">
          <template #default="{ row }">
            <span v-for="risk in riskKeys" :key="risk.key" class="riskCell" :class="riskClass(riskLevel(row.fields, risk.key))">{{ risk.label }}:{{ riskLevel(row.fields, risk.key) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }"><el-tag size="small" :type="statusTag(row.status)">{{ statusText(row.status) }}</el-tag></template>
        </el-table-column>
        <el-table-column label="操作" width="220">
          <template #default="{ row }">
            <el-button size="small" text :loading="aiLoadingId === row.id" @click="runAi(row as BusinessRecord)">AI 风险清单</el-button>
            <el-button v-if="row.status !== 'launched'" size="small" text type="success" @click="advance(row.id, row.status)">{{ row.status === 'preparing' ? '测试' : '上线' }}</el-button>
            <el-button size="small" text type="danger" @click="remove(row.id)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>

    <el-dialog v-model="aiVisible" :title="`${aiRecord?.title ?? ''} · AI 风险清单与 7 日动作`" width="min(640px, calc(100vw - 32px))">
      <pre class="aiReport">{{ aiReport }}</pre>
    </el-dialog>

    <el-dialog v-model="editorVisible" title="新建衍生企划" width="min(560px, calc(100vw - 32px))">
      <el-form label-position="top" size="small">
        <el-form-item label="企划名称"><el-input v-model="form.title" placeholder="如：主角 Q 版手办" /></el-form-item>
        <div class="formRow">
          <el-form-item label="类型" class="formCol">
            <el-select v-model="form.category"><el-option v-for="item in categories" :key="item" :label="item" :value="item" /></el-select>
          </el-form-item>
          <el-form-item label="预算（元）" class="formCol"><el-input-number v-model="form.budget" :min="0" :max="10000000" /></el-form-item>
        </div>
        <el-form-item label="风险四格">
          <div class="riskGrid">
            <div v-for="risk in riskKeys" :key="risk.key" class="riskItem">
              <span>{{ risk.label }}</span>
              <el-radio-group v-model="form.risks[risk.key]" size="small">
                <el-radio-button value="无">无</el-radio-button>
                <el-radio-button value="低">低</el-radio-button>
                <el-radio-button value="高">高</el-radio-button>
              </el-radio-group>
            </div>
          </div>
        </el-form-item>
        <el-form-item label="企划说明"><el-input v-model="form.note" type="textarea" :rows="3" resize="vertical" /></el-form-item>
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
import { requestAgentText } from "@/lib/agentText";

type RiskLevel = "无" | "低" | "高";

const categories = ["周边", "联名", "出海衍生", "线下体验"];
const riskKeys = [
  { key: "trademark", label: "商标" },
  { key: "license", label: "授权链" },
  { key: "portrait", label: "肖像" },
  { key: "exclusive", label: "独家" },
];
const statusLabels: Record<string, string> = { preparing: "筹备中", testing: "测试中", launched: "已上线" };

const workspace = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const editorVisible = ref(false);
const saving = ref(false);
const aiVisible = ref(false);
const aiLoadingId = ref("");
const aiRecord = ref<BusinessRecord>();
const aiReport = ref("");
const form = reactive({
  title: "", category: "周边", budget: 0, note: "",
  risks: { trademark: "无", license: "无", portrait: "无", exclusive: "无" } as Record<string, RiskLevel>,
});

function riskLevel(fields: Record<string, unknown>, key: string): RiskLevel {
  const risks = fields.risks as Record<string, RiskLevel> | undefined;
  return risks?.[key] ?? "无";
}

const highRiskCount = computed(() => records.value.filter(record => riskKeys.some(risk => riskLevel(record.fields, risk.key) === "高")).length);
const totalBudget = computed(() => records.value.reduce((sum, record) => sum + Number(record.fields.budget ?? 0), 0));
const pipeline = computed(() => records.value.filter(record => record.status !== "launched").slice(0, 3));

function countByStatus(status: string) { return records.value.filter(record => record.status === status).length; }
function statusText(status: string) { return statusLabels[status] ?? status; }
function statusTag(status: string) { return status === "launched" ? "success" : status === "testing" ? "primary" : "info"; }
function riskClass(value: unknown) { return value === "高" ? "high" : value === "低" ? "low" : ""; }

async function save() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (!form.title.trim()) { ElMessage.warning("请填写企划名称"); return; }
  saving.value = true;
  try {
    await addBusinessRecord(directory, "merch", {
      title: form.title.trim(),
      status: "preparing",
      fields: { category: form.category, budget: form.budget, note: form.note.trim(), risks: { ...form.risks } },
    });
    Object.assign(form, { title: "", category: "周边", budget: 0, note: "", risks: { trademark: "无", license: "无", portrait: "无", exclusive: "无" } });
    editorVisible.value = false;
    await reload();
  } catch (error) {
    ElMessage.error(`创建失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    saving.value = false;
  }
}

async function runAi(record: BusinessRecord) {
  aiLoadingId.value = record.id;
  try {
    const risks = riskKeys.map(risk => `${risk.label}:${riskLevel(record.fields, risk.key)}`).join("，");
    aiReport.value = await requestAgentText([
      `为衍生商业企划「${record.title}」（类型：${record.fields.category}）输出风险清单与 7 日动作。`,
      `当前风险四格：${risks}。企划说明：${record.fields.note ?? "无"}。`,
      "输出两部分：一、风险清单（按商标/授权链/肖像/独家逐项，给出具体动作）；二、7 日动作（按天列出 7 条）。纯文本。",
    ].join("\n"));
    aiRecord.value = record;
    aiVisible.value = true;
  } catch (error) {
    ElMessage.error(`AI 生成失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    aiLoadingId.value = "";
  }
}

async function advance(id: string, status: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  await updateBusinessRecord(directory, "merch", id, { status: status === "preparing" ? "testing" : "launched" });
  await reload();
}

async function remove(id: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  await removeBusinessRecord(directory, "merch", id);
  await reload();
}

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  try {
    records.value = (await readBusinessRecords(directory, "merch")).reverse();
  } catch (error) {
    ElMessage.error(`加载失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

onMounted(reload);
</script>

<style scoped lang="scss">
.merchPanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.mcHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  .mcTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .mcSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.mcStats {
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

.mcSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;

  h3 { margin: 0 0 10px; font-size: 14px; }
}

.pipelineList {
  display: flex;
  flex-direction: column;
  gap: 6px;

  .pipelineItem {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    padding: 6px 10px;
    border-radius: 6px;
    background: var(--el-fill-color-light);

    .pipelineStatus { margin-left: auto; font-size: 12px; color: var(--el-text-color-secondary); }
  }
}

.riskCell { margin-right: 8px; font-size: 12px; }
.riskCell.high { color: var(--el-color-danger); font-weight: 600; }
.riskCell.low { color: var(--el-color-warning); }

.riskGrid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 8px;
  width: 100%;

  .riskItem { display: flex; align-items: center; gap: 8px; font-size: 12px; }
}

.aiReport {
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
