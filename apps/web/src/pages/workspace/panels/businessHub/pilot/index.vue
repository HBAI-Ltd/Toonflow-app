<template>
  <div class="pilotPanel">
    <header class="piHeader">
      <div>
        <h2 class="piTitle">项目驾驶舱</h2>
        <p class="piSubtitle">业务计数 · 五支柱健康度 · 红灯预警明细</p>
      </div>
      <el-button size="small" :icon="Refresh" :loading="loading" @click="reload">刷新</el-button>
    </header>

    <div class="pillarGrid">
      <div v-for="pillar in pillars" :key="pillar.key" class="pillarCard" :class="pillar.level">
        <span class="pillarName">{{ pillar.name }}</span>
        <span class="pillarLevel">{{ pillar.level === "green" ? "绿" : pillar.level === "yellow" ? "黄" : "红" }}</span>
        <span class="pillarDetail">{{ pillar.detail }}</span>
      </div>
    </div>

    <section class="piSection">
      <h3>红灯预警明细 Top3</h3>
      <el-table :data="alerts" size="small" border empty-text="暂无红灯预警">
        <el-table-column prop="moduleLabel" label="模块" width="130" />
        <el-table-column prop="title" label="记录" min-width="200" show-overflow-tooltip />
        <el-table-column prop="status" label="状态" width="100" />
        <el-table-column label="更新时间" width="160">
          <template #default="{ row }">{{ new Date(row.updatedAt).toLocaleString() }}</template>
        </el-table-column>
      </el-table>
    </section>

    <section class="piSection">
      <h3>业务模块计数</h3>
      <div class="countGrid">
        <div v-for="item in moduleCounts" :key="item.key" class="countItem" :class="{ empty: !item.count }">
          <span class="countLabel">{{ item.label }}</span>
          <span class="countValue">{{ item.count }}</span>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconRefresh as Refresh } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { businessModules, readAllBusinessRecords, type BusinessModuleKey, type BusinessRecord } from "@/lib/businessRecords";

type Level = "green" | "yellow" | "red";

const workspace = useWorkspaceStore();
const loading = ref(false);
const records = ref<Record<BusinessModuleKey, BusinessRecord[]>>({} as Record<BusinessModuleKey, BusinessRecord[]>);

const moduleCounts = computed(() => (Object.keys(businessModules) as BusinessModuleKey[])
  .map(key => ({ key, label: businessModules[key], count: records.value[key]?.length ?? 0 }))
  .filter(item => item.count > 0 || ["oneClick", "storyboard", "biz", "schedule", "crisis"].includes(item.key)));

const listOf = (key: BusinessModuleKey) => records.value[key] ?? [];
const sumField = (list: BusinessRecord[], field: string) => list.reduce((sum, record) => sum + Number(record.fields[field] ?? 0), 0);

const pillars = computed(() => {
  const creative = listOf("oneClick").length + listOf("storyboard").length + listOf("novel").length;
  const reviewPending = [...listOf("review"), ...listOf("compliance")].filter(record => ["pending", "risk"].includes(record.status)).length;
  const revenue = sumField(listOf("biz"), "revenue");
  const cost = sumField(listOf("biz"), "cost");
  const delayed = listOf("schedule").filter(record => record.fields.health === "延期" && record.status !== "released").length;
  const tight = listOf("schedule").filter(record => record.fields.health === "紧张" && record.status !== "released").length;
  const negative = listOf("crisis").filter(record => record.fields.sentiment === "负面" && record.status !== "closed").length;
  return [
    { key: "creative", name: "创作成片", level: (creative >= 3 ? "green" : creative >= 1 ? "yellow" : "red") as Level, detail: `${creative} 条创作记录（≥3 为绿）` },
    { key: "review", name: "审查合规", level: (reviewPending === 0 ? "green" : reviewPending <= 2 ? "yellow" : "red") as Level, detail: `${reviewPending} 条待处理/风险` },
    { key: "revenue", name: "经营收益", level: (revenue > cost && revenue > 0 ? "green" : listOf("biz").length ? "yellow" : "red") as Level, detail: `收入 ${revenue.toLocaleString()} / 成本 ${cost.toLocaleString()}` },
    { key: "schedule", name: "档期排播", level: (delayed > 0 ? "red" : tight > 0 ? "yellow" : "green") as Level, detail: `${delayed} 延期 / ${tight} 紧张` },
    { key: "crisis", name: "舆情风险", level: (negative === 0 ? "green" : negative <= 2 ? "yellow" : "red") as Level, detail: `${negative} 条负面未闭环` },
  ];
});

const alerts = computed(() => {
  const rows: { moduleLabel: string; title: string; status: string; updatedAt: number }[] = [];
  for (const key of Object.keys(businessModules) as BusinessModuleKey[]) {
    for (const record of listOf(key)) {
      if (!["pending", "risk", "high", "blocked"].includes(record.status)) continue;
      rows.push({ moduleLabel: businessModules[key], title: record.title, status: record.status, updatedAt: record.updatedAt });
    }
  }
  return rows.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 3);
});

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  loading.value = true;
  try {
    records.value = await readAllBusinessRecords(directory);
  } catch (error) {
    ElMessage.error(`驾驶舱加载失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    loading.value = false;
  }
}

onMounted(reload);
</script>

<style scoped lang="scss">
.pilotPanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.piHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  .piTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .piSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.pillarGrid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 10px;

  .pillarCard {
    padding: 12px 14px;
    border-radius: 10px;
    border: 1px solid var(--el-border-color-light);
    display: flex;
    flex-direction: column;
    gap: 4px;

    &.green { border-color: var(--el-color-success); background: var(--el-color-success-light-9); }
    &.yellow { border-color: var(--el-color-warning); background: var(--el-color-warning-light-9); }
    &.red { border-color: var(--el-color-danger); background: var(--el-color-danger-light-9); }

    .pillarName { font-size: 13px; font-weight: 600; }
    .pillarLevel { font-size: 22px; font-weight: 700; }
    &.green .pillarLevel { color: var(--el-color-success); }
    &.yellow .pillarLevel { color: var(--el-color-warning); }
    &.red .pillarLevel { color: var(--el-color-danger); }
    .pillarDetail { font-size: 12px; color: var(--el-text-color-secondary); }
  }
}

.piSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;

  h3 { margin: 0 0 10px; font-size: 14px; }
}

.countGrid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  gap: 8px;

  .countItem {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 10px;
    border-radius: 6px;
    background: var(--el-fill-color-light);
    font-size: 12px;

    &.empty { opacity: 0.6; }
    .countValue { font-weight: 700; color: var(--el-color-primary); }
  }
}
</style>
