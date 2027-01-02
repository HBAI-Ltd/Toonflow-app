<template>
  <div class="directorPanel">
    <header class="drHeader">
      <div>
        <h2 class="drTitle">导演中枢</h2>
        <p class="drSubtitle">主控裁决 · 质量仲裁 · 冲突优先级与硬指标退回</p>
      </div>
      <el-button size="small" :icon="Refresh" :loading="loading" @click="reload">刷新</el-button>
    </header>

    <el-alert v-if="inboxRecord" type="info" :closable="false" showIcon class="drInbox">
      <template #title>
        <div class="drInboxRow">
          <span>导演中枢收件箱：{{ inboxRecord.title }}</span>
          <el-button size="small" text type="primary" @click="markInboxRead">标记已读</el-button>
        </div>
      </template>
    </el-alert>

    <el-tabs v-model="activeTab" class="drTabs">
      <el-tab-pane label="主控裁决" name="verdict">
        <section class="drSection">
          <div class="drFormRow">
            <label class="drField">
              <span>目标平台</span>
              <el-select v-model="platformKey" size="small" class="drSelect">
                <el-option v-for="item in directorPlatformBaselines" :key="item.key" :label="item.label" :value="item.key" />
              </el-select>
            </label>
            <span class="drBaseline">{{ currentBaseline.baseline }}</span>
          </div>

          <div class="drPresets">
            <span class="drPresetsLabel">冲突预设</span>
            <el-button v-for="preset in directorConflictPresets" :key="preset.id" size="small" @click="applyPreset(preset)">
              {{ preset.label }}
            </el-button>
          </div>

          <el-input
            v-model="conflictText"
            type="textarea"
            :rows="5"
            resize="vertical"
            placeholder="描述需要裁决的创作冲突，例如：结局反转需要铺垫角色弧光，但平台要求更快进入反转。" />

          <div class="drActions">
            <el-button size="small" type="primary" :loading="verdictLoading" :disabled="!conflictText.trim()" @click="runVerdict">AI 裁决</el-button>
            <el-button v-if="verdictLoading" size="small" type="danger" @click="stop">停止</el-button>
            <span class="drPriorityHint">裁决顺序：弧光终点 &gt; 平台节奏基线 &gt; 情绪结构</span>
          </div>

          <el-alert v-if="verdictError" type="error" :closable="false" showIcon :title="verdictError" class="drAlert" />

          <div v-if="verdict" class="drResult">
            <div class="drResultHead">
              <h3>裁决结论</h3>
              <el-tag size="small" type="primary">依据：{{ verdict.priority }}</el-tag>
            </div>
            <p class="drDecision">{{ verdict.decision }}</p>
            <div v-if="verdict.reasons.length" class="drListBlock">
              <h4>裁决理由</h4>
              <ul><li v-for="(item, index) in verdict.reasons" :key="index">{{ item }}</li></ul>
            </div>
            <div v-if="verdict.suggestions.length" class="drListBlock">
              <h4>执行建议</h4>
              <ul><li v-for="(item, index) in verdict.suggestions" :key="index">{{ item }}</li></ul>
            </div>
            <div v-if="verdict.rejected.length" class="drListBlock">
              <h4>否决方案</h4>
              <ul><li v-for="(item, index) in verdict.rejected" :key="index">{{ item }}</li></ul>
            </div>
          </div>
        </section>
      </el-tab-pane>

      <el-tab-pane label="质量仲裁" name="arbitration">
        <section class="drSection">
          <el-input
            v-model="arbitrationContent"
            type="textarea"
            :rows="6"
            resize="vertical"
            placeholder="粘贴待仲裁的剧本、分镜或成片说明，AI 将按技能评分、叙事一致性、空间事实三项硬指标仲裁。" />
          <div class="drActions">
            <el-button size="small" type="primary" :loading="arbitrationLoading" :disabled="!arbitrationContent.trim()" @click="runArbitration">AI 仲裁</el-button>
            <el-button v-if="arbitrationLoading" size="small" type="danger" @click="stop">停止</el-button>
            <span class="drPriorityHint">任一指标 &lt; 60 判红并退回修改</span>
          </div>

          <el-alert v-if="arbitrationError" type="error" :closable="false" showIcon :title="arbitrationError" class="drAlert" />

          <div v-if="arbitration" class="drResult">
            <div class="drResultHead">
              <h3>仲裁结论</h3>
              <el-tag size="small" :type="verdictTagType(arbitration.verdict)">{{ verdictLabel(arbitration.verdict) }}</el-tag>
            </div>
            <div class="drScores">
              <div class="drScoreCard" :class="scoreClass(arbitration.skillScore)">
                <span class="drScoreValue">{{ arbitration.skillScore }}</span>
                <span class="drScoreLabel">技能评分</span>
              </div>
              <div class="drScoreCard" :class="scoreClass(arbitration.narrativeScore)">
                <span class="drScoreValue">{{ arbitration.narrativeScore }}</span>
                <span class="drScoreLabel">叙事一致性</span>
              </div>
              <div class="drScoreCard" :class="scoreClass(arbitration.spatialScore)">
                <span class="drScoreValue">{{ arbitration.spatialScore }}</span>
                <span class="drScoreLabel">空间事实</span>
              </div>
            </div>
            <p class="drDecision">{{ arbitration.summary }}</p>
            <div v-if="arbitration.issues.length" class="drListBlock">
              <h4>问题清单</h4>
              <ul><li v-for="(item, index) in arbitration.issues" :key="index">{{ item }}</li></ul>
            </div>
          </div>
        </section>
      </el-tab-pane>
    </el-tabs>

    <section class="drSection">
      <h3>裁决与仲裁记录</h3>
      <el-table :data="records" size="small" border emptyText="暂未保存裁决或仲裁记录">
        <el-table-column prop="title" label="记录" minWidth="200" showOverflowTooltip />
        <el-table-column label="类型" width="100">
          <template #default="{ row }">{{ row.fields.kind === "arbitration" ? "质量仲裁" : "主控裁决" }}</template>
        </el-table-column>
        <el-table-column label="结论" width="110">
          <template #default="{ row }">
            <el-tag v-if="row.fields.kind === 'arbitration'" size="small" :type="verdictTagType(String(row.fields.verdict ?? 'red') as Verdict)">{{ verdictLabel(String(row.fields.verdict ?? 'red') as Verdict) }}</el-tag>
            <el-tag v-else size="small" type="primary">{{ row.fields.priority || "已裁决" }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="时间" width="170">
          <template #default="{ row }">{{ new Date(row.updatedAt).toLocaleString() }}</template>
        </el-table-column>
      </el-table>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { IconRefresh as Refresh } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { requestAgentText } from "@/lib/agentText";
import { addBusinessRecord, readBusinessRecords, updateBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";
import {
  buildArbitrationPrompt,
  buildVerdictPrompt,
  directorConflictPresets,
  directorPlatformBaselines,
  parseArbitrationResult,
  parseVerdictResult,
  platformBaselineOf,
  type DirectorArbitration,
  type DirectorConflictPreset,
  type DirectorVerdict,
} from "./directorLogic";

type Verdict = "green" | "yellow" | "red";

const workspace = useWorkspaceStore();
const activeTab = ref<"verdict" | "arbitration">("verdict");
const loading = ref(false);
const records = ref<BusinessRecord[]>([]);
const inboxRecord = ref<BusinessRecord>();

const platformKey = ref(directorPlatformBaselines[0]!.key);
const conflictText = ref("");
const verdict = ref<DirectorVerdict>();
const verdictLoading = ref(false);
const verdictError = ref("");

const arbitrationContent = ref("");
const arbitration = ref<DirectorArbitration>();
const arbitrationLoading = ref(false);
const arbitrationError = ref("");

let controller: AbortController | undefined;

const currentBaseline = computed(() => platformBaselineOf(platformKey.value));

function verdictLabel(value: Verdict) {
  return { green: "绿·通过", yellow: "黄·待优化", red: "红·退回" }[value];
}

function verdictTagType(value: Verdict) {
  return value === "green" ? "success" : value === "yellow" ? "warning" : "danger";
}

function scoreClass(score: number) {
  return score < 60 ? "red" : score < 80 ? "yellow" : "green";
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function applyPreset(preset: DirectorConflictPreset) {
  conflictText.value = `${preset.label}：${preset.description}`;
}

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) { records.value = []; inboxRecord.value = undefined; return; }
  loading.value = true;
  try {
    const list = await readBusinessRecords(directory, "director");
    if (workspace.project?.directory !== directory) return;
    records.value = list.slice().reverse();
    inboxRecord.value = list.filter(record => record.status === "new").slice(-1)[0];
  } catch (error) {
    ElMessage.error(`导演中枢加载失败：${errorText(error)}`);
  } finally {
    loading.value = false;
  }
}

async function saveRecord(kind: "verdict" | "arbitration", title: string, fields: Record<string, unknown>) {
  const directory = workspace.project?.directory;
  if (!directory) return false;
  try {
    await addBusinessRecord(directory, "director", { title, status: "done", fields: { kind, ...fields } });
    if (workspace.project?.directory !== directory) return true;
    await reload();
    return true;
  } catch (error) {
    ElMessage.warning(`结果已生成，但保存失败：${errorText(error)}`);
    return false;
  }
}

async function runVerdict() {
  const text = conflictText.value.trim();
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (!text) { ElMessage.warning("请先填写待裁决冲突"); return; }
  verdictLoading.value = true;
  verdictError.value = "";
  verdict.value = undefined;
  controller = new AbortController();
  try {
    const raw = await requestAgentText(buildVerdictPrompt(text, platformKey.value), { signal: controller.signal });
    const result = parseVerdictResult(raw);
    verdict.value = result;
    await saveRecord("verdict", `主控裁决 · ${result.decision.slice(0, 20)}`, {
      platform: currentBaseline.value.label,
      conflict: text,
      ...result,
    });
    ElMessage.success("主控裁决已生成");
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") return;
    verdictError.value = `裁决失败：${errorText(error)}`;
    ElMessage.error(verdictError.value);
  } finally {
    verdictLoading.value = false;
    controller = undefined;
  }
}

async function runArbitration() {
  const content = arbitrationContent.value.trim();
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (!content) { ElMessage.warning("请先填写待仲裁内容"); return; }
  arbitrationLoading.value = true;
  arbitrationError.value = "";
  arbitration.value = undefined;
  controller = new AbortController();
  try {
    const raw = await requestAgentText(buildArbitrationPrompt(content), { signal: controller.signal });
    const result = parseArbitrationResult(raw);
    arbitration.value = result;
    await saveRecord("arbitration", `质量仲裁 · ${verdictLabel(result.verdict)}`, { content, ...result });
    ElMessage.success("质量仲裁已生成");
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") return;
    arbitrationError.value = `仲裁失败：${errorText(error)}`;
    ElMessage.error(arbitrationError.value);
  } finally {
    arbitrationLoading.value = false;
    controller = undefined;
  }
}

function stop() {
  controller?.abort();
  ElMessage.info("已停止生成");
}

async function markInboxRead() {
  const directory = workspace.project?.directory;
  const record = inboxRecord.value;
  if (!directory || !record) return;
  try {
    await updateBusinessRecord(directory, "director", record.id, { status: "read" });
    inboxRecord.value = undefined;
    await reload();
  } catch (error) {
    ElMessage.error(`标记已读失败：${errorText(error)}`);
  }
}

onMounted(reload);
watch(() => workspace.project?.directory, () => { void reload(); });
onBeforeUnmount(() => { controller?.abort(); });
</script>

<style scoped lang="scss">
.directorPanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;

  .drHeader {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;

    .drTitle { margin: 0; font-size: 18px; font-weight: 600; }
    .drSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
  }

  .drInboxRow { display: flex; align-items: center; justify-content: space-between; gap: 8px; }

  .drTabs {
    border: 1px solid var(--el-border-color-light);
    border-radius: 10px;
    padding: 0 12px 12px;
  }

  .drSection {
    border: 1px solid var(--el-border-color-light);
    border-radius: 10px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;

    h3 { margin: 0; font-size: 14px; }
  }

  .drTabs .drSection { border: none; padding: 8px 0 0; }

  .drFormRow {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;

    .drField { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; }
    .drSelect { width: 120px; }
    .drBaseline { font-size: 12px; color: var(--el-text-color-secondary); }
  }

  .drPresets {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;

    .drPresetsLabel { font-size: 12px; color: var(--el-text-color-secondary); }
  }

  .drActions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .drPriorityHint { font-size: 12px; color: var(--el-text-color-secondary); }
  .drAlert { margin-top: 2px; }

  .drResult {
    border: 1px solid var(--el-border-color-light);
    border-radius: 8px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;

    .drResultHead {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;

      h3 { margin: 0; }
    }

    .drDecision { margin: 0; font-size: 14px; line-height: 1.7; }

    .drListBlock {
      h4 { margin: 0 0 4px; font-size: 13px; }
      ul { margin: 0; padding-left: 18px; font-size: 12px; line-height: 1.7; color: var(--el-text-color-regular); }
    }
  }

  .drScores {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
    gap: 10px;

    .drScoreCard {
      border: 1px solid var(--el-border-color-light);
      border-radius: 8px;
      padding: 10px;
      display: flex;
      flex-direction: column;
      gap: 4px;

      &.green { border-color: var(--el-color-success); }
      &.yellow { border-color: var(--el-color-warning); }
      &.red { border-color: var(--el-color-danger); }

      .drScoreValue { font-size: 22px; font-weight: 700; }
      .drScoreLabel { font-size: 12px; color: var(--el-text-color-secondary); }
      &.green .drScoreValue { color: var(--el-color-success); }
      &.yellow .drScoreValue { color: var(--el-color-warning); }
      &.red .drScoreValue { color: var(--el-color-danger); }
    }
  }
}
</style>
