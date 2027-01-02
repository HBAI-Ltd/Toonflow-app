<template>
  <div class="ledgerPanel">
    <header class="ldHeader">
      <div>
        <h2 class="ldTitle">资产账本</h2>
        <p class="ldSubtitle">资产×出口调用登记 · 复用率 · JSON/CSV 导出留痕</p>
      </div>
      <div class="ldActions">
        <el-button size="small" :icon="Download" @click="exportData('json')">导出 JSON</el-button>
        <el-button size="small" :icon="Download" @click="exportData('csv')">导出 CSV</el-button>
        <el-button size="small" type="primary" :icon="Plus" @click="editorVisible = true">登记调用</el-button>
      </div>
    </header>

    <div class="ldStats">
      <div class="statCard"><span class="statValue">{{ totalCalls.toLocaleString() }}</span><span class="statLabel">总调用次数</span></div>
      <div class="statCard"><span class="statValue">{{ domesticCalls.toLocaleString() }}</span><span class="statLabel">国内出口</span></div>
      <div class="statCard"><span class="statValue">{{ overseasCalls.toLocaleString() }}</span><span class="statLabel">海外出口</span></div>
      <div class="statCard"><span class="statValue">{{ otherCalls.toLocaleString() }}</span><span class="statLabel">其他出口</span></div>
      <div class="statCard"><span class="statValue">{{ reuseRate }}%</span><span class="statLabel">资产复用率</span></div>
    </div>

    <section class="ldSection">
      <div class="sectionHeader">
        <h3>资产复用概览</h3>
        <el-select v-model="fillAsset" size="small" placeholder="选择资产一键补齐 8 出口" class="fillSelect" aria-label="选择资产">
          <el-option v-for="asset in assetNames" :key="asset" :label="asset" :value="asset" />
        </el-select>
        <el-button size="small" :disabled="!fillAsset" @click="fillAllOutlets">全部出口 0 填充</el-button>
      </div>
      <div class="assetTags">
        <el-tag v-for="asset in assetSummary" :key="asset.name" size="small" effect="plain" class="assetTag">
          {{ asset.name }} · {{ asset.outlets }} 出口 · {{ asset.calls }} 次
        </el-tag>
      </div>
    </section>

    <section class="ldSection">
      <h3>调用明细</h3>
      <el-table :data="entries" size="small" border empty-text="暂无调用记录">
        <el-table-column label="资产" min-width="140">
          <template #default="{ row }">{{ row.fields.assetName }}</template>
        </el-table-column>
        <el-table-column label="形态" width="80"><template #default="{ row }">{{ row.fields.form }}</template></el-table-column>
        <el-table-column label="出口" width="110"><template #default="{ row }">{{ row.fields.outlet }}</template></el-table-column>
        <el-table-column label="调用次数" width="90" align="right"><template #default="{ row }">{{ row.fields.count }}</template></el-table-column>
        <el-table-column label="叙事资产" width="90" align="center">
          <template #default="{ row }"><el-tag v-if="row.fields.narrativeTag" size="small" type="success" effect="plain">叙事</el-tag><span v-else>—</span></template>
        </el-table-column>
        <el-table-column label="操作" width="80">
          <template #default="{ row }"><el-button size="small" text type="danger" @click="remove(row.id)">删除</el-button></template>
        </el-table-column>
      </el-table>
    </section>

    <el-dialog v-model="editorVisible" title="登记资产调用" width="min(560px, calc(100vw - 32px))">
      <el-form label-position="top" size="small">
        <div class="formRow">
          <el-form-item label="资产名称" class="formCol"><el-input v-model="form.assetName" /></el-form-item>
          <el-form-item label="资产形态" class="formCol">
            <el-select v-model="form.form"><el-option v-for="item in assetForms" :key="item" :label="item" :value="item" /></el-select>
          </el-form-item>
        </div>
        <div class="formRow">
          <el-form-item label="出口" class="formCol">
            <el-select v-model="form.outlet"><el-option v-for="item in outlets" :key="item" :label="item" :value="item" /></el-select>
          </el-form-item>
          <el-form-item label="调用次数" class="formCol"><el-input-number v-model="form.count" :min="0" :max="100000" /></el-form-item>
        </div>
        <el-checkbox v-model="form.narrativeTag">标记为电影叙事资产库成员</el-checkbox>
        <div class="aiRow">
          <el-button size="small" text :loading="describing" @click="describeAsset">AI 生成资产说明</el-button>
          <p v-if="form.note" class="aiNote">{{ form.note }}</p>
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
import { clampMetric } from "@toonflow/contracts";
import { IconPlus as Plus, IconDownload as Download } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { addBusinessRecord, readBusinessRecords, removeBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";
import { requestAgentText, downloadTextFile } from "@/lib/agentText";

const assetForms = ["角色", "场景", "道具", "音乐"];
const outlets = ["国内分账", "海外", "广告", "IP合作", "周边", "配方交易", "授权", "其他"];

const workspace = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const editorVisible = ref(false);
const saving = ref(false);
const describing = ref(false);
const fillAsset = ref("");
const form = reactive({ assetName: "", form: "角色", outlet: "国内分账", count: 1, narrativeTag: false, note: "" });

const entries = computed(() => records.value.filter(record => record.fields.type !== "export"));
const assetNames = computed(() => [...new Set(entries.value.map(record => String(record.fields.assetName ?? "")).filter(Boolean))]);

const totalCalls = computed(() => entries.value.reduce((sum, record) => sum + Number(record.fields.count ?? 0), 0));
const domesticCalls = computed(() => entries.value.filter(record => record.fields.outlet === "国内分账").reduce((sum, record) => sum + Number(record.fields.count ?? 0), 0));
const overseasCalls = computed(() => entries.value.filter(record => record.fields.outlet === "海外").reduce((sum, record) => sum + Number(record.fields.count ?? 0), 0));
const otherCalls = computed(() => totalCalls.value - domesticCalls.value - overseasCalls.value);

const assetSummary = computed(() => assetNames.value.map(name => {
  const list = entries.value.filter(record => record.fields.assetName === name);
  return { name, outlets: new Set(list.map(record => record.fields.outlet)).size, calls: list.reduce((sum, record) => sum + Number(record.fields.count ?? 0), 0) };
}));

const reuseRate = computed(() => {
  if (!assetSummary.value.length) return 0;
  const result = clampMetric(Math.round((assetSummary.value.filter(asset => asset.outlets >= 2).length / assetSummary.value.length) * 100));
  return result.ok ? result.value : 0;
});

async function save() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (!form.assetName.trim()) { ElMessage.warning("请填写资产名称"); return; }
  saving.value = true;
  try {
    await addBusinessRecord(directory, "ledger", {
      title: `${form.assetName.trim()} · ${form.outlet}`,
      status: "done",
      fields: { type: "entry", assetName: form.assetName.trim(), form: form.form, outlet: form.outlet, count: form.count, narrativeTag: form.narrativeTag, note: form.note },
    });
    Object.assign(form, { assetName: "", count: 1, narrativeTag: false, note: "" });
    editorVisible.value = false;
    await reload();
  } catch (error) {
    ElMessage.error(`登记失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    saving.value = false;
  }
}

async function fillAllOutlets() {
  const directory = workspace.project?.directory;
  if (!directory || !fillAsset.value) return;
  const existing = new Set(entries.value.filter(record => record.fields.assetName === fillAsset.value).map(record => record.fields.outlet));
  const missing = outlets.filter(outlet => !existing.has(outlet));
  if (!missing.length) { ElMessage.info("该资产 8 个出口均已登记"); return; }
  const sample = entries.value.find(record => record.fields.assetName === fillAsset.value);
  for (const outlet of missing) {
    await addBusinessRecord(directory, "ledger", {
      title: `${fillAsset.value} · ${outlet}`,
      status: "done",
      fields: { type: "entry", assetName: fillAsset.value, form: sample?.fields.form ?? "角色", outlet, count: 0, narrativeTag: sample?.fields.narrativeTag ?? false },
    });
  }
  await reload();
  ElMessage.success(`已补齐 ${missing.length} 个出口（0 填充）`);
}

async function describeAsset() {
  if (!form.assetName.trim()) { ElMessage.warning("请先填写资产名称"); return; }
  describing.value = true;
  try {
    form.note = await requestAgentText(`为漫剧资产「${form.assetName}」（形态：${form.form}）写一段 60 字内的电影叙事资产说明，包含可复用的场景与情绪价值。纯文本。`);
  } catch {
    form.note = `${form.form}资产「${form.assetName}」：可在国内分账、海外、广告等出口复用，建议登记哈希并纳入叙事资产库统一管理。`;
    ElMessage.info("AI 不可用，已使用本地说明");
  } finally {
    describing.value = false;
  }
}

async function exportData(format: "json" | "csv") {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  const rows = entries.value.map(record => ({ asset: record.fields.assetName, form: record.fields.form, outlet: record.fields.outlet, count: record.fields.count, narrative: record.fields.narrativeTag }));
  const content = format === "json"
    ? JSON.stringify(rows, null, 2)
    : ["资产,形态,出口,调用次数,叙事资产", ...rows.map(row => `${row.asset},${row.form},${row.outlet},${row.count},${row.narrative ? "是" : "否"}`)].join("\n");
  downloadTextFile(`资产账本-${new Date().toISOString().slice(0, 10)}.${format}`, content);
  await addBusinessRecord(directory, "ledger", { title: `导出 ${format.toUpperCase()}（${rows.length} 条）`, status: "done", fields: { type: "export", format, count: rows.length } });
  await reload();
  ElMessage.success("导出完成并已登记留痕");
}

async function remove(id: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  await removeBusinessRecord(directory, "ledger", id);
  await reload();
}

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  try {
    records.value = (await readBusinessRecords(directory, "ledger")).reverse();
  } catch (error) {
    ElMessage.error(`加载失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

onMounted(reload);
</script>

<style scoped lang="scss">
.ledgerPanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ldHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;

  .ldTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .ldSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
  .ldActions { display: flex; gap: 8px; flex-wrap: wrap; }
}

.ldStats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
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

.ldSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;

  h3 { margin: 0 0 10px; font-size: 14px; }
  .sectionHeader { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; h3 { margin: 0; } }
}

.fillSelect { width: 200px; }
.assetTags { display: flex; flex-wrap: wrap; gap: 8px; }
.assetTag { margin: 0; }

.formRow { display: flex; gap: 12px; }
.formCol { flex: 1; }

.aiRow { margin-top: 8px; }
.aiNote { margin: 6px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
</style>
