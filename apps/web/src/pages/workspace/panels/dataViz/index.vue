<template>
  <div class="dataVizPanel">
    <header class="dvHeader">
      <div>
        <h2 class="dvTitle">数据可视化</h2>
        <p class="dvSubtitle">经营数据与业务模块记录聚合 · 共 {{ totalRecords }} 条业务记录</p>
      </div>
      <el-button size="small" :icon="Refresh" :loading="loading" @click="reload">刷新</el-button>
    </header>

    <div class="dvStats">
      <div class="dvStatCard"><span class="dvStatValue">{{ connectedModules }}</span><span class="dvStatLabel">已有记录模块</span></div>
      <div class="dvStatCard"><span class="dvStatValue">{{ totalRecords }}</span><span class="dvStatLabel">业务记录总数</span></div>
      <div class="dvStatCard"><span class="dvStatValue">{{ totalRevenue.toLocaleString() }}</span><span class="dvStatLabel">累计收入(元)</span></div>
      <div class="dvStatCard"><span class="dvStatValue">{{ totalCost.toLocaleString() }}</span><span class="dvStatLabel">累计成本(元)</span></div>
      <div class="dvStatCard"><span class="dvStatValue" :class="profitClass">{{ totalProfit.toLocaleString() }}</span><span class="dvStatLabel">净利润(元)</span></div>
    </div>

    <div class="dvGrid">
      <chartCard title="收益/成本双折线" hint="近 12 个月经营分析数据" :option="revenueOption" :empty="!bizRecords.length" emptyText="暂无经营分析数据" :height="260" />
      <chartCard title="月度收入柱" hint="按经营分析登记月份汇总" :option="monthlyBarOption" :empty="!bizRecords.length" emptyText="暂无经营分析数据" :height="260" />
      <chartCard title="平台收益环" hint="按平台汇总累计收入" :option="platformOption" :empty="!platformRevenue.length" emptyText="暂无平台收益数据" :height="260" />
      <chartCard title="模块健康分布环" hint="有记录 / 暂无记录" :option="healthOption" :empty="!totalRecords" emptyText="暂无业务记录" :height="260" />
      <chartCard title="模块记录 TOP8" hint="按记录数排序" :option="topModulesOption" :empty="!topModules.length" emptyText="暂无业务记录" :height="280" />
      <chartCard title="业务状态分布环" hint="按统一状态分组聚合" :option="statusOption" :empty="!statusDistribution.length" emptyText="暂无业务记录" :height="260" />
    </div>

    <p class="dvNote">数据来源于当前工作区 business 目录下的各业务模块记录，未写入数据库；仅用于创作与经营决策参考。</p>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { IconRefresh as Refresh } from "@tabler/icons-vue";
import type { EChartsOption } from "echarts";
import { useWorkspaceStore } from "@/stores/workspace";
import { businessModules, readAllBusinessRecords, type BusinessModuleKey, type BusinessRecord } from "@/lib/businessRecords";
import { statusGroupOf, statusLabels } from "@/lib/businessStatus";
import chartCard from "./chartCard.vue";

const palette = ["#409eff", "#67c23a", "#e6a23c", "#f56c6c", "#909399", "#9b59b6", "#36cfc9", "#ff85c0"];
const textColor = "#909399";
const borderColor = "#dcdfe6";

const workspace = useWorkspaceStore();
const loading = ref(false);
const records = ref<Record<BusinessModuleKey, BusinessRecord[]>>({} as Record<BusinessModuleKey, BusinessRecord[]>);

const moduleKeys = Object.keys(businessModules) as BusinessModuleKey[];
const bizRecords = computed(() => records.value.biz ?? []);

function listOf(key: BusinessModuleKey) {
  return records.value[key] ?? [];
}

function sumField(list: BusinessRecord[], field: string) {
  return list.reduce((sum, record) => sum + Number(record.fields[field] ?? 0), 0);
}

const totalRecords = computed(() => moduleKeys.reduce((sum, key) => sum + listOf(key).length, 0));
const connectedModules = computed(() => moduleKeys.filter(key => listOf(key).length > 0).length);
const totalRevenue = computed(() => sumField(bizRecords.value, "revenue"));
const totalCost = computed(() => sumField(bizRecords.value, "cost"));
const totalProfit = computed(() => totalRevenue.value - totalCost.value);
const profitClass = computed(() => totalProfit.value < 0 ? "danger" : totalProfit.value > 0 ? "success" : "");

const months = computed(() => {
  const now = new Date();
  const list: { key: string; label: string; revenue: number; cost: number }[] = [];
  for (let offset = 11; offset >= 0; offset -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    list.push({ key, label: key.slice(5), revenue: 0, cost: 0 });
  }
  for (const record of bizRecords.value) {
    const month = list.find(item => item.key === String(record.fields.month ?? ""));
    if (!month) continue;
    month.revenue += Number(record.fields.revenue ?? 0);
    month.cost += Number(record.fields.cost ?? 0);
  }
  return list;
});

