<template>
  <div class="revenuePanel">
    <header class="rvHeader">
      <h2 class="rvTitle">收益沙盘</h2>
      <el-tag size="small" type="warning">决策参照，非收益承诺</el-tag>
    </header>

    <div class="rvForm">
      <el-input v-model="projectName" aria-label="项目名称" placeholder="项目名称" size="small" class="rvNameInput" />
      <el-input-number v-model="episodes" aria-label="集数" :min="1" :max="999" size="small" controlsPosition="right" />
      <el-input-number v-model="views" aria-label="预期单集播放（万）" :min="1" :max="10000" size="small" controlsPosition="right" />
      <el-button type="primary" size="small" :loading="loading" @click="run">生成沙盘</el-button>
    </div>
    <p class="rvFormHint">依次填写：项目名称 / 集数 / 预期单集播放（万）</p>

    <template v-if="sandbox">
      <el-alert type="warning" :closable="false" class="rvNote" showIcon title="以下为四出口收益预期对比，仅供决策参照，不构成收益承诺。" />
      <el-table :data="sandbox.estimates" size="small" class="rvTable" border>
        <el-table-column prop="outlet" label="出口" width="110" />
        <el-table-column prop="expectedPerWan" label="每万收益(元)" width="110" align="right" />
        <el-table-column prop="expectedCost" label="预期成本(元)" width="110" align="right" />
        <el-table-column label="回收周期" width="110" align="right">
          <template #default="{ row }">{{ row.paybackPeriodDays < 0 ? "—" : row.paybackPeriodDays + " 天" }}</template>
        </el-table-column>
        <el-table-column prop="basis" label="收益口径" minWidth="200" showOverflowTooltip />
      </el-table>
    </template>
    <el-empty v-else description="填写项目信息后生成四出口收益沙盘" />
  </div>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { ElMessage } from "element-plus";
import http from "@/lib/http";

interface RevenueEstimate { outlet: string; expectedPerWan: number; expectedCost: number; paybackPeriodDays: number; basis: string; note: string }
interface RevenueSandbox { projectName: string; estimates: RevenueEstimate[]; generatedAt: number; note: string }

const projectName = ref("");
const episodes = ref(10);
const views = ref(5);
const loading = ref(false);
const sandbox = ref<RevenueSandbox>();

async function run() {
  if (!projectName.value.trim()) { ElMessage.warning("请输入项目名称"); return; }
  loading.value = true;
  try {
    sandbox.value = await http<RevenueSandbox>({ method: "POST", url: "/api/revenue/estimate", data: { projectName: projectName.value.trim(), plan: { episodes: episodes.value, expectedViewsPerEpisode: views.value } } });
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped lang="scss">
.revenuePanel {
  height: 100%;
  overflow: auto;
  padding: 16px;

  .rvHeader {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 14px;

    .rvTitle { margin: 0; font-size: 16px; }
  }

  .rvForm {
    display: flex;
    gap: 10px;
    align-items: center;
    flex-wrap: wrap;

    .rvNameInput { width: 200px; }
  }

  .rvFormHint { color: var(--el-text-color-secondary); font-size: 12px; margin: 8px 0 14px; }
  .rvNote { margin-bottom: 12px; }
  .rvTable { width: 100%; }
}
</style>
