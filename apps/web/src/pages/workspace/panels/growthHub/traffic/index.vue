<template>
  <div class="trafficPanel">
    <inboxBanner module="traffic" :directory="directory" @read="reload" />
    <header class="tfHeader">
      <div>
        <h2 class="tfTitle">投流分析</h2>
        <p class="tfSubtitle">回本测算 · AI 投放建议 · 高互动段落登记</p>
      </div>
      <el-button size="small" type="primary" :icon="FolderOpened" :disabled="!result" @click="saveRecord">保存分析</el-button>
    </header>

    <section class="tfSection">
      <h3>回本测算</h3>
      <div class="calcForm">
        <el-input-number v-model="budget" size="small" :min="0" :max="10000000" aria-label="投放预算（元）" />
        <el-input-number v-model="perWan" size="small" :min="0.1" :max="10000" aria-label="万播收益（元）" />
        <el-input-number v-model="expectedWan" size="small" :min="0" :max="100000" aria-label="预计播放（万）" />
        <el-button size="small" type="primary" @click="calculate">测算</el-button>
      </div>
      <p class="formHint">依次填写：预算(元) / 万播收益(元) / 预计播放(万)</p>
      <div v-if="result" class="calcResult">
        <div class="resultCard" :class="result.level">
          <span class="resultLabel">净收益</span>
          <span class="resultValue">{{ result.netReturn.toFixed(0) }} 元</span>
        </div>
        <div class="resultCard">
          <span class="resultLabel">回本所需播放</span>
          <span class="resultValue">{{ result.paybackViews.toLocaleString() }}</span>
        </div>
        <div class="resultCard">
          <span class="resultLabel">回本比</span>
          <span class="resultValue">{{ (result.ratio * 100).toFixed(0) }}%</span>
        </div>
        <el-tag :type="levelTag" size="large">{{ levelText }}</el-tag>
      </div>
    </section>

    <section class="tfSection">
      <div class="sectionHeader">
        <h3>AI 投放建议</h3>
        <el-button size="small" :icon="Wand" :loading="advising" :disabled="!result" @click="advise">生成建议</el-button>
      </div>
      <p v-if="advice" class="adviceText">{{ advice }}</p>
      <el-empty v-else description="完成测算后生成 150 字内投放建议" :image-size="60" />
    </section>

    <section class="tfSection">
      <div class="sectionHeader">
        <h3>高互动段落</h3>
        <el-button size="small" :icon="Plus" @click="addHighlight">登记段落</el-button>
      </div>
      <div v-for="(item, index) in highlights" :key="index" class="highlightRow">
        <el-input v-model="item.time" size="small" placeholder="时间点 如 00:32" class="hlTime" />
        <el-input v-model="item.highlight" size="small" placeholder="互动点描述（弹幕密集/评论暴涨的原因）" class="hlDesc" />
        <el-button size="small" text :loading="item.extracting" @click="extractVisual(item)">AI 提取视觉特征</el-button>
        <el-button size="small" text type="danger" @click="highlights.splice(index, 1)">删除</el-button>
        <p v-if="item.visual" class="hlVisual">{{ item.visual }}</p>
      </div>
      <p v-if="!highlights.length" class="emptyNote">登记高互动段落，沉淀可复用的视觉特征。</p>
    </section>

    <section class="tfSection">
      <div class="sectionHeader">
        <h3>最近分析记录</h3>
        <el-button size="small" :icon="Refresh" @click="reload">刷新</el-button>
      </div>
      <el-table v-if="records.length" :data="records" size="small" border>
        <el-table-column prop="title" label="分析" min-width="180" show-overflow-tooltip />
        <el-table-column label="净收益" width="110">
          <template #default="{ row }">{{ Number(row.fields.netReturn ?? 0).toFixed(0) }} 元</template>
        </el-table-column>
        <el-table-column label="回本比" width="100">
          <template #default="{ row }">{{ (Number(row.fields.ratio ?? 0) * 100).toFixed(0) }}%</template>
        </el-table-column>
        <el-table-column label="时间" width="170">
          <template #default="{ row }">{{ new Date(row.createdAt).toLocaleString() }}</template>
        </el-table-column>
      </el-table>
      <div v-else class="recordEmpty">
        <p class="emptyNote">尚无投流分析记录：完成一次测算并保存后，可在这里回看历史结论。</p>
        <el-button size="small" type="primary" @click="calculate">开始测算</el-button>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import {
  IconWand as Wand,
  IconPlus as Plus,
  IconFolderOpen as FolderOpened,
  IconRefresh as Refresh,
} from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { requestAgentText } from "@/lib/agentText";
import { addBusinessRecord, readBusinessRecords, type BusinessRecord } from "@/lib/businessRecords";
import inboxBanner from "../components/inboxBanner.vue";

interface Highlight { time: string; highlight: string; visual: string; extracting: boolean }

const workspace = useWorkspaceStore();
const directory = computed(() => workspace.project?.directory);
const budget = ref(5000);
const perWan = ref(50);
const expectedWan = ref(20);
const result = ref<{ netReturn: number; paybackViews: number; ratio: number; level: "green" | "yellow" | "red" }>();
const advice = ref("");
const advising = ref(false);
const highlights = ref<Highlight[]>([]);
const records = ref<BusinessRecord[]>([]);

