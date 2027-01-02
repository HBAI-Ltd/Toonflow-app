<template>
  <div class="agentPanel">
    <header class="acHeader">
      <div>
        <h2 class="acTitle">Agent 指挥</h2>
        <p class="acSubtitle">7 个预置 Agent 工作流 · 步骤级人工修改与 AI 优化 · 结果归档到 Agent 指挥</p>
      </div>
      <div class="acHeaderTools">
        <el-button size="small" :icon="Refresh" :loading="historyLoading" @click="loadHistory">刷新历史</el-button>
        <el-button v-if="running" size="small" type="danger" @click="stop">停止</el-button>
      </div>
    </header>

    <section class="acSection">
      <div class="acWorkflowRow">
        <label class="acField">
          <span>预置 Agent</span>
          <el-select v-model="selectedKey" size="small" :disabled="running" class="acWorkflowSelect" @change="onWorkflowChange">
            <el-option v-for="item in agentCommandWorkflows" :key="item.key" :label="item.title" :value="item.key" />
          </el-select>
        </label>
        <el-button size="small" type="primary" :loading="running" :disabled="running" @click="runAll">执行全部步骤</el-button>
      </div>
      <p v-if="currentWorkflow" class="acWorkflowDesc">{{ currentWorkflow.description }} · 共 {{ currentWorkflow.steps.length }} 步</p>
      <el-alert v-if="saveError" type="warning" :closable="false" showIcon :title="saveError" class="acAlert" />
    </section>

    <section class="acSteps">
      <article v-for="(step, index) in steps" :key="step.id" class="acStepCard" :class="step.status">
        <div class="acStepHead">
          <div class="acStepTitle">
            <span class="acStepIndex">{{ index + 1 }}</span>
            <h3>{{ step.title }}</h3>
          </div>
          <el-tag size="small" :type="statusTagType(step.status)">{{ statusLabel(step.status) }}</el-tag>
        </div>
        <p class="acStepInstruction">{{ step.instruction }}</p>
        <el-input
          v-model="step.output"
          type="textarea"
          :rows="5"
          resize="vertical"
          :placeholder="step.instruction"
          :disabled="running && currentStepIndex === index" />
        <el-alert v-if="step.error" type="error" :closable="false" showIcon :title="step.error" class="acAlert" />
        <div class="acStepActions">
          <el-button size="small" type="primary" :loading="running && currentStepIndex === index" :disabled="running" @click="runStep(index)">执行本步</el-button>
          <el-button size="small" :disabled="running || !step.output.trim()" @click="optimizeStep(index)">AI 优化</el-button>
          <el-button size="small" :disabled="running" @click="redoStep(index)">智能重做</el-button>
        </div>
      </article>
    </section>

    <section class="acSection">
      <h3>执行记录</h3>
      <el-table :data="history" size="small" border emptyText="执行并保存后会出现在这里">
        <el-table-column prop="title" label="工作流" minWidth="180" showOverflowTooltip />
        <el-table-column label="步骤完成" width="100">
          <template #default="{ row }">{{ doneStepCount(row as BusinessRecord) }}/{{ totalStepCount(row as BusinessRecord) }}</template>
        </el-table-column>
        <el-table-column label="时间" width="170">
          <template #default="{ row }">{{ new Date(row.updatedAt).toLocaleString() }}</template>
        </el-table-column>
        <el-table-column label="操作" width="100">
          <template #default="{ row }">
            <el-button size="small" text type="primary" @click="loadRun(row as BusinessRecord)">载入</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconRefresh as Refresh } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { requestAgentText } from "@/lib/agentText";
import { businessModules, addBusinessRecord, readAllBusinessRecords, readBusinessRecords, updateBusinessRecord, type BusinessModuleKey, type BusinessRecord } from "@/lib/businessRecords";
import { statusLabels } from "@/lib/businessStatus";
import { agentCommandWorkflows, buildOptimizePrompt, buildStepPrompt, workflowByKey, type AgentWorkflow } from "./workflows";

type StepStatus = "idle" | "running" | "done" | "error";
interface StepState {
  id: string;
  title: string;
  instruction: string;
  output: string;
  status: StepStatus;
  error: string;
}

const workspace = useWorkspaceStore();
const selectedKey = ref(agentCommandWorkflows[0]?.key ?? "");
const steps = ref<StepState[]>([]);
const running = ref(false);
const currentStepIndex = ref<number | null>(null);
const saveError = ref("");
const recordId = ref("");
const history = ref<BusinessRecord[]>([]);
const historyLoading = ref(false);
let controller: AbortController | undefined;
let stopRequested = false;

const currentWorkflow = computed(() => workflowByKey(selectedKey.value));

function initSteps(workflow: AgentWorkflow | undefined, saved?: StepState[]) {
  steps.value = (workflow?.steps ?? []).map(step => {
    const previous = saved?.find(item => item.id === step.id);
    const output = typeof previous?.output === "string" ? previous.output : "";
    return {
      id: step.id,
      title: step.title,
      instruction: step.instruction,
      output,
      status: output.trim() ? "done" : "idle",
      error: "",
    };
  });
}

