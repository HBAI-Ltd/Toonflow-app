<template>
  <div class="harnessOpsPanel">
    <header class="hoHeader">
      <div>
        <h2 class="hoTitle">调度降本</h2>
        <p class="hoSubtitle">成本沙盘 · 语义预检 · 阶段冻结 · 流量导出</p>
      </div>
      <div class="hoActions">
        <el-button size="small" :icon="Download" @click="exportTraffic">导出流量</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="saveSnapshot">保存快照</el-button>
      </div>
    </header>

    <section class="hoSection">
      <h3>成本沙盘<span v-if="!harness.hasGraph" class="hint">（尚未构图，请到「调度沙盘」面板构建）</span></h3>
      <div class="statGrid">
        <div class="statCard"><span class="statValue">{{ harness.stats.total }}</span><span class="statLabel">任务总数</span></div>
        <div class="statCard"><span class="statValue">{{ harness.stats.done }}</span><span class="statLabel">已完成</span></div>
        <div class="statCard"><span class="statValue">{{ harness.stats.failed }}</span><span class="statLabel">失败</span></div>
        <div class="statCard"><span class="statValue">{{ harness.stats.pending }}</span><span class="statLabel">待执行</span></div>
      </div>
      <div v-if="harness.budgetEstimate" class="estimateBlock">
        <div class="estimateRow">
          <span>预估 Token 成本：<strong>¥{{ harness.budgetEstimate.tokenYuan.toFixed(2) }}</strong></span>
          <span>预估耗时：<strong>{{ Math.ceil(harness.budgetEstimate.wallClockSeconds) }}s</strong>（串行 {{ Math.ceil(harness.budgetEstimate.seconds) }}s，并行系数 {{ harness.budgetEstimate.parallelFactor }}）</span>
          <span>预算上限：<strong>{{ harness.budget.maxTokens }}</strong> tokens / <strong>{{ harness.budget.maxMinutes }}</strong> min</span>
          <span>路由阈值：<strong>{{ harness.currentSurface.routingPolicy.failUpgradeThreshold }}</strong> 次失败升级</span>
        </div>
        <el-table :data="harness.budgetEstimate.byCategory" size="small" border>
          <el-table-column prop="category" label="类别" width="140" />
          <el-table-column prop="count" label="任务数" width="90" align="right" />
          <el-table-column prop="weight" label="权重" width="90" align="right" />
          <el-table-column label="成本(¥)" width="110" align="right"><template #default="{ row }">{{ row.tokenYuan.toFixed(2) }}</template></el-table-column>
          <el-table-column label="耗时(s)" width="100" align="right"><template #default="{ row }">{{ Math.ceil(row.seconds) }}</template></el-table-column>
        </el-table>
      </div>
    </section>

    <section class="hoSection">
      <h3>语义预检<span class="hint">（同指纹 5 秒内直接复用结果，避免重复消耗 Token）</span></h3>
      <el-input v-model="precheckInput" type="textarea" :rows="3" resize="vertical" placeholder="粘贴待检查的提示词 / 分镜描述，同内容重复预检直接命中本地缓存" />
      <div class="precheckActions">
        <el-button size="small" type="primary" :loading="precheckLoading" @click="runPrecheck">开始预检</el-button>
        <el-button v-if="precheckLoading" size="small" @click="cancelPrecheck">中断</el-button>
        <el-tag v-if="precheckCached" size="small" type="success">命中缓存</el-tag>
      </div>
      <pre v-if="precheckResult" class="precheckResult">{{ precheckResult }}</pre>
    </section>

    <section class="hoSection">
      <h3>阶段冻结</h3>
      <div class="freezeRow">
        <el-select v-model="freezeStage" placeholder="选择阶段" size="small" style="width: 160px">
          <el-option v-for="stage in freezeStages" :key="stage" :label="stage" :value="stage" />
        </el-select>
        <el-button size="small" type="warning" @click="freeze">冻结</el-button>
        <el-button size="small" @click="unfreeze">撤销冻结</el-button>
        <span class="hint">冻结状态保存在 localStorage，冻结阶段不会被自动调度执行</span>
      </div>
      <div class="frozenList">
        <el-tag v-for="stage in frozenStages" :key="stage" size="small" type="warning" closable @close="unfreezeStage(stage)">{{ stage }}</el-tag>
        <span v-if="!frozenStages.length" class="muted">暂无冻结阶段</span>
      </div>
    </section>

    <section class="hoSection">
      <h3>历史快照</h3>
      <el-table :data="records" size="small" border empty-text="暂无快照">
        <el-table-column prop="title" label="快照" min-width="180" />
        <el-table-column label="任务/成本" min-width="200">
          <template #default="{ row }">{{ row.fields.total }} 任务 · ¥{{ Number(row.fields.tokenYuan ?? 0).toFixed(2) }} · {{ row.fields.done }}/{{ row.fields.failed }} 成/败</template>
        </el-table-column>
        <el-table-column label="保存时间" width="170"><template #default="{ row }">{{ new Date(row.createdAt).toLocaleString() }}</template></el-table-column>
        <el-table-column label="操作" width="90"><template #default="{ row }"><el-button size="small" text type="danger" @click="remove(row.id)">删除</el-button></template></el-table-column>
      </el-table>
    </section>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconDownload as Download } from "@tabler/icons-vue";