const platformRevenue = computed(() => {
  const map = new Map<string, number>();
  for (const record of bizRecords.value) {
    const platform = String(record.fields.platform ?? "其他");
    map.set(platform, (map.get(platform) ?? 0) + Number(record.fields.revenue ?? 0));
  }
  return [...map.entries()].filter(([, value]) => value > 0).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
});

const moduleCounts = computed(() => moduleKeys.map(key => ({ key, label: businessModules[key], count: listOf(key).length })));
const topModules = computed(() => moduleCounts.value.filter(item => item.count > 0).sort((a, b) => b.count - a.count).slice(0, 8));

const statusDistribution = computed(() => {
  const map = new Map<string, number>();
  for (const key of moduleKeys) {
    for (const record of listOf(key)) {
      const group = statusGroupOf(record.status);
      const label = group === "unknown" ? statusLabels[record.status] ?? record.status : statusLabels[group] ?? group;
      map.set(label, (map.get(label) ?? 0) + 1);
    }
  }
  return [...map.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
});

function axisBase() {
  return {
    axisLine: { lineStyle: { color: borderColor } },
    axisLabel: { color: textColor, fontSize: 11 },
    splitLine: { lineStyle: { color: borderColor } },
  };
}

function pieBase(data: { name: string; value: number }[]): EChartsOption {
  return {
    color: palette,
    tooltip: { trigger: "item" },
    legend: { bottom: 0, textStyle: { color: textColor, fontSize: 11 }, type: "scroll" },
    series: [{ type: "pie", radius: ["38%", "64%"], center: ["50%", "44%"], data, label: { color: textColor, fontSize: 11 } }],
  };
}

const revenueOption = computed<EChartsOption>(() => ({
  color: [palette[0], palette[3]],
  tooltip: { trigger: "axis" },
  legend: { top: 0, textStyle: { color: textColor, fontSize: 11 } },
  grid: { left: 8, right: 16, top: 32, bottom: 16, containLabel: true },
  xAxis: { type: "category", data: months.value.map(item => item.label), ...axisBase() },
  yAxis: { type: "value", ...axisBase() },
  series: [
    { name: "收入", type: "line", smooth: true, data: months.value.map(item => item.revenue) },
    { name: "成本", type: "line", smooth: true, data: months.value.map(item => item.cost) },
  ],
}));

const monthlyBarOption = computed<EChartsOption>(() => ({
  color: [palette[0]],
  tooltip: { trigger: "axis" },
  grid: { left: 8, right: 16, top: 24, bottom: 16, containLabel: true },
  xAxis: { type: "category", data: months.value.map(item => item.label), ...axisBase() },
  yAxis: { type: "value", ...axisBase() },
  series: [{ name: "月度收入", type: "bar", barMaxWidth: 26, data: months.value.map(item => item.revenue) }],
}));

const platformOption = computed<EChartsOption>(() => pieBase(platformRevenue.value));

const healthOption = computed<EChartsOption>(() => pieBase([
  { name: "有记录", value: connectedModules.value },
  { name: "暂无记录", value: moduleKeys.length - connectedModules.value },
]));

const topModulesOption = computed<EChartsOption>(() => ({
  color: [palette[1]],
  tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
  grid: { left: 8, right: 24, top: 12, bottom: 16, containLabel: true },
  xAxis: { type: "value", ...axisBase() },
  yAxis: { type: "category", inverse: true, data: topModules.value.map(item => item.label), ...axisBase() },
  series: [{ type: "bar", barMaxWidth: 18, data: topModules.value.map(item => item.count), label: { show: true, position: "right", color: textColor } }],
}));

const statusOption = computed<EChartsOption>(() => pieBase(statusDistribution.value));

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  loading.value = true;
  try {
    records.value = await readAllBusinessRecords(directory);
  } catch (error) {
    ElMessage.error(`数据可视化加载失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    loading.value = false;
  }
}

onMounted(reload);
watch(() => workspace.project?.directory, () => { void reload(); });
</script>

<style scoped lang="scss">
.dataVizPanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;

  .dvHeader {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;

    .dvTitle { margin: 0; font-size: 18px; font-weight: 600; }
    .dvSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
  }

  .dvStats {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
    gap: 10px;

    .dvStatCard {
      border: 1px solid var(--el-border-color-light);
      border-radius: 10px;
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 4px;

      .dvStatValue {
        font-size: 20px;
        font-weight: 700;
        &.success { color: var(--el-color-success); }
        &.danger { color: var(--el-color-danger); }
      }
      .dvStatLabel { font-size: 12px; color: var(--el-text-color-secondary); }
    }
  }

  .dvGrid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
    gap: 12px;
  }

  .dvNote { margin: 0; font-size: 12px; color: var(--el-text-color-secondary); }
}
</style>
