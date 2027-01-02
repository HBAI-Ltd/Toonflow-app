<template>
  <div class="agentConversation">
    <div v-if="currentIntent" class="intentBar" role="status">
      <span>{{ translate("意图") }}：{{ intentCategoryLabel(currentIntent.category) }}（{{ Math.round(currentIntent.confidence * 100) }}%）</span>
      <span>{{ intentSuggestionText(currentIntent) }}</span>
      <span v-if="currentIntent.clarify" class="intentClarify">{{ currentIntent.clarify.question }}</span>
    </div>
    <messageList
      :messages="messages"
      :directory="directory"
      :active="active"
      :disabled="disabled"
      :locked="locked"
      :busy="busy"
      :remoteRunning="remoteRunning"
      :compacting="compacting"
      :editingId="editingId"
      :deletingId="deletingId"
      :branchingId="branchingId"
      :voiceActive="voiceActive"
      @fillPrompt="input?.fillPrompt($event)"
      @copy="copyMessage"
      @edit="input?.editMessage($event)"
      @branch="!locked && !remoteRunning && emit('branch', $event)"
      @delete="deleteMessage"
      @resend="resendMessage"
      @cancelEdit="input?.cancelEdit()" />
    <section v-if="rechargeNeeded && openRecharge" class="rechargePrompt" role="alert">
      <span>余额不足。充值后返回项目，再点击重新生成。</span>
      <el-button size="small" type="primary" @click="openRecharge()">去充值</el-button>
    </section>
    <section v-if="completedDelivery" class="deliveryActions" aria-label="本轮项目产物">
      <span class="deliveryStatus"><icon-circle-check :size="16" aria-hidden="true" />本轮产物已就绪</span>
      <div class="deliveryButtons">
        <el-button v-if="completedDelivery.canvas" size="small" :disabled="exporting" @click="viewDelivery('canvas')"><icon-vector :size="15" aria-hidden="true" />查看画布</el-button>
        <el-button v-if="completedDelivery.files" size="small" :disabled="exporting" @click="viewDelivery('document')"><icon-folder :size="15" aria-hidden="true" />查看文件</el-button>
        <el-button size="small" type="primary" :loading="exporting" :disabled="exporting" @click="exportDelivery">
          <icon-file-zip v-if="!exporting" :size="15" aria-hidden="true" />
          {{ exporting && exportPercent > 0 ? translate("导出中 {0}%", { 0: exportPercent }) : translate("导出 ZIP") }}
        </el-button>
        <el-button v-if="exporting" size="small" @click="cancelExport">{{ translate("取消") }}</el-button>
      </div>
    </section>
    <div v-if="compacting" class="compactionStatus" role="status">
      <el-icon class="is-loading" aria-hidden="true"><icon-loader-2 :size="14" /></el-icon>
      <span>正在压缩上下文…</span>
    </div>
    <section v-if="queuedMessages.length" class="messageQueue" aria-label="排队消息">
      <div v-for="message in queuedMessages" :key="message.id" class="queueMessage">
        <icon-list-details class="queueIcon" :size="14" aria-hidden="true" />
        <p class="queueContent" :title="message.content">{{ message.content }}</p>
        <div class="queueActions">
          <el-button class="queueSteer" text size="small" :disabled="queueLocked" :loading="queueAction?.id === message.id && queueAction.type === 'steer'" title="发送引导，按这条消息继续当前任务，已完成的操作不会撤销" @click="updateQueuedMessage(message, 'steer')">
            <icon-corner-down-right v-if="!(queueAction?.id === message.id && queueAction.type === 'steer')" :size="14" aria-hidden="true" />
            <span>引导</span>
          </el-button>
          <el-button class="queueIconButton" text circle :disabled="queueLocked" :loading="queueAction?.id === message.id && queueAction.type === 'delete'" aria-label="删除排队消息" title="删除" @click="updateQueuedMessage(message, 'delete')"><icon-trash v-if="!(queueAction?.id === message.id && queueAction.type === 'delete')" :size="14" /></el-button>
          <el-button class="queueIconButton" text circle :disabled="queueLocked" :loading="queueAction?.id === message.id && queueAction.type === 'edit'" aria-label="编辑排队消息" title="编辑，暂时移出队列" @click="updateQueuedMessage(message, 'edit')"><icon-pencil v-if="!(queueAction?.id === message.id && queueAction.type === 'edit')" :size="14" /></el-button>
        </div>
      </div>
    </section>
    <messageInput
      ref="input"
      v-model:selectedModel="selectedModel"
      v-model:reasoningEffort="reasoningEffort"
      v-model:editingId="editingId"
      v-model:voiceActive="voiceActive"
      v-model:restoringAttachment="restoringAttachment"
      :active="active"
      :disabled="disabled || compacting || (busy && (!sessionFile || !remoteRunning))"
      :busy="busy"
      :submitting="submitting"
      :remoteRunning="remoteRunning"
      :stopping="stopping || projectStops > 0"
      :deletingId="deletingId"
      :directory="directory"
      :contextUsage="contextUsage"
      :stats="stats"
      :contextWindow="contextWindow"
      @submit="submitMessage"
      @stop="stopMessage" />
  </div>
</template>