import { useHarnessStore } from "@/stores/harness";
import { useWorkspaceStore } from "@/stores/workspace";
import { addBusinessRecord, readBusinessRecords, removeBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";
import { downloadTextFile, requestAgentText } from "@/lib/agentText";

// ACT: 语义预检指纹用 SHA-256(输入文本)，进程内 Map 缓存；不持久化，刷新页面后失效（避免脏数据跨项目串用）。
// 阶段冻结只记录 localStorage 标记，实际跳过逻辑由调度面板读取（本次仅做登记）。
const freezeCacheKey = "md_harness_frozen_v1";
const freezeStages = ["previs", "imageGen", "consistency", "videoGen", "audio"];
const precheckCache = new Map<string, { at: number; result: string }>();

const harness = useHarnessStore();
const workspaceStore = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const saving = ref(false);
const precheckInput = ref("");
const precheckLoading = ref(false);
const precheckResult = ref("");
const precheckCached = ref(false);
const precheckController = ref<AbortController | null>(null);
const freezeStage = ref("");
const frozenStages = ref<string[]>([]);

function requireDirectory() {
  const directory = workspaceStore.project?.directory;
  if (!directory) throw new Error("请先选择工作目录");
  return directory;
}

async function reload() {
  try {
    records.value = await readBusinessRecords(requireDirectory(), "harness");
  } catch (error) {
    ElMessage.error((error as Error).message);
  }
}

async function digest(text: string) {
  const buffer = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buffer)).map(byte => byte.toString(16).padStart(2, "0")).join("");
}

async function runPrecheck() {
  const input = precheckInput.value.trim();
  if (!input) {
    ElMessage.warning("请输入待预检内容");
    return;
  }
  precheckCached.value = false;
  const fingerprint = await digest(input);
  const cached = precheckCache.get(fingerprint);
  if (cached && Date.now() - cached.at < 5000) {
    precheckResult.value = cached.result;
    precheckCached.value = true;
    return;
  }
  precheckLoading.value = true;
  precheckResult.value = "";
  precheckController.value = new AbortController();
  try {
    const result = await requestAgentText([
      "你是漫剧生成调度器的语义预检员，请对以下内容做静态检查：",
      "1) 是否包含敏感词 / 侵权 IP / 违规场景；2) 角色 / 场景描述是否一致；3) 是否存在歧义或缺失信息。",
      "输出：风险等级（低/中/高）+ 问题清单（无问题写「通过」）+ 改进建议（1-2 条）。",
      "待检内容：",
      input,
    ].join("\n"), { signal: precheckController.value.signal });
    precheckResult.value = result;
    precheckCache.set(fingerprint, { at: Date.now(), result });
  } catch (error) {
    if ((error as Error).name !== "AbortError") ElMessage.error((error as Error).message);
  } finally {
    precheckLoading.value = false;
    precheckController.value = null;
  }
}

