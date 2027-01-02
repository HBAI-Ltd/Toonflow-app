<template>
  <div class="taskCenter">
    <el-badge :value="unfinishedCount" :hidden="unfinishedCount === 0" :type="taskStore.failedCount ? 'danger' : 'primary'">
      <el-button class="taskCenterButton" circle :icon="ListCheck" aria-label="任务中心" title="任务中心" @click="visible = true" />
    </el-badge>
    <el-drawer v-model="visible" title="任务中心" size="min(380px, 100vw)" append-to-body>
      <div class="tcToolbar">
        <span>进行中 {{ taskStore.runningCount }} · 失败 {{ taskStore.failedCount }}</span>
        <el-button size="small" text :disabled="taskStore.finishedCount === 0" title="清除已完成和失败的任务记录，不影响项目文件或上游任务" @click="taskStore.clearFinished()">清除已结束</el-button>
      </div>
      <p class="tcHint">仅保留本次会话的任务记录，刷新后不会恢复；移除记录不会删除项目文件或上游任务。</p>
      <el-empty v-if="!taskStore.tasks.length" description="暂无任务" />
      <div v-else class="tcList">
        <div v-for="task in taskStore.tasks" :key="task.id" class="tcItem" :class="task.status">
          <div class="tcRow">
            <span class="tcTitle">{{ task.title }}</span>
            <el-tag size="small" :type="tagType(task.status)">{{ statusText(task.status) }}</el-tag>
          </div>
          <div class="tcMeta">
            {{ kindText(task.kind) }} · {{ formatTime(task.startedAt) }}
            <template v-if="task.status === 'running'"> · 已用时 {{ elapsedText(task) }}</template>
          </div>
          <div v-if="task.detail" class="tcDetail">{{ task.detail }}</div>
          <div v-if="task.error" class="tcError">{{ task.error }}</div>
          <div class="tcActions">
            <el-button v-if="task.target && taskStore.panelNavigator" size="small" text @click="locateTask(task)">查看</el-button>
            <el-button v-if="task.status !== 'running'" size="small" text @click="taskStore.remove(task.id)">移除</el-button>
          </div>
        </div>
      </div>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { IconListCheck as ListCheck } from "@tabler/icons-vue";
import { usePipelineStore } from "@/stores/pipeline";
import { useTaskCenterStore, type TaskCenterItem, type TaskCenterStatus } from "@/stores/taskCenter";

// ACT: 统一任务中心常驻应用根部。生成类任务通过监听 pipeline 状态自动登记，其他任务由发起方显式登记。

const taskStore = useTaskCenterStore();
const pipeline = usePipelineStore();
const visible = ref(false);
const now = ref(Date.now());
const stepTitles: Record<string, string> = {
  concept: "创意立项",
  script: "剧本大纲",
  storyboard: "分镜脚本",
  art: "美术角色",
  audio: "音频合成",
  packaging: "成片包装",
  distribution: "发行运营",
};

const unfinishedCount = computed(() => taskStore.runningCount + taskStore.failedCount);

const pipelineSignature = computed(() => Object.values(pipeline.steps)
  .map(step => `${step.key}:${step.status}:${step.progressText ?? ""}`)
  .join("|"));

watch(pipelineSignature, () => {
  for (const step of Object.values(pipeline.steps)) {
    const id = `pipeline:${step.key}`;
    const existing = taskStore.tasks.find(item => item.id === id);
    if (step.status === "generating") {
      if (!existing || existing.status !== "running") {
        taskStore.start({ id, kind: "pipeline", title: `生成：${stepTitles[step.key] ?? step.key}`, target: { panel: "pipeline" } });
      } else if (step.progressText) {
        taskStore.update(id, { detail: step.progressText });
      }
      continue;
    }
    if (!existing || existing.status !== "running") continue;
    if (step.status === "done") taskStore.finish(id, "done", { detail: step.progressText });
    else if (step.status === "pendingConfirm") taskStore.finish(id, "done", { detail: "执行完成，待人工确认" });
    else if (step.status === "failed") taskStore.finish(id, "failed", { error: step.error || "执行失败" });
    else if (step.status === "interrupted") taskStore.finish(id, "failed", { error: "生成已中断" });
    else if (step.status === "idle") taskStore.finish(id, "failed", { error: "已取消" });
  }
}, { immediate: true });

let timer: number | undefined;
onMounted(() => {
  timer = window.setInterval(() => { now.value = Date.now(); }, 1000);
});
onBeforeUnmount(() => {
  if (timer !== undefined) window.clearInterval(timer);
});

function statusText(status: TaskCenterStatus) {
  return status === "running" ? "进行中" : status === "failed" ? "失败" : "已完成";
}

function tagType(status: TaskCenterStatus) {
  return status === "running" ? "primary" : status === "failed" ? "danger" : "success";
}

function kindText(kind: TaskCenterItem["kind"]) {
  return kind === "pipeline" ? "生成" : kind === "import" ? "导入" : kind === "agent" ? "对话" : "导出";
}

async function locateTask(task: TaskCenterItem) {
  if (!task.target) return;
  if (await taskStore.navigate(task.target)) visible.value = false;
  else ElMessage.warning("无法定位到任务所在位置，请先打开对应项目后重试");
}

function formatTime(timestamp: number) {
  return new Date(timestamp).toLocaleTimeString();
}

function elapsedText(task: TaskCenterItem) {
  const seconds = Math.max(0, Math.floor(((task.finishedAt ?? now.value) - task.startedAt) / 1000));
  return seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
}
</script>

<style scoped lang="scss">
.taskCenter {
  position: fixed;
  right: calc(16px + var(--agentPanelInset, 0px));
  bottom: 88px;
  z-index: 1000;
  transition: right 160ms ease;

  .taskCenterButton {
    background: var(--el-bg-color-overlay);
    box-shadow: var(--el-box-shadow-light);
  }

  @media (prefers-reduced-motion: reduce) {
    transition: none;
  }
}

.tcToolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.tcHint {
  margin: 0 0 10px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--el-text-color-secondary);
}

.tcList {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.tcItem {
  padding: 10px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;

  &.running { border-color: var(--el-color-primary-light-5); }
  &.failed { border-color: var(--el-color-danger-light-5); }

  .tcRow { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .tcTitle { font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
  .tcMeta { margin-top: 4px; font-size: 12px; color: var(--el-text-color-secondary); }
  .tcDetail { margin-top: 4px; font-size: 12px; color: var(--el-text-color-secondary); overflow-wrap: anywhere; }
  .tcError { margin-top: 4px; font-size: 12px; color: var(--el-color-danger); overflow-wrap: anywhere; }
  .tcActions { margin-top: 6px; display: flex; justify-content: flex-end; gap: 4px; }
}
</style>