<script setup lang="ts">
import { locale, translate } from "@toonflow/i18n/vue";
import { computed, inject, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import axios from "axios";
import { IconCircleCheck, IconCornerDownRight, IconFileZip, IconFolder, IconListDetails, IconLoader2, IconPencil, IconTrash, IconVector } from "@tabler/icons-vue";
import { ElMessage } from "element-plus";
import { getReadableFileExtension, getReadableFileMimeType } from "@toonflow/server/documentFormats";
import { findNodeModel, getNodeModelKey, useNodeModelSelection } from "@toonflow/nodes-scaffold/nodeAi";
import useWorkspaceFiles, { saveProjectZip } from "@/lib/workspaceFiles";
import { onAgentStopped, stopAgent } from "@/lib/agentControl";
import { writeClipboardText } from "@/lib/clipboard";
import { showNotification } from "@/lib/notification";
import anonymousData from "@/lib/anonymousData";
import { autoModelSelectionAvailable, ensureModelChoices, modelChoices, refreshModelChoices, rememberLastTextModel, textModelCatalog } from "@/stores/settings";
import { resolveTextModelState, textModelErrorCodes, textModelErrorMessage } from "@/lib/textModelSelection";
import { useWorkspaceStore, type PendingAgentModel } from "@/stores/workspace";
import { useTaskCenterStore } from "@/stores/taskCenter";
import type { AgentAttachment, AgentConversation, AgentMessage } from "./types";
import type { AgentEvent, AgentQueue, AgentQueuedMessage } from "@toonflow/server/agent/types";
import { createConversationStream, createReplyStream, describeAgentError, formatAgentError, isBalanceAgentMessage, readAgentEvents } from "./replyStream";
import { mentionPlainText } from "./mentionText";
import type { CanvasContext } from "@toonflow/tool-canvas/runtime";
import messageList from "./conversation/messageList.vue";
import messageInput from "./conversation/messageInput.vue";

const props = defineProps<{ active: boolean; initialSession: AgentConversation | null; initialModel?: string; sessionFile?: string; disabled: boolean; branchingId?: string }>();
const emit = defineEmits<{ session: [file: string]; sent: [prompt: string]; event: [event: AgentEvent]; branch: [message: AgentMessage] }>();
const workspaceStore = useWorkspaceStore();
const taskCenter = useTaskCenterStore();
const directory = workspaceStore.project?.directory;
const createCanvasContext = inject<(() => CanvasContext | undefined) | undefined>("canvas", undefined);
const switchWorkspacePanel = inject<(((panel: "canvas" | "document") => Promise<boolean>) | undefined)>("switchWorkspacePanel", undefined);
const activeWorkspacePanel = inject<{ value: string } | undefined>("activeWorkspacePanel", undefined);
const flushWorkspaceSave = inject<((() => Promise<void>) | undefined)>("flushWorkspaceSave", undefined);
const openRecharge = inject<(() => void) | undefined>("openRecharge", undefined);
const currentIntent = ref<{
  category: string;
  confidence: number;
  suggestedActions?: { label: string }[];
  clarify?: { question: string };
} | null>(null);
const messages = ref<AgentMessage[]>((props.initialSession?.messages ?? []).map(message => ({ ...message })));
const stream = createConversationStream(messages);
const remoteRunning = ref(props.initialSession?.running ?? false);
const stats = ref(props.initialSession?.stats);
const contextUsage = ref(props.initialSession?.contextUsage);
const busy = ref(false);
const submitting = ref(false);
const queue = ref<AgentQueue>(props.initialSession?.queue ?? { runId: "", revision: 0, steering: [], followUp: [] });
const queueAction = ref<{ id: string; type: "steer" | "delete" | "edit" }>();
const queuedMessages = computed(() => queue.value.followUp);
const stopping = ref(false);
const projectStops = ref(0);
const compacting = ref(false);
const deletingId = ref<string>();
const restoringAttachment = ref(false);
const input = ref<InstanceType<typeof messageInput>>();
const voiceActive = ref(false);
const locked = computed(() => props.disabled || busy.value || submitting.value || stopping.value || projectStops.value > 0 || deletingId.value !== undefined || restoringAttachment.value || voiceActive.value);
const editingId = ref<string>();
const queueLocked = computed(() => !props.active || props.disabled || submitting.value || stopping.value || projectStops.value > 0
  || compacting.value || deletingId.value !== undefined || restoringAttachment.value || voiceActive.value || editingId.value !== undefined);
let controller: AbortController | undefined;
let queueController: AbortController | undefined;
let currentTaskId: string | undefined;
let lastTaskId: string | undefined;
let stopRequestFailed = false;
let runId = props.initialSession?.runId;
// 新一轮结束后仍保留标识，避免旧 HTTP 流重新取得回复归并权。
let lastSessionRunId = runId;
const pendingRunIds = new Set<string>();
let connected = false;
let receivingForwardedStream = false;
const storedModel = props.initialSession?.providerId && props.initialSession.modelId
  ? JSON.stringify([props.initialSession.providerId, props.initialSession.modelId]) : "";
const inheritedMissing = !storedModel && !!props.initialModel && modelChoices.value.length > 0 && !findNodeModel(modelChoices.value, props.initialModel);
const selectedModel = ref(inheritedMissing ? "" : storedModel || props.initialModel || "");
const reasoningEffort = ref(props.initialSession?.thinkingLevel ?? "");
let lastUsedModel = storedModel;
onMounted(() => {
  if (inheritedMissing) ElMessage.warning(textModelErrorMessage(textModelErrorCodes.inheritedMissing));
});

function markModelUsed(model: { providerId: string; modelId: string; routeId?: string }) {
  lastUsedModel = getNodeModelKey(model);
  rememberLastTextModel(lastUsedModel);
}
const selectedModelChoice = useNodeModelSelection(modelChoices, selectedModel);
const contextWindow = computed(() => contextUsage.value?.contextWindow ?? selectedModelChoice.value?.contextWindow ?? 262144);
const exporting = ref(false);
const exportPercent = ref(0);
const rechargeNeeded = ref(false);
let exportLifetime = new AbortController();
const canvasArtifactTools = new Set(["addCanvas", "renameCanvas", "addNode", "deleteNodes", "moveNodes", "renameNodes", "connectNodes", "deleteEdges", "arrangeCanvas", "nodeTools"]);
const fileArtifactTools = new Set(["write", "edit", "downloadImage", "generateImage", "generateVideo", "generateAudio", "ffmpeg", "editDocument"]);
const completedDelivery = computed(() => {
  if (!directory || workspaceStore.project?.directory !== directory || busy.value || remoteRunning.value || stopping.value || projectStops.value || compacting.value) return;
  const lastUserIndex = messages.value.findLastIndex(message => message.role === "user");
  if (lastUserIndex < 0) return;
  const turn = messages.value.slice(lastUserIndex);
  if (turn.some(message => message.streaming || message.error)) return;
  const tools = turn.flatMap(message => message.parts?.flatMap(part => part.type === "tool" ? [part.tool] : []) ?? []);
  if (tools.some(tool => tool.status !== "success" || tool.question)) return;
  let canvas = false;
  let files = false;
  for (const tool of tools) {
    canvas ||= canvasArtifactTools.has(tool.name);
    files ||= fileArtifactTools.has(tool.name) || (tool.name === "assetOperator" && tool.args?.action === "import");
  }
  return canvas || files ? { canvas, files } : undefined;
});
watch(completedDelivery, delivery => { if (delivery) anonymousData.firstArtifact(); });

async function viewDelivery(panel: "canvas" | "document") {
  if (exporting.value || workspaceStore.project?.directory !== directory) return;
  await switchWorkspacePanel?.(panel);
}

async function exportDelivery() {
  if (exporting.value || !completedDelivery.value || !directory || workspaceStore.project?.directory !== directory) return;
  const project = workspaceStore.project;
  exporting.value = true;
  exportPercent.value = 0;
  exportLifetime = new AbortController();
  try {
    await flushWorkspaceSave?.();
    if (exportLifetime.signal.aborted || workspaceStore.project?.directory !== directory) return;
    await saveProjectZip(project, exportLifetime.signal, (loaded, total) => {
      exportPercent.value = total > 0 ? Math.min(99, Math.round(loaded / total * 100)) : 0;
    });
  } catch (error) {
    if (exportLifetime.signal.aborted) return;
    let message = error instanceof Error ? error.message : translate("导出项目失败，请重试");
    if (axios.isAxiosError(error)) {
      const data = error.response?.data instanceof Blob
        ? await error.response.data.text().then(JSON.parse).catch(() => null) : error.response?.data;
      if (typeof data?.message === "string") message = data.message;
    }
    ElMessage.error(message);
  } finally {
    exporting.value = false;
    exportPercent.value = 0;
  }
}

function cancelExport() {
  exportLifetime.abort();
  ElMessage.info(translate("已取消导出，未产生半成品"));
}

function showSteeringMessage(message: AgentQueuedMessage) {
  if (messages.value.some(item => item.role === "user" && (item.queueId === message.id || item.id === message.id))) return;
  const user = messages.value.findLast(item => item.role === "user");
  messages.value.push({
    id: message.id, queueId: message.id, role: "user", content: message.content,
    delivery: { mode: "steer", taskMessageId: user?.delivery?.taskMessageId ?? user?.entryId ?? user?.id ?? message.id },
  });
}

for (const message of queue.value.steering) showSteeringMessage(message);

function applyQueue(next: AgentQueue) {
  if (!runId || next.runId !== runId || (next.runId === queue.value.runId && next.revision <= queue.value.revision)) return;
  queue.value = { runId: next.runId, revision: next.revision, steering: next.steering, followUp: next.followUp };
  for (const message of next.steering) showSteeringMessage(message);
}

function clearQueue() {
  queue.value = { ...queue.value, steering: [], followUp: [] };
}

function intentCategoryLabel(category: string) {
  const labels: Record<string, string> = {
    create: "创建", generate: "生成", edit: "编辑", export: "导出",
    publish: "发布", ops: "运营", feedback: "反馈", query: "查询", unknown: "未识别",
  };
  return labels[category] ?? category;
}

function intentSuggestionText(intent: { suggestedActions?: { label: string }[] }) {
  const actions = intent.suggestedActions ?? [];
  return actions.length ? `${translate("建议")}：${actions.map(item => item.label).join("、")}` : "";
}

function applyEvent(event: AgentEvent) {
  switch (event.type) {
    case "subAgent":
    case "subAgentEvent": emit("event", event); break;
    case "report":
      if (event.parentFile !== props.sessionFile) { emit("event", event); break; }
      if (!messages.value.some(message => message.id === event.id)) messages.value.push({
        id: event.id, role: "assistant", content: event.content,
        parts: [{ id: event.id, type: "text", content: event.content }], report: { file: event.file, name: event.name },
      });
      break;
    case "agentMessage":
      if (event.toFile !== props.sessionFile) { emit("event", event); break; }
      if (!messages.value.some(message => message.id === event.id)) messages.value.push({
        id: event.id, role: "assistant", content: event.content,
        parts: [{ id: event.id, type: "text", content: event.content }],
        agentMessage: { fromFile: event.fromFile, fromName: event.fromName, toFile: event.toFile, toName: event.toName, startsTurn: event.startsTurn },
      });
      if (event.startsTurn) stream.receive(event);
      break;
    case "compaction": compacting.value = event.active; break;
    case "queue": applyQueue(event); break;
    case "session":
      if (runId !== event.runId) {
        stream.finish();
        for (const message of messages.value) {
          if (message.role === "assistant" && message.streaming) createReplyStream(message).finish();
        }
        compacting.value = false;
        clearQueue();
      }
      runId = event.runId;
      lastSessionRunId = event.runId;
      emit("session", event.file);
      break;
    case "stats": stats.value = event.stats; contextUsage.value = event.contextUsage; break;
    case "intent": currentIntent.value = event.intent; break;
    default: stream.receive(event);
  }
}

function receiveEvent(event: AgentEvent) {
  if (event.type === "error") rechargeNeeded.value = isBalanceAgentMessage(event.message);
  if (event.type === "done" || event.type === "error") {
    receivingForwardedStream = false;
    remoteRunning.value = false;
    runId = undefined;
    compacting.value = false;
    clearQueue();
  } else if (["session", "userMessage", "text", "thinking", "tool", "queue", "compaction", "stats"].includes(event.type)) {
    receivingForwardedStream = true;
    if (["session", "userMessage", "text", "thinking", "tool"].includes(event.type)) remoteRunning.value = true;
  }
  applyEvent(event);
  if (event.type === "done" || event.type === "error") {
    // 历史快照尚未接入实时归并器时，也要结束其中保留的生成状态。
    for (const message of messages.value) {
      if (message.role === "assistant" && message.streaming) createReplyStream(message).finish();
    }
  }
}

defineExpose({ receiveEvent, beginProjectStop, getRunId: () => runId, getSelectedModel: () => selectedModel.value, getLastUsedModel: () => lastUsedModel });

function submitMessage(mode?: "steer" | "followUp") {
  if (busy.value || remoteRunning.value) return sendQueuedMessage(mode ?? "followUp");
  return sendMessage(editingId.value ? messages.value.find(item => item.id === editingId.value) : undefined);
}

// 停止或失败后，直接按最后一条用户消息重新生成，不需要重新输入。
function resendMessage(message: AgentMessage) {
  if (locked.value) return;
  return sendMessage(message);
}

async function sendQueuedMessage(streamingBehavior: "steer" | "followUp") {
  const instance = input.value;
  const draft = instance?.getDraft();
  const prompt = draft?.prompt.trim();
  const modelState = resolveTextModelState({ models: modelChoices.value, selection: selectedModel.value, reasoningEffort: reasoningEffort.value, autoAvailable: autoModelSelectionAvailable.value, manual: false });
  const expectedRunId = runId;
  const sessionFile = props.sessionFile;
  if (!props.active || props.disabled || submitting.value || stopping.value || projectStops.value > 0 || compacting.value
    || deletingId.value || restoringAttachment.value || voiceActive.value || editingId.value || !instance || !draft || !prompt) return;
  if (draft.attachments.length || draft.mentionedIds.length) return ElMessage.warning("生成中的排队和引导仅支持文字，附件和提及请在本轮结束后发送");
  if (!directory || !sessionFile || !expectedRunId) return ElMessage.warning("对话正在准备，请稍后发送");
  if (!modelState.choice) {
    if (textModelCatalog.value.status === "failed" || textModelCatalog.value.status === "timeout") {
      void refreshModelChoices(true).catch(() => {});
      return ElMessage.warning(textModelErrorMessage(textModelErrorCodes.directoryFailed));
    }
    return ElMessage.warning(textModelErrorMessage(modelState.error ?? textModelErrorCodes.autoUnavailable));
  }
  const requestController = new AbortController();
  const requestRunId = crypto.randomUUID();
  queueController = requestController;
  submitting.value = true;
  pendingRunIds.add(requestRunId);
  let accepted = false;
  try {
    if (textModelCatalog.value.status !== "failed" && textModelCatalog.value.status !== "timeout") {
      await refreshModelChoices(true, requestController.signal);
    }
    const currentState = resolveTextModelState({ models: modelChoices.value, selection: selectedModel.value, reasoningEffort: reasoningEffort.value, autoAvailable: autoModelSelectionAvailable.value, manual: false });
    const currentModel = currentState.choice;
    if (!currentModel) throw new Error(textModelErrorMessage(currentState.error ?? textModelErrorCodes.autoUnavailable));
    const response = await fetch("/api/agent", {
      method: "POST",
      headers: { "Accept-Language": locale.value, "Content-Type": "application/json", "x-toonflow-workspace": "1" },
      body: JSON.stringify({ prompt, directory, sessionFile, runId: requestRunId, expectedRunId,
        context: activeWorkspacePanel?.value ? { panel: activeWorkspacePanel.value } : undefined,
        providerId: currentModel.providerId, modelId: currentModel.modelId, thinkingLevel: currentState.reasoningLevel, streamingBehavior }),
      signal: requestController.signal,
    });
    // 队列快照由原回复流发送；这个短请求只确认接收，不能结束或覆盖正在生成的回复。
    for await (const event of readAgentEvents(response, requestController.signal)) {
      if (event.type !== "accepted" || event.runId !== expectedRunId) continue;
      accepted = true;
      markModelUsed(currentModel);
      if (event.message?.mode === "steer") showSteeringMessage(event.message);
      const currentDraft = instance.getDraft();
      if (input.value === instance && currentDraft.prompt === draft.prompt && !currentDraft.attachments.length && !currentDraft.mentionedIds.length) {
        await instance.clearDraft();
      }
    }
    if (!accepted) throw new Error("服务端未确认接收，请重试");
  } catch (error) {
    if (!accepted && !requestController.signal.aborted) {
      const feedback = describeAgentError(error);
      if (feedback.kind === "balance") rechargeNeeded.value = true;
      let message = formatAgentError(feedback);
      let refreshed = false;
      if ((error as { terminal?: boolean })?.terminal && !controller && !busy.value && runId === expectedRunId) {
        try {
          const { data } = await axios.get<{ code: number; data: AgentConversation; message?: string }>("/api/agent/get", {
            params: { directory, sessionFile }, headers: { "x-toonflow-workspace": "1" }, signal: requestController.signal, timeout: 10000,
          });
          if (data.code !== 200) throw new Error(data.message || "读取对话失败");
          const session = data.data;
          if (!requestController.signal.aborted && !controller && !busy.value && runId === expectedRunId && props.sessionFile === sessionFile
            && input.value === instance && (!session.running || session.runId !== expectedRunId)) {
            stream.finish();
            messages.value = session.messages.map(message => ({ ...message }));
            stats.value = session.stats;
            contextUsage.value = session.contextUsage;
            remoteRunning.value = session.running ?? false;
            runId = session.runId;
            receivingForwardedStream = false;
            compacting.value = false;
            queue.value = session.queue ?? { runId: session.runId ?? "", revision: 0, steering: [], followUp: [] };
            for (const message of queue.value.steering) showSteeringMessage(message);
            message = "会话状态已更新，草稿已保留，请重新发送";
            refreshed = true;
          }
        } catch {
          message += "；读取最新会话状态失败，请重新打开对话";
        }
      }
      if (!requestController.signal.aborted) {
        if (refreshed) ElMessage.warning(message);
        else ElMessage.error(message);
      }
    }
  } finally {
    pendingRunIds.delete(requestRunId);
    queueController = undefined;
    submitting.value = false;
  }
}

async function copyMessage(content: string) {
  try {
    await writeClipboardText(content);
    ElMessage.success("已复制");
  } catch {
    ElMessage.error("复制失败，请重试");
  }
}

async function updateQueuedMessage(message: AgentQueuedMessage, action: "steer" | "delete" | "edit") {
  const instance = input.value;
  const draft = instance?.getDraft();
  const queueRunId = queue.value.runId;
  if (queueLocked.value || !instance || !draft || !directory || !props.sessionFile || !queueRunId || queueRunId !== runId) return;
  if (action === "edit" && (draft.prompt.trim() || draft.attachments.length || draft.mentionedIds.length)) {
    return ElMessage.warning("请先发送或清空输入框，再编辑排队消息");
  }
  submitting.value = true;
  queueAction.value = { id: message.id, type: action };
  try {
    // 队列操作不随停止生成中断，避免服务端已完成操作却丢失确认结果。
    const { data } = await axios<{ code: number; message?: string; data: {
      message?: AgentQueuedMessage; queue: AgentQueue;
    } }>({
      url: action === "steer" ? "/api/agent/queue/steer" : "/api/agent/queue",
      method: action === "steer" ? "POST" : "DELETE",
      data: { directory, sessionFile: props.sessionFile, runId: queueRunId, messageId: message.id },
      headers: { "x-toonflow-workspace": "1" },
      timeout: 10000,
    });
    if (data.code !== 200) throw new Error(data.message || "操作排队消息失败");
    applyQueue(data.data.queue);
    if (action === "steer") showSteeringMessage(data.data.message ?? message);
    if (action === "edit") await instance.fillQueuedMessage(data.data.message?.content ?? message.content);
  } catch (error) {
    if (axios.isAxiosError(error) && !error.response) {
      if (action === "edit") {
        await instance.fillQueuedMessage(message.content);
        ElMessage.warning("取回结果未确认，文字已保留到输入框；原消息可能仍会执行，请核对对话后再发送");
      } else ElMessage.warning("操作结果未确认，请核对队列状态后重试");
    } else {
      const detail = axios.isAxiosError<{ message?: string }>(error) ? error.response?.data?.message : undefined;
      ElMessage.error(detail || (error instanceof Error ? error.message : "操作排队消息失败"));
    }
  } finally {
    queueAction.value = undefined;
    submitting.value = false;
  }
}

async function deleteMessage(item: AgentMessage) {
  if (locked.value || remoteRunning.value || item.streaming || item.report || item.agentMessage) return;
  deletingId.value = item.id;
  try {
    if (item.entryId || item.replyTo) {
      if (!directory || !props.sessionFile) throw new Error("请重新打开对话后再删除");
      const { data } = await axios.delete<{ code: number; data: AgentConversation; message?: string }>("/api/agent/message", {
        data: {
          directory, sessionFile: props.sessionFile,
          ...(item.replyTo ? { replyTo: item.replyTo } : { entryIds: [item.entryId!] }),
        },
        headers: { "x-toonflow-workspace": "1" },
      });
      if (data.code !== 200) throw new Error(data.message || "删除消息失败");
      stats.value = data.data.stats;
      contextUsage.value = data.data.contextUsage;
    }
    messages.value = messages.value.filter(message => message.id !== item.id &&
      !(item.replyTo && message.role === "assistant" && !message.report && !message.agentMessage && message.replyTo === item.replyTo));
  } catch (error) {
    const message = axios.isAxiosError<{ message?: string }>(error) ? error.response?.data?.message : undefined;
    ElMessage.error(message || (error instanceof Error ? error.message : "删除消息失败"));
  } finally {
    deletingId.value = undefined;
  }
}

function abortRequest() {
  if (controller) remoteRunning.value = true;
  controller?.abort();
  queueController?.abort();
}

function beginProjectStop() {
  const runIds = [...pendingRunIds, ...(runId ? [runId] : [])];
  const wasRunning = !!controller || remoteRunning.value;
  projectStops.value++;
  abortRequest();
  let finished = false;
  return {
    runIds,
    finish(success: boolean) {
      if (finished) return;
      finished = true;
      if (success) {
        for (const id of runIds) pendingRunIds.delete(id);
        // 项目停止已断开转发来源；本地主流仍由自己的 finally 收尾。
        if (!controller) receiveEvent({ type: "done" });
      }
      else if (wasRunning) remoteRunning.value = true;
      projectStops.value--;
    },
  };
}

async function stopMessage() {
  if (!directory || stopping.value || projectStops.value > 0 || (!controller && !remoteRunning.value)) return;
  const runIds = [...pendingRunIds, ...(runId ? [runId] : [])];
  const taskId = currentTaskId ?? lastTaskId;
  const previousRunId = runId;
  const previousPendingRunIds = [...pendingRunIds];
  stopRequestFailed = false;
  stopping.value = true;
  queueController?.abort();
  // 已建立的流继续接收子任务结束事件；准备阶段先取消，避免停止后才发出请求。
  if (!connected) abortRequest();
  try {
    await stopAgent(directory, runIds);
    for (const id of runIds) pendingRunIds.delete(id);
    if (taskId) taskCenter.finish(taskId, "failed", { error: translate("已停止生成") });
    // 停止确认可能先于原流的最终文本和队列落盘事件，不能提前拆掉归并器。
    if ((!runId || runIds.includes(runId)) && !controller && !receivingForwardedStream) receiveEvent({ type: "done" });
  } catch (error) {
    // ACT: 停止请求失败时上游可能仍在运行，恢复可重试停止的运行态，不能把本地中止当作已停止。
    const stopUncertain = translate("停止请求未确认，生成可能仍在后台继续；请重试停止或稍后核对会话状态");
    stopRequestFailed = true;
    if (runIds.length) {
      remoteRunning.value = true;
      if (previousRunId) runId = previousRunId;
      for (const id of previousPendingRunIds) pendingRunIds.add(id);
    }
    for (const message of messages.value) {
      if (message.role === "assistant" && message.error === translate("已停止生成")) message.error = stopUncertain;
    }
    if (taskId) taskCenter.finish(taskId, "failed", { error: stopUncertain });
    const reason = describeAgentError(error);
    const cause = /[\u4e00-\u9fa5]/.test(reason.message) ? reason.message : translate("停止生成失败，请重试");
    ElMessage.error(`${cause}。${stopUncertain}`);
  } finally {
    stopping.value = false;
  }
}

async function uploadAttachments(attachments: AgentAttachment[], directory: string, signal: AbortSignal) {
  if (!attachments.some(item => item.file)) return;
  const files = useWorkspaceFiles(directory);
  for (const path of ["assets", "assets/chat"]) {
    await files.mkdir(path).catch(error => {
      if (error?.response?.data?.data?.code !== "EEXIST") throw error;
    });
    signal.throwIfAborted();
  }
  for (const attachment of attachments) {
    if (!attachment.file) continue;
    attachment.mimeType = getReadableFileMimeType(attachment.name, attachment.mimeType) ?? attachment.mimeType;
    const readableExtension = getReadableFileExtension(attachment.name, attachment.mimeType);
    const extension = readableExtension ? `.${readableExtension}` : attachment.name.match(/\.[a-zA-Z0-9]{1,10}$/)?.[0].toLowerCase() ?? "";
    const path = `assets/chat/${crypto.randomUUID()}${extension}`;
    await files.write(path, attachment.file, true, signal);
    attachment.path = path;
    attachment.file = undefined;
    signal.throwIfAborted();
  }
}

async function sendCanvasResult(event: Extract<AgentEvent, { type: "canvasCall" }>, canvasContext: CanvasContext | undefined, signal: AbortSignal) {
  let body: string;
  try {
    signal.throwIfAborted();
    if (!canvasContext) throw Object.assign(new Error("当前页面没有激活的画布"), { code: "CANVAS_UNAVAILABLE" });
    const result = await canvasContext.call(event, signal);
    body = JSON.stringify({ directory, callId: event.callId, result: result ?? null });
  } catch (error) {
    body = JSON.stringify({ directory, callId: event.callId, error: (error instanceof Error && error.message ? error.message : translate("画布操作失败")).slice(0, 8000), unavailable: (error as { code?: string })?.code === "CANVAS_UNAVAILABLE" });
  }
  const cancelled = signal.aborted;
  if (cancelled) body = JSON.stringify({ directory, callId: event.callId, error: translate("画布操作已取消"), cancelled: true });
  try {
    const response = await fetch("/api/agent/canvasResult", {
      method: "POST",
      headers: { "Accept-Language": locale.value, "Content-Type": "application/json", "x-toonflow-workspace": "1" },
      body,
      keepalive: cancelled,
      signal: cancelled ? AbortSignal.timeout(5000) : signal,
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      throw new Error(error?.message || "画布操作结果回传失败");
    }
  } catch (error) {
    // 局部停止也可能发生在回传途中，不能因此断开父任务的流。
    if (!signal.aborted) throw error;
  }
}

async function sendMessage(source?: AgentMessage) {
  const instance = input.value;
  const draft = instance?.getDraft();
  const editing = source && editingId.value === source.id;
  const prompt = (source && !editing ? source.content : (draft?.prompt ?? "")).trim();
  const attachments = reactive((source && !editing ? source.attachments ?? [] : draft?.attachments ?? []).map(item => ({ ...item })));
  const mentionedIds = source && !editing ? (source.mentions ?? []).filter(mention => prompt.includes(`{{mention:${mention.id}}}`)).map(mention => mention.id)
    : draft?.mentionedIds ?? [];
  const references = source && !editing ? source.mentions ?? [] : draft?.mentions ?? [];
  const mentions = references.filter(mention => mentionedIds.includes(mention.id)).map(mention => ({ ...mention }));
  if (mentionedIds.some(id => !mentions.some(mention => mention.id === id))) return ElMessage.warning("存在无法读取的提及，请删除后重新选择");
  if (!source && editingId.value !== undefined) return;
  const resendIndex = source ? messages.value.findIndex(item => item.id === source.id) : -1;
  if (source && (source.role !== "user" || resendIndex < 0)) return;
  const resendFrom = source ? source.entryId ?? messages.value.slice(resendIndex + 1).find(item => item.role === "user" && item.entryId)?.entryId : undefined;
  if (locked.value || !instance || (!prompt && !attachments.length)) return;
  const modelState = resolveTextModelState({ models: modelChoices.value, selection: selectedModel.value, reasoningEffort: reasoningEffort.value, autoAvailable: autoModelSelectionAvailable.value, manual: false });
  if (!directory) return ElMessage.warning("请先打开项目");
  if (!modelState.choice) {
    if (textModelCatalog.value.status === "failed" || textModelCatalog.value.status === "timeout") {
      void refreshModelChoices(true).catch(() => {});
      return ElMessage.warning(textModelErrorMessage(textModelErrorCodes.directoryFailed));
    }
    return ElMessage.warning(textModelErrorMessage(modelState.error ?? textModelErrorCodes.autoUnavailable));
  }
  rechargeNeeded.value = false;

  const requestController = new AbortController();
  const requestRunId = crypto.randomUUID();
  stopRequestFailed = false;
  const taskId = `agent:${requestRunId}`;
  let taskFinished = false;
  const finishTask = (status: "done" | "failed", patch?: { detail?: string; error?: string }) => {
    if (taskFinished) return;
    taskFinished = true;
    taskCenter.finish(taskId, status, patch);
  };
  currentTaskId = taskId;
  lastTaskId = taskId;
  taskCenter.start({
    id: taskId,
    kind: "agent",
    title: `AI 对话：${(mentionPlainText(prompt, mentions) || attachments[0]?.name || "新对话").slice(0, 40)}`,
    target: { panel: "agent" },
  });
  const wasRemoteRunning = remoteRunning.value;
  const initialSessionRunId = lastSessionRunId;
  const isSuperseded = () => lastSessionRunId !== initialSessionRunId && lastSessionRunId !== requestRunId;
  const canvasContext = createCanvasContext?.();
  controller = requestController;
  if (!remoteRunning.value) runId = requestRunId;
  connected = false;
  busy.value = true;
  compacting.value = false;
  const reply = reactive<AgentMessage>({ id: crypto.randomUUID(), role: "assistant", content: "", parts: [], streaming: true });
  const userMessage = reactive<AgentMessage>({ id: crypto.randomUUID(), role: "user", content: prompt, attachments, mentions });
  let ownsStream = !remoteRunning.value;
  let forwarded = false;
  if (!source) {
    messages.value.push(userMessage);
    if (ownsStream) messages.value.push(reply);
  }
  let accepted = false;
  if (ownsStream) stream.begin(reply);
  const handledCanvasCalls = new Set<string>();
  const pendingQuestions = new Map<string, string>();
  const notifiedQuestions = new Set<string>();
  // ACT: 保留到本流结束，停止后才读到的缓冲调用也不能再执行。
  const stoppedRunIds = new Set<string>();
  let canvasCall: { controller: AbortController; runIds: string[] } | undefined;
  const unlistenStop = onAgentStopped(runIds => {
    for (const id of runIds) stoppedRunIds.add(id);
    if (canvasCall?.runIds.some(id => stoppedRunIds.has(id))) canvasCall.controller.abort();
  });
  const finishStats = anonymousData.startAgent();
  try {
    requestController.signal.throwIfAborted();
    await uploadAttachments(attachments, directory, requestController.signal);
    if (textModelCatalog.value.status !== "failed" && textModelCatalog.value.status !== "timeout") {
      await refreshModelChoices(true, requestController.signal);
    }
    const currentState = resolveTextModelState({ models: modelChoices.value, selection: selectedModel.value, reasoningEffort: reasoningEffort.value, autoAvailable: autoModelSelectionAvailable.value, manual: false });
    const currentModel = currentState.choice;
    if (!currentModel) throw new Error(textModelErrorMessage(currentState.error ?? textModelErrorCodes.autoUnavailable));
    if (!source) await instance.clearDraft();
    if (!isSuperseded()) remoteRunning.value = true;
    pendingRunIds.add(requestRunId);
    const response = await fetch("/api/agent", {
      method: "POST",
      headers: { "Accept-Language": locale.value, "Content-Type": "application/json", "x-toonflow-workspace": "1" },
      body: JSON.stringify({ prompt, mentions, attachments: attachments.map(({ name, path, mimeType }) => ({ name, path, mimeType })), directory, runId: requestRunId, providerId: currentModel.providerId, modelId: currentModel.modelId, thinkingLevel: currentState.reasoningLevel, sessionFile: props.sessionFile, resendFrom, canvas: canvasContext ? { id: canvasContext.id, tools: canvasContext.tools } : undefined }),
      signal: requestController.signal,
    });
    connected = response.ok;
    for await (const event of readAgentEvents(response, requestController.signal)) {
      if (isSuperseded() && !["subAgent", "subAgentEvent", "report", "agentMessage"].includes(event.type)) {
        if (event.type === "userMessage") {
          const existing = messages.value.find(message => message.role === "user"
            && (message.entryId === event.id || (event.queueId && message.queueId === event.queueId)));
          const message: AgentMessage = existing ?? (!accepted && !event.queueId ? userMessage : { id: event.id, role: "user", content: event.content ?? "" });
          Object.assign(message, { entryId: event.id, queueId: event.queueId ?? message.queueId, content: event.content ?? message.content, attachments: event.attachments, mentions: event.mentions, delivery: event.delivery });
          if (!existing && message !== userMessage) messages.value.push(message);
          if (message === userMessage) {
            if (!accepted) { reply.replyTo = event.id; reply.delivery = event.delivery; }
            accepted = true;
          }
        }
        continue;
      }
      // 子任务复用发起委派时的画布与取消通道，界面切换不改变工具执行目标。
      let toolEvent: AgentEvent = event;
      let scope = "";
      const canvasRunIds: string[] = [requestRunId];
      while (toolEvent.type === "subAgentEvent") {
        canvasRunIds.push(toolEvent.runId);
        scope += `${toolEvent.file}/`;
        toolEvent = toolEvent.event;
      }
      if (toolEvent.type === "question") {
        pendingQuestions.set(`${scope}${toolEvent.toolCallId}`, toolEvent.callId);
        if (!notifiedQuestions.has(toolEvent.callId) && !stopping.value && !projectStops.value
          && !requestController.signal.aborted && !canvasRunIds.some(id => stoppedRunIds.has(id))) {
          notifiedQuestions.add(toolEvent.callId);
          void showNotification({ title: "名导漫剧创客AI", body: translate("工具正在等待你的确认") })
            .catch(error => console.warn("系统通知发送失败", error));
        }
      }
      if (toolEvent.type === "tool" && toolEvent.tool.status !== "running") {
        pendingQuestions.delete(`${scope}${toolEvent.tool.id}`);
        if (toolEvent.tool.name === "installMarketPlugin" && toolEvent.tool.status === "success" && toolEvent.tool.result) {
          const result = JSON.parse(toolEvent.tool.result);
          if (result.installed === true) {
            const { type, name } = result;
            window.dispatchEvent(new CustomEvent("toonflow:plugin-installed", { detail: { type, name } }));
            if (type === "ext") window.dispatchEvent(new CustomEvent("toonflow:ext-updated", { detail: { name } }));
          }
        }
      }
      if (toolEvent.type === "canvasCall") {
        if (handledCanvasCalls.has(toolEvent.callId)) throw new Error("收到重复的画布调用");
        handledCanvasCalls.add(toolEvent.callId);
        canvasCall = { controller: new AbortController(), runIds: canvasRunIds };
        if (canvasRunIds.some(id => stoppedRunIds.has(id))) canvasCall.controller.abort();
        try {
          await sendCanvasResult(toolEvent, canvasContext, AbortSignal.any([requestController.signal, canvasCall.controller.signal]));
        } finally { canvasCall = undefined; }
        continue;
      }
      switch (event.type) {
        case "accepted":
          runId = event.runId;
          remoteRunning.value = true;
          forwarded = true;
          markModelUsed(currentModel);
          if (event.message) {
            const existing = messages.value.find(message => message.role === "user" && message.queueId === event.message.id);
            if (existing && existing !== userMessage) messages.value = messages.value.filter(message => message !== userMessage);
            else {
              userMessage.queueId = event.message.id;
              if (event.message.mode === "steer" && !userMessage.entryId) {
                const previousUser = messages.value.findLast(message => message.role === "user" && message !== userMessage);
                userMessage.delivery = { mode: "steer", taskMessageId: previousUser?.delivery?.taskMessageId ?? previousUser?.entryId ?? previousUser?.id ?? event.message.id };
              }
            }
          }
          if (ownsStream) {
            stream.finish();
            messages.value = messages.value.filter(message => message !== reply);
          }
          break;
        case "userMessage":
          runId = requestRunId;
          remoteRunning.value = true;
          if (!accepted) {
            if (!ownsStream) {
              messages.value.push(reply);
              stream.begin(reply);
            }
            userMessage.entryId = event.id;
            userMessage.queueId = event.queueId;
            userMessage.delivery = event.delivery;
            reply.replyTo = event.id;
            reply.delivery = event.delivery;
            if (source) {
              messages.value.splice(resendIndex, messages.value.length - resendIndex, userMessage, reply);
              stats.value = undefined;
              contextUsage.value = undefined;
              await instance.restoreEditingDraft();
            }
            accepted = true;
            ownsStream = true;
            markModelUsed(currentModel);
          }
          applyEvent(event);
          break;
        case "stats":
          if (source && !accepted) break;
          applyEvent(event);
          break;
        default: applyEvent(event);
      }
    }
    if (ownsStream && !forwarded && !isSuperseded()) {
      remoteRunning.value = false;
      clearQueue();
    }
    pendingRunIds.delete(requestRunId);
    if (runId === requestRunId) runId = undefined;
    if (source && !accepted) throw new Error("服务端未确认重发，请重新打开对话后重试");
    finishStats("success");
    if (stoppedRunIds.has(requestRunId) || requestController.signal.aborted) finishTask("failed", { error: translate("已停止生成") });
    else if (isSuperseded()) finishTask("done", { detail: "已由新的对话轮次接管" });
    else finishTask("done");
    emit("sent", mentionPlainText(prompt, mentions) || attachments[0]?.name || "新对话");
    if (accepted && ownsStream && !forwarded && !isSuperseded() && !props.initialSession?.parentFile && !stopping.value && !projectStops.value
      && !requestController.signal.aborted && !stoppedRunIds.has(requestRunId)) {
      void showNotification({ title: "名导漫剧创客AI", body: translate("Agent 已完成回复") })
        .catch(error => console.warn("系统通知发送失败", error));
    }
  } catch (error) {
    const aborted = requestController.signal.aborted || stoppedRunIds.has(requestRunId);
    if ((error as { terminal?: boolean })?.terminal) {
      if (!isSuperseded() && (!wasRemoteRunning || runId === requestRunId)) {
        remoteRunning.value = false;
        runId = undefined;
        clearQueue();
      }
    } else if (!aborted && !isSuperseded() && ownsStream && !wasRemoteRunning) {
      // ACT: 网络中断或流提前结束时无法确认上游是否仍在执行，先结束本地运行态，提示用户核对后再重试。
      remoteRunning.value = false;
      runId = undefined;
      clearQueue();
    }
    finishStats(aborted ? "cancelled" : "failed");
    const feedback = aborted ? undefined : describeAgentError(error);
    if (feedback?.kind === "balance") rechargeNeeded.value = true;
    const message = aborted ? translate("已停止生成") : formatAgentError(feedback!);
    finishTask("failed", { error: message });
    if ((source && !accepted) || !ownsStream) {
      userMessage.error = message;
      if (!messages.value.includes(userMessage)) ElMessage.error(message);
    } else if (isSuperseded()) {
      reply.error = message;
      reply.streaming = false;
      if (!messages.value.includes(reply)) {
        userMessage.error = message;
        if (!messages.value.includes(userMessage)) ElMessage.error(message);
      }
    } else stream.receive({ type: "error", message });
  } finally {
    pendingRunIds.delete(requestRunId);
    unlistenStop();
    // ACT: Bun 的流断开事件可能不触发；主动结束仍在等待的提问，不依赖断开通知。
    for (const callId of pendingQuestions.values()) {
      void fetch("/api/agent/answer", {
        method: "POST", headers: { "Accept-Language": locale.value, "Content-Type": "application/json", "x-toonflow-workspace": "1" },
        body: JSON.stringify({ directory, callId, cancelled: true }), keepalive: true,
      }).catch(() => {});
    }
    if (ownsStream && !forwarded && !isSuperseded()) stream.finish();
    if (!stopRequestFailed && !isSuperseded() && stoppedRunIds.has(requestRunId) && (!runId || runId === requestRunId)) {
      remoteRunning.value = false;
      runId = undefined;
      clearQueue();
    }
    if (!isSuperseded()) compacting.value = false;
    busy.value = false;
    controller = undefined;
    connected = false;
    if (currentTaskId === taskId) currentTaskId = undefined;
    if (!taskFinished) finishTask("failed", { error: translate("生成已结束，状态待核对") });
  }
}

async function applyPendingModel(model?: PendingAgentModel) {
  if (!model?.providerId || !model.modelId || storedModel || props.initialModel) return;
  await ensureModelChoices();
  if (textModelCatalog.value.status === "failed" || textModelCatalog.value.status === "timeout") {
    ElMessage.warning(textModelErrorMessage(textModelErrorCodes.directoryFailed));
    return;
  }
  const choice = findNodeModel(modelChoices.value, { providerId: model.providerId, modelId: model.modelId });
  if (!choice) {
    ElMessage.warning(textModelErrorMessage(textModelErrorCodes.unavailable));
    return;
  }
  selectedModel.value = getNodeModelKey(choice);
  reasoningEffort.value = model.reasoningEffort && choice.reasoningLevels?.includes(model.reasoningEffort) ? model.reasoningEffort : "";
}

watch(() => !props.initialSession?.parentFile && props.active && !locked.value && !!input.value && !!createCanvasContext?.()
  && (!(busy.value || remoteRunning.value) || !workspaceStore.pendingAgentMessage?.attachments?.length) ? workspaceStore.pendingAgentMessage : null, async message => {
  const instance = input.value;
  if (!message || !instance || message.directory !== directory) return;
  const filled = await instance.fillPrompt(message.prompt, message.attachments ?? []);
  if (!filled || input.value !== instance || !props.active || workspaceStore.pendingAgentMessage !== message) return;
  await applyPendingModel(message.model);
  if (!props.active || input.value !== instance || workspaceStore.pendingAgentMessage !== message) return;
  workspaceStore.pendingAgentMessage = null;
  if (message.autoSubmit !== false) void submitMessage();
}, { flush: "post" });

onBeforeUnmount(() => {
  exportLifetime.abort();
  abortRequest();
});
</script>

<style lang="scss" scoped>
.rechargePrompt {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 0 12px 8px;
  padding: 10px 12px;
  border: 1px solid var(--el-color-warning-light-5);
  border-radius: var(--ui-radius);
  background: var(--el-color-warning-light-9);
  color: var(--el-text-color-regular);
  font-size: 12px;

  .el-button { flex-shrink: 0; min-height: 32px; margin: 0; }
  @media (max-width: 520px) {
    align-items: stretch;
    flex-direction: column;
    .el-button { min-height: 44px; }
  }
}

.deliveryActions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 0 12px 8px;
  padding: 10px 12px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--ui-radius);
  background: var(--el-bg-color);

  .deliveryStatus {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    color: var(--el-text-color-regular);
    font-size: 12px;

    .tabler-icon { flex-shrink: 0; color: var(--el-color-success); }
  }

  .deliveryButtons {
    display: flex;
    flex-shrink: 0;
    gap: 4px;

    .el-button { margin: 0; }
  }

  @media (max-width: 520px) {
    align-items: stretch;
    flex-direction: column;
    gap: 8px;

    .deliveryButtons {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(88px, 1fr));

      .el-button { min-height: 44px; }
    }
  }
}
</style>