function onWorkflowChange() {
  if (running.value) return;
  recordId.value = "";
  saveError.value = "";
  initSteps(currentWorkflow.value);
}

function statusLabel(status: StepStatus) {
  return { idle: "待执行", running: "生成中", done: "已完成", error: "失败" }[status];
}

function statusTagType(status: StepStatus) {
  return status === "done" ? "success" : status === "running" ? "primary" : status === "error" ? "danger" : "info";
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function isAbortError(error: unknown, signal: AbortSignal) {
  return signal.aborted || (error instanceof Error && error.name === "AbortError");
}

async function buildBusinessSnapshot(directory: string) {
  const records = await readAllBusinessRecords(directory);
  const moduleKeys = Object.keys(businessModules) as BusinessModuleKey[];
  const counts = moduleKeys
    .map(key => ({ key, label: businessModules[key], count: records[key]?.length ?? 0 }))
    .filter(item => item.count > 0)
    .sort((a, b) => b.count - a.count);
  const alerts: string[] = [];
  for (const key of moduleKeys) {
    for (const record of records[key] ?? []) {
      if (!["pending", "risk", "high", "blocked"].includes(record.status)) continue;
      alerts.push(`${businessModules[key]}「${record.title}」状态：${statusLabels[record.status] ?? record.status}`);
      if (alerts.length >= 3) break;
    }
    if (alerts.length >= 3) break;
  }
  const keyModules: BusinessModuleKey[] = ["oneClick", "storyboard", "compliance", "release", "biz", "schedule"];
  for (const key of keyModules) {
    if (alerts.length >= 3) break;
    if ((records[key]?.length ?? 0) === 0) alerts.push(`${businessModules[key]}暂无记录`);
  }
  return [
    `业务模块计数：${counts.length ? counts.map(item => `${item.label} ${item.count} 条`).join("；") : "暂无业务记录"}`,
    `红灯预警（最多 3 条）：${alerts.length ? alerts.join("；") : "暂无红灯预警"}`,
  ].join("\n");
}

async function saveRun() {
  const directory = workspace.project?.directory;
  const workflow = currentWorkflow.value;
  if (!directory || !workflow || !steps.value.some(step => step.output.trim())) return;
  const fields = {
    workflowKey: workflow.key,
    workflowTitle: workflow.title,
    steps: steps.value.map(step => ({ id: step.id, title: step.title, output: step.output, status: step.status })),
  };
  try {
    if (recordId.value) {
      await updateBusinessRecord(directory, "agentCommand", recordId.value, { fields, status: "done" });
    } else {
      const record = await addBusinessRecord(directory, "agentCommand", {
        title: `${workflow.title} · ${new Date().toLocaleDateString()}`,
        status: "done",
        fields,
      });
      if (workspace.project?.directory === directory) recordId.value = record.id;
    }
    if (workspace.project?.directory !== directory) return;
    saveError.value = "";
    await loadHistory();
  } catch (error) {
    saveError.value = `结果保存失败：${errorText(error)}`;
  }
}

async function executeStep(index: number) {
  const workflow = currentWorkflow.value;
  const step = steps.value[index];
  const directory = workspace.project?.directory;
  if (!workflow || !step) return;
  if (!directory) throw new Error("请先选择工作目录");
  currentStepIndex.value = index;
  controller = new AbortController();
  const signal = controller.signal;
  step.status = "running";
  step.error = "";
  step.output = "";
  try {
    const snapshot = workflow.key === "businessAdvisor" ? await buildBusinessSnapshot(directory) : "";
    if (signal.aborted) throw new DOMException("已停止生成", "AbortError");
    const previous = steps.value
      .slice(0, index)
      .map((item, i) => `步骤 ${i + 1}「${item.title}」：\n${item.output.trim() || "（未执行）"}`)
      .join("\n\n");
    const prompt = buildStepPrompt(workflow, index, previous, snapshot);
    const full = await requestAgentText(prompt, { signal, onDelta: delta => { step.output += delta; } });
    step.output = full;
    step.status = "done";
    await saveRun();
  } catch (error) {
    if (isAbortError(error, signal)) {
      step.status = step.output.trim() ? "done" : "idle";
    } else {
      step.status = "error";
      step.error = errorText(error);
      ElMessage.error(`步骤执行失败：${step.error}`);
    }
  } finally {
    controller = undefined;
    currentStepIndex.value = null;
  }
}

async function runStep(index: number) {
  if (running.value) return;
  running.value = true;
  stopRequested = false;
  try {
    await executeStep(index);
  } catch (error) {
    ElMessage.error(errorText(error));
  } finally {
    running.value = false;
    currentStepIndex.value = null;
    controller = undefined;
  }
}

async function runAll() {
  if (running.value) return;
  running.value = true;
  stopRequested = false;
  try {
    for (let index = 0; index < steps.value.length; index += 1) {
      const step = steps.value[index];
      if (!step) continue;
      if (step.output.trim() && step.status === "done") continue;
      await executeStep(index);
      if (stopRequested || step.status === "error") break;
    }
  } catch (error) {
    ElMessage.error(errorText(error));
  } finally {
    running.value = false;
    currentStepIndex.value = null;
    controller = undefined;
  }
}

async function optimizeStep(index: number) {
  if (running.value) return;
  const workflow = currentWorkflow.value;
  const step = steps.value[index];
  if (!workflow || !step) return;
  if (!step.output.trim()) { ElMessage.warning("请先执行或填写当前步骤内容"); return; }
  const previous = step.output;
  running.value = true;
  stopRequested = false;
  currentStepIndex.value = index;
  controller = new AbortController();
  const signal = controller.signal;
  step.status = "running";
  step.error = "";
  step.output = "";
  try {
    const prompt = buildOptimizePrompt(workflow, step.title, previous);
    const full = await requestAgentText(prompt, { signal, onDelta: delta => { step.output += delta; } });
    step.output = full;
    step.status = "done";
    await saveRun();
  } catch (error) {
    step.output = previous;
    step.status = "done";
    if (!isAbortError(error, signal)) {
      step.error = `AI 优化失败：${errorText(error)}`;
      ElMessage.error(step.error);
    }
  } finally {
    running.value = false;
    currentStepIndex.value = null;
    controller = undefined;
  }
}

async function redoStep(index: number) {
  if (running.value) return;
  const step = steps.value[index];
  if (!step) return;
  step.output = "";
  step.error = "";
  step.status = "idle";
  await runStep(index);
}

function stop() {
  stopRequested = true;
  controller?.abort();
  ElMessage.info("已停止生成");
}

async function loadHistory() {
  const directory = workspace.project?.directory;
  if (!directory) { history.value = []; return; }
  historyLoading.value = true;
  try {
    const records = await readBusinessRecords(directory, "agentCommand");
    if (workspace.project?.directory !== directory) return;
    history.value = records.slice(-20).reverse();
  } catch (error) {
    ElMessage.error(`历史记录加载失败：${errorText(error)}`);
  } finally {
    historyLoading.value = false;
  }
}

function savedStepsOf(record: BusinessRecord): StepState[] {
  const list = record.fields.steps;
  if (!Array.isArray(list)) return [];
  return list
    .filter((item): item is Record<string, unknown> => !!item && typeof item === "object")
    .map(item => ({
      id: String(item.id ?? ""),
      title: String(item.title ?? ""),
      instruction: "",
      output: String(item.output ?? ""),
      status: "done",
      error: "",
    }));
}

function doneStepCount(record: BusinessRecord) {
  return savedStepsOf(record).filter(step => step.output.trim()).length;
}

function totalStepCount(record: BusinessRecord) {
  return savedStepsOf(record).length;
}

function loadRun(record: BusinessRecord) {
  const key = String(record.fields.workflowKey ?? "");
  const workflow = workflowByKey(key);
  if (!workflow) { ElMessage.warning("该记录对应的 Agent 工作流不存在"); return; }
  selectedKey.value = workflow.key;
  recordId.value = record.id;
  saveError.value = "";
  initSteps(workflow, savedStepsOf(record));
  ElMessage.success(`已载入：${workflow.title}`);
}

onMounted(() => {
  initSteps(currentWorkflow.value);
  void loadHistory();
});

onBeforeUnmount(() => { controller?.abort(); });
</script>

<style scoped lang="scss">
.agentPanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;

  .acHeader {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;

    .acTitle { margin: 0; font-size: 18px; font-weight: 600; }
    .acSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
    .acHeaderTools { display: flex; align-items: center; gap: 8px; }
  }

  .acSection {
    border: 1px solid var(--el-border-color-light);
    border-radius: 10px;
    padding: 12px;

    h3 { margin: 0 0 10px; font-size: 14px; }

    .acWorkflowRow {
      display: flex;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;

      .acField {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        font-size: 13px;

        .acWorkflowSelect { width: 220px; }
      }
    }

    .acWorkflowDesc { margin: 8px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
  }

  .acAlert { margin-top: 8px; }

  .acSteps {
    display: flex;
    flex-direction: column;
    gap: 10px;

    .acStepCard {
      border: 1px solid var(--el-border-color-light);
      border-radius: 10px;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;

      &.running { border-color: var(--el-color-primary); }
      &.error { border-color: var(--el-color-danger); }

      .acStepHead {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;

        .acStepTitle {
          display: flex;
          align-items: center;
          gap: 8px;

          .acStepIndex {
            width: 22px;
            height: 22px;
            border-radius: 50%;
            background: var(--el-fill-color-light);
            display: inline-flex;
            align-items: center;
            justify-content: center;
            font-size: 12px;
            color: var(--el-text-color-secondary);
          }

          h3 { margin: 0; font-size: 14px; }
        }
      }

      .acStepInstruction { margin: 0; font-size: 12px; color: var(--el-text-color-secondary); }
      .acStepActions { display: flex; gap: 8px; flex-wrap: wrap; }
    }
  }
}
</style>
