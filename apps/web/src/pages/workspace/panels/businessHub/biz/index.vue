<template>
  <div class="bizPanel">
    <header class="bzHeader">
      <div>
        <h2 class="bzTitle">经营分析</h2>
        <p class="bzSubtitle">月份×平台收益成本 · ROI 灯 · 近 12 月趋势</p>
      </div>
      <el-button size="small" type="primary" :icon="Plus" @click="editorVisible = true">登记经营数据</el-button>
    </header>

    <div class="bzStats">
      <div class="statCard"><span class="statValue">{{ totalRevenue.toLocaleString() }}</span><span class="statLabel">累计收入(元)</span></div>
      <div class="statCard"><span class="statValue">{{ totalCost.toLocaleString() }}</span><span class="statLabel">累计成本(元)</span></div>
      <div class="statCard"><span class="statValue" :class="roiClass">{{ roi }}%</span><span class="statLabel">整体 ROI</span></div>
      <div class="statCard"><span class="statValue">{{ totalProfit.toLocaleString() }}</span><span class="statLabel">净利润(元)</span></div>
    </div>

    <section class="bzSection">
      <h3>近 12 个月收入/成本</h3>
      <svg viewBox="0 0 720 200" class="trendChart" role="img" aria-label="收入成本双折线">
        <polyline :points="linePoints('revenue')" fill="none" stroke="var(--el-color-primary)" stroke-width="2" />
        <polyline :points="linePoints('cost')" fill="none" stroke="var(--el-color-danger)" stroke-width="2" />
        <text v-for="(month, index) in monthly" :key="month.key" :x="60 + index * 60" y="195" class="axisText" text-anchor="middle">{{ month.key.slice(5) }}</text>
      </svg>
      <p class="chartLegend">蓝=收入，红=成本</p>
    </section>

    <section class="bzSection">
      <h3>月度合计</h3>
      <el-table :data="monthlyTotals" size="small" border empty-text="暂无经营数据">
        <el-table-column prop="month" label="月份" width="100" />
        <el-table-column label="收入" width="120" align="right">
          <template #default="{ row }">{{ row.revenue.toLocaleString() }}</template>
        </el-table-column>
        <el-table-column label="成本" width="120" align="right">
          <template #default="{ row }">{{ row.cost.toLocaleString() }}</template>
        </el-table-column>
        <el-table-column label="毛利率" width="100" align="right">
          <template #default="{ row }">{{ row.revenue > 0 ? `${Math.round(((row.revenue - row.cost) / row.revenue) * 100)}%` : "—" }}</template>
        </el-table-column>
        <el-table-column label="ROI" width="120">
          <template #default="{ row }"><el-tag size="small" :type="roiTag(row.roi)">{{ row.roi }}%</el-tag></template>
        </el-table-column>
      </el-table>
    </section>

    <section class="bzSection">
      <h3>明细记录</h3>
      <el-table :data="records" size="small" border empty-text="暂无明细">
        <el-table-column prop="title" label="项目" min-width="150" show-overflow-tooltip />
        <el-table-column label="月份" width="90"><template #default="{ row }">{{ row.fields.month }}</template></el-table-column>
        <el-table-column label="平台" width="90"><template #default="{ row }">{{ row.fields.platform }}</template></el-table-column>
        <el-table-column label="类型" width="90"><template #default="{ row }">{{ row.fields.bizType }}</template></el-table-column>
        <el-table-column label="收入" width="100" align="right"><template #default="{ row }">{{ Number(row.fields.revenue ?? 0).toLocaleString() }}</template></el-table-column>
        <el-table-column label="成本" width="100" align="right"><template #default="{ row }">{{ Number(row.fields.cost ?? 0).toLocaleString() }}</template></el-table-column>
        <el-table-column label="操作" width="80">
          <template #default="{ row }"><el-button size="small" text type="danger" @click="remove(row.id)">删除</el-button></template>
        </el-table-column>
      </el-table>
    </section>

    <el-dialog v-model="editorVisible" title="登记经营数据" width="min(520px, calc(100vw - 32px))">
      <el-form label-position="top" size="small">
        <el-form-item label="项目名称"><el-input v-model="form.title" /></el-form-item>
        <div class="formRow">
          <el-form-item label="月份（YYYY-MM）" class="formCol"><el-input v-model="form.month" placeholder="2026-01" /></el-form-item>
          <el-form-item label="平台" class="formCol">
            <el-select v-model="form.platform"><el-option v-for="platform in platforms" :key="platform" :label="platform" :value="platform" /></el-select>
          </el-form-item>
          <el-form-item label="类型" class="formCol">
            <el-select v-model="form.bizType"><el-option v-for="type in bizTypes" :key="type" :label="type" :value="type" /></el-select>
          </el-form-item>
        </div>
        <div class="formRow">
          <el-form-item label="收入（元）" class="formCol"><el-input-number v-model="form.revenue" :min="0" :max="100000000" /></el-form-item>
          <el-form-item label="成本（元）" class="formCol"><el-input-number v-model="form.cost" :min="0" :max="100000000" /></el-form-item>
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
import { addBusinessRecord, readBusinessRecords, removeBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";

const platforms = ["红果", "番茄", "抖音", "快手", "B站", "海外", "其他"];
const bizTypes = ["分账", "广告", "定制", "其他"];

const workspace = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const editorVisible = ref(false);
const saving = ref(false);
const form = reactive({ title: "", month: new Date().toISOString().slice(0, 7), platform: "红果", bizType: "分账", revenue: 0, cost: 0 });

const totalRevenue = computed(() => records.value.reduce((sum, record) => sum + Number(record.fields.revenue ?? 0), 0));
const totalCost = computed(() => records.value.reduce((sum, record) => sum + Number(record.fields.cost ?? 0), 0));
const totalProfit = computed(() => totalRevenue.value - totalCost.value);
const roi = computed(() => totalCost.value > 0 ? Math.round((totalRevenue.value / totalCost.value) * 100) : 0);
const roiClass = computed(() => roi.value >= 120 ? "purple" : roi.value >= 90 ? "" : "danger");

function roiTag(value: number) {
  return value >= 120 ? "success" : value >= 90 ? "primary" : "warning";
}

const monthly = computed(() => {
  const months: { key: string; revenue: number; cost: number }[] = [];
  const now = new Date();
  for (let offset = 11; offset >= 0; offset -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    months.push({ key: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`, revenue: 0, cost: 0 });
  }
  for (const record of records.value) {
    const month = months.find(item => item.key === String(record.fields.month ?? ""));
    if (!month) continue;
    month.revenue += Number(record.fields.revenue ?? 0);
    month.cost += Number(record.fields.cost ?? 0);
  }
  return months;
});

const monthlyTotals = computed(() => monthly.value
  .filter(month => month.revenue > 0 || month.cost > 0)
  .map(month => ({ month: month.key, revenue: month.revenue, cost: month.cost, roi: month.cost > 0 ? Math.round((month.revenue / month.cost) * 100) : 0 }))
  .reverse());

function linePoints(field: "revenue" | "cost") {
  const max = Math.max(1, ...monthly.value.map(month => Math.max(month.revenue, month.cost)));
  return monthly.value.map((month, index) => `${60 + index * 60},${180 - (month[field] / max) * 160}`).join(" ");
}

async function save() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (!form.title.trim()) { ElMessage.warning("请填写项目名称"); return; }
  if (!/^\d{4}-\d{2}$/.test(form.month)) { ElMessage.warning("月份格式须为 YYYY-MM"); return; }
  saving.value = true;
  try {
    await addBusinessRecord(directory, "biz", {
      title: form.title.trim(),
      status: "done",
      fields: { month: form.month, platform: form.platform, bizType: form.bizType, revenue: form.revenue, cost: form.cost },
    });
    Object.assign(form, { title: "", revenue: 0, cost: 0 });
    editorVisible.value = false;
    await reload();
  } catch (error) {
    ElMessage.error(`登记失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    saving.value = false;
  }
}

async function remove(id: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  await removeBusinessRecord(directory, "biz", id);
  await reload();
}

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  try {
    records.value = (await readBusinessRecords(directory, "biz")).reverse();
  } catch (error) {
    ElMessage.error(`加载失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

onMounted(reload);
</script>

<style scoped lang="scss">
.bizPanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.bzHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  .bzTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .bzSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.bzStats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
  gap: 10px;

  .statCard {
    padding: 10px 14px;
    border-radius: 10px;
    background: var(--el-fill-color-light);
    display: flex;
    flex-direction: column;
    gap: 4px;

    .statValue { font-size: 22px; font-weight: 700; color: var(--el-color-primary); }
    .statValue.danger { color: var(--el-color-warning); }
    .statValue.purple { color: #7c3aed; }
    .statLabel { font-size: 12px; color: var(--el-text-color-secondary); }
  }
}

.bzSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;

  h3 { margin: 0 0 10px; font-size: 14px; }
}

.trendChart { width: 100%; height: 200px; }
.axisText { font-size: 10px; fill: var(--el-text-color-secondary); }
.chartLegend { margin: 6px 0 0; font-size: 11px; color: var(--el-text-color-secondary); }

.formRow { display: flex; gap: 12px; }
.formCol { flex: 1; }
</style>