function cancelPrecheck() {
  precheckController.value?.abort();
}

function loadFrozen() {
  try {
    const raw = localStorage.getItem(freezeCacheKey);
    frozenStages.value = raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    frozenStages.value = [];
  }
}

function persistFrozen() {
  localStorage.setItem(freezeCacheKey, JSON.stringify(frozenStages.value));
}

function freeze() {
  if (!freezeStage.value) {
    ElMessage.warning("请选择阶段");
    return;
  }
  if (!frozenStages.value.includes(freezeStage.value)) {
    frozenStages.value = [...frozenStages.value, freezeStage.value];
    persistFrozen();
  }
}

function unfreeze() {
  if (!freezeStage.value) return;
  frozenStages.value = frozenStages.value.filter(item => item !== freezeStage.value);
  persistFrozen();
}

function unfreezeStage(stage: string) {
  frozenStages.value = frozenStages.value.filter(item => item !== stage);
  persistFrozen();
}

function exportTraffic() {
  const payload = {
    exportedAt: new Date().toISOString(),
    stats: harness.stats,
    budget: harness.budget,
    budgetEstimate: harness.budgetEstimate,
    routingPolicy: harness.currentSurface.routingPolicy,
    frozenStages: frozenStages.value,
    logs: harness.logs,
  };
  downloadTextFile(`harness-traffic-${Date.now()}.json`, JSON.stringify(payload, null, 2));
  ElMessage.success("已导出");
}

async function saveSnapshot() {
  saving.value = true;
  try {
    const estimate = harness.budgetEstimate;
    await addBusinessRecord(requireDirectory(), "harness", {
      title: `快照 ${new Date().toLocaleString()}`,
      status: "done",
      fields: {
        total: harness.stats.total,
        done: harness.stats.done,
        failed: harness.stats.failed,
        tokenYuan: estimate?.tokenYuan ?? 0,
        wallClockSeconds: estimate?.wallClockSeconds ?? 0,
        frozenStages: frozenStages.value,
      },
    });
    ElMessage.success("快照已保存");
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    saving.value = false;
  }
}

async function remove(id: string) {
  try {
    await removeBusinessRecord(requireDirectory(), "harness", id);
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  }
}

onMounted(async () => {
  loadFrozen();
  await reload();
});
</script>

<style scoped lang="scss">
.harnessOpsPanel {
  height: 100%;
  overflow: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.hoHeader {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  flex-wrap: wrap;
}

.hoTitle {
  margin: 0;
  font-size: 18px;
  color: var(--el-text-color-primary);
}

.hoSubtitle {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.hoActions {
  display: flex;
  gap: 8px;
}

.hoSection {
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  padding: 12px;
  background: var(--el-bg-color);
  display: flex;
  flex-direction: column;
  gap: 10px;

  h3 {
    margin: 0;
    font-size: 14px;
    color: var(--el-text-color-primary);
  }
}

.hint {
  font-size: 12px;
  font-weight: normal;
  color: var(--el-text-color-secondary);
  margin-left: 8px;
}

.statGrid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 10px;
}

.statCard {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 12px;
  border-radius: 6px;
  background: var(--el-fill-color-light);
}

.statValue {
  font-size: 22px;
  font-weight: 600;
  color: var(--el-color-primary);
}

.statLabel {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.estimateBlock {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.estimateRow {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  font-size: 13px;
  color: var(--el-text-color-regular);
}

.precheckActions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.precheckResult {
  margin: 0;
  padding: 10px;
  border-radius: 6px;
  background: var(--el-fill-color-light);
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 13px;
  line-height: 1.7;
  color: var(--el-text-color-regular);
  font-family: inherit;
}

.freezeRow {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.frozenList {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.muted {
  color: var(--el-text-color-secondary);
  font-size: 12px;
}
</style>