const levelTag = computed(() => result.value?.level === "green" ? "success" : result.value?.level === "yellow" ? "warning" : "danger");
const levelText = computed(() => result.value?.level === "green" ? "可回收" : result.value?.level === "yellow" ? "偏紧" : "高风险");

function calculate() {
  const paybackViews = Math.ceil((budget.value / perWan.value) * 10000);
  const netReturn = expectedWan.value * perWan.value - budget.value;
  const ratio = paybackViews > 0 ? (expectedWan.value * 10000) / paybackViews : 0;
  const level = netReturn >= 0 ? "green" : ratio >= 0.6 ? "yellow" : "red";
  result.value = { netReturn, paybackViews, ratio, level };
}

function localAdvice() {
  if (!result.value) return "";
  if (result.value.level === "green") return "测算可回收。建议先小预算测试 3 条素材，保留 CTR 最高的一条加量；高互动段落剪成 15 秒竖版做二次投放。";
  if (result.value.level === "yellow") return "回本比偏紧。建议压低单条素材成本、优先投高互动段落同款开头，并把预算拆成两批，第一批验证后再放量。";
  return "当前测算高风险。建议暂停大额投放，先优化前 3 秒钩子与封面点击率，或改走自然流量 + 分账模式验证内容。";
}

async function advise() {
  if (!result.value) return;
  advising.value = true;
  try {
    advice.value = await requestAgentText([
      "你是短剧投流优化师。基于以下测算给出 150 字以内的投放建议，纯文本，不要 markdown。",
      `预算 ${budget.value} 元，万播收益 ${perWan.value} 元，预计播放 ${expectedWan.value} 万，净收益 ${result.value.netReturn.toFixed(0)} 元，回本比 ${(result.value.ratio * 100).toFixed(0)}%，结论 ${levelText.value}。`,
    ].join("\n"));
  } catch {
    advice.value = localAdvice();
    ElMessage.info("AI 不可用，已使用本地规则建议");
  } finally {
    advising.value = false;
  }
}

function addHighlight() {
  highlights.value.push({ time: "", highlight: "", visual: "", extracting: false });
}

async function extractVisual(item: Highlight) {
  if (!item.highlight.trim()) { ElMessage.warning("请先填写互动点描述"); return; }
  item.extracting = true;
  try {
    const answer = await requestAgentText([
      "从以下高互动段落描述中提取视觉特征，输出 JSON：{\"shotSize\":\"景别\",\"camera\":\"运镜\",\"emotion\":\"情绪\",\"hook\":\"钩子类型\"}。只输出 JSON。",
      `描述：${item.highlight}`,
    ].join("\n"));
    const matched = answer.match(/\{[\s\S]*\}/);
    item.visual = matched ? matched[0] : answer;
  } catch {
    ElMessage.info("AI 提取失败，已保留手工登记的互动描述");
  } finally {
    item.extracting = false;
  }
}

async function saveRecord() {
  if (!directory.value || !result.value) { ElMessage.warning("请先选择工作目录并完成测算"); return; }
  try {
    await addBusinessRecord(directory.value, "traffic", {
      title: `投流分析 ${new Date().toLocaleString()}`,
      status: result.value.level === "red" ? "risk" : "done",
      fields: { budget: budget.value, perWan: perWan.value, expectedWan: expectedWan.value, ...result.value, advice: advice.value, highlights: highlights.value },
    });
    ElMessage.success("投流分析已保存");
    await reload();
  } catch (error) {
    ElMessage.error(`保存失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

async function reload() {
  const dir = directory.value;
  if (!dir) return;
  try {
    records.value = (await readBusinessRecords(dir, "traffic")).reverse();
  } catch (error) {
    ElMessage.error(`加载投流记录失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

onMounted(reload);
</script>

<style scoped lang="scss">
.trafficPanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.tfHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  .tfTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .tfSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.tfSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;

  h3 { margin: 0; font-size: 14px; }
  .sectionHeader { display: flex; align-items: center; justify-content: space-between; h3 { margin: 0; } }
}

.calcForm { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.formHint { margin: 0; font-size: 12px; color: var(--el-text-color-secondary); }

.calcResult {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;

  .resultCard {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 8px 14px;
    border-radius: 8px;
    background: var(--el-fill-color-light);

    &.green { background: var(--el-color-success-light-9); }
    &.yellow { background: var(--el-color-warning-light-9); }
    &.red { background: var(--el-color-danger-light-9); }

    .resultLabel { font-size: 11px; color: var(--el-text-color-secondary); }
    .resultValue { font-size: 18px; font-weight: 700; }
  }
}

.adviceText { margin: 0; font-size: 13px; line-height: 1.7; white-space: pre-wrap; }

.highlightRow {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;

  .hlTime { width: 110px; }
  .hlDesc { flex: 1; min-width: 200px; }
  .hlVisual { width: 100%; margin: 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.emptyNote { margin: 0; font-size: 12px; color: var(--el-text-color-secondary); }
</style>