<style lang="scss">
.agentConversation {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;

  .intentBar {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    padding: 6px 12px;
    font-size: 12px;
    color: var(--el-text-color-secondary);
    border-bottom: 1px solid var(--el-border-color-lighter);
    background: var(--el-fill-color-lighter);

    .intentClarify { color: var(--el-color-warning); }
  }

  .compactionStatus {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 6px;
    margin: 0 12px 8px;
    color: var(--el-text-color-secondary);
    font-size: 12px;
  }

  .messageQueue {
    flex-shrink: 0;
    max-height: 160px;
    margin: 0 24px -1px;
    border: 1px solid var(--el-border-color-light);
    border-bottom: 0;
    border-radius: 14px 14px 0 0;
    background: var(--el-fill-color-extra-light);
    overflow-y: auto;

    .queueMessage {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 5px 10px;
      color: var(--el-text-color-regular);
      font-size: 12px;

      & + .queueMessage { border-top: 1px solid var(--el-border-color-extra-light); }

      .queueIcon {
        flex-shrink: 0;
        color: var(--el-text-color-secondary);
      }

      .queueContent {
        flex: 1;
        min-width: 0;
        margin: 0;
        overflow: hidden;
        line-height: 24px;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .queueActions {
        display: flex;
        flex-shrink: 0;
        align-items: center;
        gap: 2px;

        .el-button {
          height: 24px;
          margin: 0;
          color: var(--el-text-color-secondary);
        }

        .queueSteer {
          padding: 0 5px;

          > span { gap: 3px; }
        }

        .queueIconButton {
          width: 24px;
          padding: 0;
        }
      }
    }
  }
}
</style>
