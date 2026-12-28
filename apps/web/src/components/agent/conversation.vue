<template>
  <div class="agentConversation">
    <messageList
      ref="messageView"
      :messages="messages"
      :hideWelcome="hideWelcome"
      :panelTool="panelTool"
      :panelToolActive="active && remoteRunning && !disabled && !stopping && !projectStops"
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
      @retry="retryMessage"
      @delete="deleteMessage"
      @cancelEdit="input?.cancelEdit()" />
    <div v-if="compacting" class="compactionStatus" role="status">
      <el-icon class="is-loading" aria-hidden="true"><icon-loader-2 :size="14" /></el-icon>
      <span>正在压缩上下文…</span>
    </div>
    <goalBar v-if="goal && goal.status !== 'completed'" :goal="goal" :disabled="queueLocked" :busy="busy || remoteRunning" @command="applyCommand($event)" />
    <automationBar v-if="active && !disabled && !initialSession?.parentFile && !reviewQuestion && automations.length"
      :tasks="automations" :sessionFile="sessionFile" :cancelling="cancellingAutomation" @open="openAutomations(false)" @cancel="emit('cancelAutomation', $event)" />
    <section v-if="queuedMessages.length" class="messageQueue" aria-label="排队消息">
      <div v-for="message in queuedMessages" :key="message.id" class="queueMessage">
        <icon-list-details class="queueIcon" :size="14" aria-hidden="true" />
        <button class="queueContent" type="button" :aria-expanded="expandedQueueId === message.id"
          :title="expandedQueueId === message.id ? '收起排队消息' : '展开排队消息'"
          @click="expandedQueueId = expandedQueueId === message.id ? undefined : message.id"
          @keydown.esc.stop="expandedQueueId = undefined">{{ message.content }}</button>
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
    <planReview v-if="reviewQuestion && directory" ref="reviewPanel" :key="reviewQuestion.callId" :question="reviewQuestion" :directory="directory" @answered="answeredReview = $event" />
    <messageInput
      v-show="!reviewQuestion"
      ref="input"
      v-model:selectedModel="selectedModel"
      v-model:reasoningEffort="reasoningEffort"
      v-model:editingId="editingId"
      v-model:voiceActive="voiceActive"
      v-model:restoringAttachment="restoringAttachment"
      :active="active && !reviewQuestion"
      :planActive="planActive"
      :commandsEnabled="!initialSession?.parentFile"
      :disabled="disabled || compacting || !!pendingDraft || (busy && (!sessionFile || !remoteRunning))"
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
      @compact="compactContext"
      @automations="openAutomations"
      @exitPlan="applyCommand({ action: 'plan', enabled: false })"
      @stop="stopMessage" />
  </div>
</template>

<script setup lang="ts">
import { notifyPluginChange } from "@/lib/pluginChanges";
import { locale, t, translate } from "@toonflow/i18n/vue";
import { computed, inject, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import axios from "axios";
import { IconCornerDownRight, IconListDetails, IconLoader2, IconPencil, IconTrash } from "@tabler/icons-vue";
import { ElMessage } from "element-plus";
import { getReadableFileExtension, getReadableFileMimeType } from "@toonflow/contracts/documentFormats";
import { useNodeModelSelection } from "@toonflow/nodes-scaffold/nodeAi";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import http from "@/lib/http";
import { beforeMemberAction } from "@/lib/memberActions";
import { onAgentStopped, stopAgent } from "@/lib/agentControl";
import { writeClipboardText } from "@/lib/clipboard";
import { showNotification } from "@/lib/notification";
import anonymousData from "@/lib/anonymousData";
import { missingModelHint, modelChoices, refreshModelChoices } from "@/stores/settings";
import { brandName, currentUser, publicWeb } from "@/stores/multiTenant";
import { assetUrl } from "@/lib/assetUrl";
import { mobileConnection } from "@/lib/mobile";
import { useWorkspaceProject, useWorkspaceStore } from "@/stores/workspace";
import type { AgentAttachment, AgentAutomationEntry, AgentConversation, AgentMessage } from "./types";
import type { PanelConversationTool } from "@toonflow/panel-scaffold/runtime";
import { autoCompactPercent, type AgentAutomation, type AgentCommand, type AgentEvent, type AgentGoal, type AgentPlan, type AgentQueue, type AgentQueuedMessage, type AgentToolCall } from "@toonflow/contracts/agent/types";
import { createConversationStream, createReplyStream, readAgentEvents } from "./replyStream";
import { mentionPlainText } from "./mentionText";
import type { CanvasContext } from "@toonflow/tool-canvas/runtime";
import messageList from "./conversation/messageList.vue";
import messageInput from "./conversation/messageInput.vue";
import goalBar from "./conversation/goalBar.vue";
import automationBar from "./conversation/automationBar.vue";
import planReview from "./conversation/planReview.vue";

const props = defineProps<{ active: boolean; hideWelcome?: boolean; panelTool?: PanelConversationTool; initialSession: AgentConversation | null; initialModel?: string; sessionFile?: string; automations: AgentAutomation[]; cancellingAutomation: boolean; disabled: boolean; branchingId?: string }>();
const emit = defineEmits<{ session: [file: string]; sent: [prompt: string]; event: [event: AgentEvent]; branch: [message: AgentMessage]; automations: [entry: AgentAutomationEntry]; automationsChanged: []; cancelAutomation: [task: AgentAutomation] }>();
const workspaceStore = useWorkspaceStore();
const directory = useWorkspaceProject().value?.directory;
const createCanvasContext = inject<(() => CanvasContext | undefined) | undefined>("canvas", undefined);
const messages = ref<AgentMessage[]>((props.initialSession?.messages ?? []).map(message => ({ ...message })));
const planActive = ref(props.initialSession?.plan?.active ?? false);
const goal = ref<AgentGoal | null>(props.initialSession?.goal ?? null);
const autoCompact = ref(props.initialSession?.autoCompact ?? autoCompactPercent.default);
const answeredReview = ref("");
const reviewPanel = ref<InstanceType<typeof planReview>>();
const pendingQuestion = computed(() => {
  if (!remoteRunning.value) return;
  let pending: { messageId: string; question: NonNullable<AgentToolCall["question"]>; review: boolean } | undefined;
  for (let index = messages.value.length - 1; index >= 0; index--) {
    const message = messages.value[index]!;
    for (const part of message.parts ?? []) {
      if (part.type !== "tool" || part.tool.status !== "running" || !part.tool.question || part.tool.question.callId === answeredReview.value) continue;
      const target = { messageId: message.id, question: part.tool.question, review: part.tool.name === "exit_plan_mode" };
      if (target.review) return target;
      pending ??= target;
    }
  }
  return pending;
});
const reviewQuestion = computed(() => pendingQuestion.value?.review ? pendingQuestion.value.question : undefined);
const stream = createConversationStream(messages);
const remoteRunning = ref(props.initialSession?.running ?? false);
const stats = ref(props.initialSession?.stats);
const contextUsage = ref(props.initialSession?.contextUsage);
const busy = ref(false);
const submitting = ref(false);
const queue = ref<AgentQueue>(props.initialSession?.queue ?? { runId: "", revision: 0, steering: [], followUp: [] });
const queueAction = ref<{ id: string; type: "steer" | "delete" | "edit" }>();
const queuedMessages = computed(() => queue.value.followUp);
const expandedQueueId = ref<string>();
const stopping = ref(false);
const projectStops = ref(0);
const compacting = ref(false);
const deletingId = ref<string>();
const restoringAttachment = ref(false);
const input = ref<InstanceType<typeof messageInput>>();
const messageView = ref<InstanceType<typeof messageList>>();
const voiceActive = ref(false);
const locked = computed(() => props.disabled || busy.value || submitting.value || stopping.value || projectStops.value > 0 || deletingId.value !== undefined || restoringAttachment.value || voiceActive.value);
const editingId = ref<string>();
const queueLocked = computed(() => !props.active || props.disabled || submitting.value || stopping.value || projectStops.value > 0
  || compacting.value || deletingId.value !== undefined || restoringAttachment.value || voiceActive.value || editingId.value !== undefined);
let controller: AbortController | undefined;
let queueController: AbortController | undefined;
let commandController: AbortController | undefined;
let goalEpoch = 0;
let runId = props.initialSession?.runId;
let scheduledRunId = props.initialSession?.scheduled ? runId : undefined;
// 新一轮结束后仍保留标识，避免旧 HTTP 流重新取得回复归并权。
let lastSessionRunId = runId;
const pendingRunIds = new Set<string>();
let connected = false;
let receivingForwardedStream = false;
// 首页带来的首条消息只用于它所属项目的对话。
const pendingMessage = props.initialSession?.parentFile || workspaceStore.pendingAgentMessage?.directory !== directory ? undefined : workspaceStore.pendingAgentMessage;
const pendingDraft = ref<string>();
const draftOwner = currentUser.value?.id;
const draftHost = mobileConnection.value.mode === "remote" ? mobileConnection.value.url : "local";
function draftKey() {
  return JSON.stringify(["toonflow.pendingPrompt", draftHost, draftOwner, directory, props.sessionFile]);
}

onMounted(async () => {
  await nextTick();
  if (!input.value || pendingMessage || input.value.getDraft().prompt) return;
  let saved;
  try {
    const key = draftKey();
    const value = sessionStorage.getItem(key);
    if (!value) return;
    sessionStorage.removeItem(key);
    saved = JSON.parse(value);
  } catch { return; }
  if (typeof saved?.prompt !== "string" || !Number.isSafeInteger(saved.offset) || saved.offset < 0) return;
  if (messages.value.slice(saved.offset).some(item => item.role === "user" && mentionPlainText(item.content, item.mentions).trim() === saved.prompt.trim())) return;
  await input.value.fillQueuedMessage(saved.prompt);
});

const selectedModel = ref(pendingMessage?.model ?? (props.initialSession?.providerId && props.initialSession.modelId
  ? JSON.stringify([props.initialSession.providerId, props.initialSession.modelId]) : props.initialModel ?? ""));
const reasoningEffort = ref(pendingMessage?.reasoningEffort ?? props.initialSession?.thinkingLevel ?? "");
function openAutomations(timer: boolean, token?: string, prompt?: string, runTaskId?: string) {
  emit("automations", { timer, token, prompt, runTaskId, model: selectedModel.value, thinking: reasoningEffort.value });
}
const selectedModelChoice = useNodeModelSelection(modelChoices, selectedModel);
const contextWindow = computed(() => contextUsage.value?.contextWindow ?? selectedModelChoice.value?.contextWindow ?? 262144);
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

function applyEvent(event: AgentEvent) {
  if (event.type === "text" || event.type === "question") messageView.value?.markReply();
  switch (event.type) {
    case "plan": planActive.value = event.plan.active; break;
    case "goal": goalEpoch++; goal.value = event.goal; break;
    case "subAgent":
    case "subAgentEvent": emit("event", event); break;
    case "report":
      if (event.parentFile !== props.sessionFile) { emit("event", event); break; }
      messageView.value?.markReply();
      if (!messages.value.some(message => message.id === event.id)) messages.value.push({
        id: event.id, role: "assistant", content: event.content,
        parts: [{ id: event.id, type: "text", content: event.content }], report: { file: event.file, name: event.name },
      });
      break;
    case "agentMessage":
      if (event.toFile !== props.sessionFile) { emit("event", event); break; }
      messageView.value?.markReply();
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
    default: stream.receive(event);
  }
}

function receiveEvent(event: AgentEvent) {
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

function canRefreshAutomation() {
  return !controller && !submitting.value && !stopping.value && !projectStops.value && !receivingForwardedStream
    && !editingId.value && !deletingId.value && !restoringAttachment.value;
}

function refreshAutomation(session: AgentConversation) {
  if (!canRefreshAutomation() || session.running) return false;
  // 后台轮次只追加消息；保留未发送的草稿和仅在本地的失败消息。
  const known = new Map<string, AgentMessage>();
  const partialReplies = new Map<string, AgentMessage>();
  for (const message of messages.value) {
    known.set(message.id, message);
    if (message.entryId) known.set(message.entryId, message);
    if (message.role === "assistant" && !message.report && !message.agentMessage && message.replyTo
      && (!message.entryId || message.entryId === "streaming")) partialReplies.set(message.replyTo, message);
  }
  for (const message of session.messages) {
    const partial = message.role === "assistant" && !message.report && !message.agentMessage && message.replyTo ? partialReplies.get(message.replyTo) : undefined;
    const saved = known.get(message.entryId ?? message.id) ?? known.get(message.id) ?? partial;
    if (!saved) messages.value.push({ ...message });
    else {
      if (message.automation) saved.automation = message.automation;
      if (saved === partial) partialReplies.delete(message.replyTo!);
      if (saved.streaming || !saved.entryId || saved.entryId === "streaming") {
        Object.assign(saved, message, { id: saved.id === "streaming" ? message.id : saved.id, streaming: false });
      }
    }
  }
  messages.value = messages.value.filter(message => message.entryId !== "streaming");
  stats.value = session.stats;
  contextUsage.value = session.contextUsage;
  planActive.value = session.plan?.active ?? false;
  goal.value = session.goal ?? null;
  autoCompact.value = session.autoCompact ?? autoCompactPercent.default;
  remoteRunning.value = false;
  runId = undefined;
  scheduledRunId = undefined;
  clearQueue();
  return true;
}

function revealQuestion() {
  const target = pendingQuestion.value;
  if (!props.active || !target) return;
  if (target.review) reviewPanel.value?.focus();
  else void messageView.value?.revealMessage(target.messageId, target.question.callId);
}

defineExpose({ receiveEvent, beginProjectStop, canRefreshAutomation, refreshAutomation, openAutomations, clearCommandText: (token?: string) => input.value?.clearCommandText(token),
  waiting: computed(() => !!pendingQuestion.value), unread: computed(() => messageView.value?.unread), revealQuestion,
  appendPrompt: (prompt: string) => props.active && !locked.value && !editingId.value && !remoteRunning.value && input.value?.fillPrompt(prompt),
  getRunId: () => runId, getSelectedModel: () => selectedModel.value,
  revealAutomationResult: (id: string) => messageView.value?.revealAutomationResult(id) });

function submitMessage(mode?: "steer" | "followUp") {
  const draft = input.value?.getDraft();
  const match = !editingId.value && !props.initialSession?.parentFile && draft?.prompt.trim().match(/^\/(plan|goal|compact|autocompact)(?:\s+([\s\S]*))?$/);
  if (match) {
    const arg = match[2]?.trim() ?? "";
    const hasFiles = !!(draft?.attachments.length || draft?.mentionedIds.length);
    if (match[1] === "compact") {
      if (hasFiles) return ElMessage.warning("此命令仅支持文字");
      return compactContext(draft?.prompt, arg);
    }
    if (match[1] === "autocompact") {
      if (hasFiles) return ElMessage.warning("此命令仅支持文字");
      if (!arg) return ElMessage.info(t`当前对话在上下文用到 ${autoCompact.value}% 时自动压缩，输入 /autocompact 和百分比修改`);
      const percent = Number(arg.replace(/[%％]$/, ""));
      if (!Number.isInteger(percent) || percent < autoCompactPercent.min || percent > autoCompactPercent.max) {
        return ElMessage.warning(t`请输入 ${autoCompactPercent.min} 到 ${autoCompactPercent.max} 之间的整数百分比`);
      }
      return applyCommand({ action: "autoCompact", percent }, true);
    }
    const current = goal.value;
    if (match[1] === "plan") {
      if (arg === "off" && hasFiles) return ElMessage.warning("此命令仅支持文字");
      return applyCommand({ action: "plan", enabled: arg !== "off" }, true, arg && arg !== "off" ? arg : hasFiles ? translate("请根据附件制定计划") : undefined);
    }
    if (!arg) return ElMessage.info(current?.objective ?? translate("输入 /goal 和目标内容来创建目标"));
    if (["pause", "resume", "clear"].includes(arg) || /^edit(?:\s|$)/.test(arg)) {
      if (!current) return ElMessage.warning("当前会话没有目标");
      if (hasFiles) return ElMessage.warning("此命令仅支持文字");
      const target = { id: current.id, revision: current.revision };
      if (arg === "pause" || arg === "resume" || arg === "clear") return applyCommand({ action: arg, ...target }, true);
      const objective = arg.slice(4).trim();
      if (!objective) return ElMessage.warning("请输入目标内容");
      return applyCommand({ action: "edit", objective, ...target }, true);
    }
    return applyCommand({ action: "create", objective: arg }, true);
  }
  if (busy.value || remoteRunning.value) return sendQueuedMessage(mode ?? "followUp");
  return sendMessage(editingId.value ? messages.value.find(item => item.id === editingId.value) : undefined);
}

async function compactContext(tokenToClear?: string, instructions = "") {
  if (queueLocked.value || props.initialSession?.parentFile || !directory) return;
  if (busy.value || remoteRunning.value) return ElMessage.warning("请先停止当前回复");
  const sessionFile = props.sessionFile;
  if (!sessionFile || !messages.value.length) return ElMessage.info("暂无可压缩的上下文");
  if (!selectedModelChoice.value) return ElMessage.warning(missingModelHint.value);

  const request = new AbortController();
  const requestRunId = crypto.randomUUID();
  controller = request;
  runId = requestRunId;
  busy.value = true;
  compacting.value = true;
  try {
    if (publicWeb.value) await beforeMemberAction("agent.send", "compact", directory, request.signal);
    await refreshModelChoices(request.signal);
    request.signal.throwIfAborted();
    const model = selectedModelChoice.value;
    if (!model) throw new Error(missingModelHint.value);
    pendingRunIds.add(requestRunId);
    const response = await fetch("/api/agent", {
      method: "POST", signal: request.signal,
      headers: { "Accept-Language": locale.value, "Content-Type": "application/json", "x-toonflow-workspace": "1" },
      body: JSON.stringify({ operation: "compact", prompt: instructions, directory, sessionFile, runId: requestRunId,
        providerId: model.providerId, modelId: model.modelId, thinkingLevel: reasoningEffort.value || undefined }),
    });
    connected = response.ok;
    for await (const event of readAgentEvents(response, request.signal)) {
      if (runId !== requestRunId) continue;
      if (event.type === "session") remoteRunning.value = true;
      if (event.type === "session" || event.type === "stats") applyEvent(event);
    }
    if (runId !== requestRunId || request.signal.aborted) return;
    await input.value?.clearCommandText(tokenToClear);
    if (props.active) ElMessage.success("上下文已压缩");
  } catch (error) {
    if (props.active && !request.signal.aborted && !stopping.value && !projectStops.value) ElMessage.error(error instanceof Error ? error.message : "请求失败");
  } finally {
    pendingRunIds.delete(requestRunId);
    if (runId === requestRunId) {
      runId = undefined;
      remoteRunning.value = false;
      compacting.value = false;
    }
    busy.value = false;
    controller = undefined;
    connected = false;
  }
}

async function applyCommand(command: AgentCommand, fromInput = false, planPrompt?: string) {
  if (!directory || !input.value || queueLocked.value || props.initialSession?.parentFile) return;
  const startsGoal = command.action === "create" || command.action === "resume";
  if ((startsGoal || planPrompt) && (busy.value || remoteRunning.value)) return ElMessage.warning("请先停止当前回复");
  const draft = input.value.getDraft();
  const saveGoalOnly = command.action === "create" && !selectedModelChoice.value && !draft.attachments.length && !draft.mentionedIds.length;
  if ((startsGoal || planPrompt) && !selectedModelChoice.value && !saveGoalOnly) return ElMessage.warning(missingModelHint.value);
  const request = new AbortController();
  commandController = request;
  submitting.value = true;
  const epoch = goalEpoch;
  let file = props.sessionFile;
  let start: Pick<AgentGoal, "id" | "revision"> | undefined;
  try {
    if (!file) {
      if (publicWeb.value) await beforeMemberAction("agent.send", "create", directory, request.signal);
      const session = await http<AgentConversation>({ method: "POST", url: "/api/agent/create", data: { directory }, signal: request.signal });
      file = session.file;
      emit("session", file);
      await nextTick();
    }
    const state = await http<{ plan: AgentPlan; goal: AgentGoal | null; autoCompact: number }>({ method: "POST", url: "/api/agent/command",
      data: { directory, sessionFile: file, command }, signal: request.signal });
    planActive.value = state.plan.active;
    if (epoch === goalEpoch) goal.value = state.goal;
    autoCompact.value = state.autoCompact;
    if (command.action === "autoCompact") ElMessage.success(t`已设为上下文用到 ${state.autoCompact}% 时自动压缩`);
    if (startsGoal && state.goal && !saveGoalOnly) start = { id: state.goal.id, revision: state.goal.revision };
    if (fromInput && !start && !planPrompt) await input.value?.clearDraft();
  } catch (error) {
    if (!request.signal.aborted) {
      ElMessage.error(error instanceof Error ? error.message : "请求失败");
      if ((error as { status?: number }).status === 409 && file) {
        try {
          const session = await http<AgentConversation>({ method: "GET", url: "/api/agent/get", params: { directory, sessionFile: file }, signal: request.signal });
          if (goalEpoch === epoch) goal.value = session.goal ?? null;
          planActive.value = session.plan?.active ?? false;
        } catch { /* 保留原命令错误及草稿 */ }
      }
    }
    return;
  } finally {
    submitting.value = false;
    commandController = undefined;
  }
  if (request.signal.aborted || !props.active || props.sessionFile !== file) return;
  if (saveGoalOnly) { ElMessage.info(missingModelHint.value); return; }
  if (start || planPrompt) await sendMessage(undefined, {
    prompt: planPrompt ?? (command.action === "create" ? `/goal ${command.objective}` : "/goal resume"),
    goalStart: start, preserveDraft: !fromInput,
  });
}

async function sendQueuedMessage(streamingBehavior: "steer" | "followUp") {
  const instance = input.value;
  const draft = instance?.getDraft();
  const prompt = draft?.prompt.trim();
  const model = selectedModelChoice.value;
  const expectedRunId = runId;
  const sessionFile = props.sessionFile;
  if (!props.active || props.disabled || submitting.value || stopping.value || projectStops.value > 0 || compacting.value
    || deletingId.value || restoringAttachment.value || voiceActive.value || editingId.value || !instance || !draft || !prompt) return;
  if (draft.attachments.length || draft.mentionedIds.length) return ElMessage.warning("生成中的排队和引导仅支持文字，附件和提及请在本轮结束后发送");
  if (!directory || !sessionFile || !expectedRunId) return ElMessage.warning("对话正在准备，请稍后发送");
  if (!model) return ElMessage.warning(missingModelHint.value);
  const requestController = new AbortController();
  const requestRunId = crypto.randomUUID();
  queueController = requestController;
  submitting.value = true;
  pendingRunIds.add(requestRunId);
  let accepted = false;
  try {
    if (publicWeb.value) await beforeMemberAction("agent.send", streamingBehavior, directory, requestController.signal);
    await refreshModelChoices(requestController.signal);
    const currentModel = selectedModelChoice.value;
    if (!currentModel) throw new Error(missingModelHint.value);
    const response = await fetch("/api/agent", {
      method: "POST",
      headers: { "Accept-Language": locale.value, "Content-Type": "application/json", "x-toonflow-workspace": "1" },
      body: JSON.stringify({ prompt, directory, sessionFile, runId: requestRunId, expectedRunId,
        providerId: currentModel.providerId, modelId: currentModel.modelId, thinkingLevel: reasoningEffort.value || undefined, streamingBehavior }),
      signal: requestController.signal,
    });
    // 队列快照由原回复流发送；这个短请求只确认接收，不能结束或覆盖正在生成的回复。
    for await (const event of readAgentEvents(response, requestController.signal)) {
      if (event.type !== "accepted" || event.runId !== expectedRunId) continue;
      accepted = true;
      if (event.message?.mode === "steer") showSteeringMessage(event.message);
      const currentDraft = instance.getDraft();
      if (input.value === instance && currentDraft.prompt === draft.prompt && !currentDraft.attachments.length && !currentDraft.mentionedIds.length) {
        await instance.clearDraft();
      }
    }
    if (!accepted) throw new Error("服务端未确认接收，请重试");
  } catch (error) {
    if (!accepted && !requestController.signal.aborted) {
      let message = error instanceof Error ? error.message : "发送失败，请重试";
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
            scheduledRunId = session.scheduled ? session.runId : undefined;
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

// 失败的回复按它所答的用户消息原样重发；用户消息自身失败时重发它自己。
function retryMessage(item: AgentMessage) {
  if (locked.value || remoteRunning.value || editingId.value !== undefined) return;
  const users = messages.value.slice(0, messages.value.indexOf(item)).filter(message => message.role === "user");
  const source = item.role === "user" ? item : users.findLast(message => message.entryId === item.replyTo) ?? users.at(-1);
  if (source) void sendMessage(source);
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
  commandController?.abort();
}

function beginProjectStop() {
  // 离开项目只停止本页发起的请求，历史记录里的运行状态可能来自另一页。
  const runIds = [...pendingRunIds].filter(id => id !== scheduledRunId);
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
        if (!controller && (!runId || runId !== scheduledRunId)) receiveEvent({ type: "done" });
      }
      else if (wasRunning) remoteRunning.value = true;
      projectStops.value--;
    },
  };
}

async function stopMessage() {
  if (!directory || stopping.value || projectStops.value > 0 || (!controller && !remoteRunning.value)) return;
  const runIds = [...pendingRunIds, ...(runId ? [runId] : [])];
  stopping.value = true;
  queueController?.abort();
  // 已建立的流继续接收子任务结束事件；准备阶段先取消，避免停止后才发出请求。
  if (!connected) abortRequest();
  try {
    await stopAgent(directory, runIds);
    for (const id of runIds) pendingRunIds.delete(id);
    // 停止确认可能先于原流的最终文本和队列落盘事件，不能提前拆掉归并器。
    if ((!runId || runIds.includes(runId)) && !controller && !receivingForwardedStream) receiveEvent({ type: "done" });
  } catch (error) {
    remoteRunning.value = !!runId || pendingRunIds.size > 0;
    ElMessage.error(error instanceof Error ? error.message : "停止生成失败，请重试");
  } finally {
    stopping.value = false;
  }
}

async function uploadAttachments(attachments: AgentAttachment[], directory: string, signal: AbortSignal) {
  if (!attachments.some(item => item.file)) return;
  const files = useWorkspaceFiles(directory);
  const folder = publicWeb.value ? ".agent/chat" : "assets/chat";
  for (const attachment of attachments) {
    if (!attachment.file) continue;
    attachment.mimeType = getReadableFileMimeType(attachment.name, attachment.mimeType) ?? attachment.mimeType;
    const readableExtension = getReadableFileExtension(attachment.name, attachment.mimeType);
    const extension = readableExtension ? `.${readableExtension}` : attachment.name.match(/\.[a-zA-Z0-9]{1,10}$/)?.[0].toLowerCase() ?? "";
    const path = `${folder}/${crypto.randomUUID()}${extension}`;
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
    body = JSON.stringify({
      directory, callId: event.callId,
      error: (error instanceof Error && error.message ? error.message : translate("画布操作失败")).slice(0, 8000),
      unavailable: (error as { code?: string })?.code === "CANVAS_UNAVAILABLE",
      workspaceUnavailable: (error as { code?: string })?.code === "WORKSPACE_UNAVAILABLE",
    });
  }
  const cancelled = signal.aborted;
  if (cancelled) {
    const timedOut = signal.reason?.name === "TimeoutError";
    body = JSON.stringify({ directory, callId: event.callId, error: timedOut ? translate("画布操作超时") : translate("画布操作已取消"), cancelled: !timedOut });
  }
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

async function sendMessage(source?: AgentMessage, command?: { prompt: string; goalStart?: Pick<AgentGoal, "id" | "revision">; preserveDraft: boolean }) {
  const instance = input.value;
  const draft = command?.preserveDraft ? undefined : instance?.getDraft();
  const editing = source && editingId.value === source.id;
  const prompt = (command?.prompt ?? (source && !editing ? source.content : (draft?.prompt ?? ""))).trim();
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
  const model = selectedModelChoice.value;
  if (!directory) return ElMessage.warning("请先打开项目");
  if (!model) return ElMessage.warning(missingModelHint.value);

  const requestController = new AbortController();
  if (!source && !command?.preserveDraft) {
    // 离开页面时请求可能先于 pagehide 中断。发出前只暂存文字，恢复后不自动重发。
    pendingDraft.value = draftKey();
    const text = mentionPlainText(draft?.prompt ?? prompt, mentions);
    try { sessionStorage.setItem(pendingDraft.value, JSON.stringify({ prompt: text, offset: messages.value.length })); }
    catch { /* 临时存储不可用时仍允许发送，确认前保留输入框。 */ }
  }
  // 发出消息前先核对许可、上传附件。此时不建立回复流，不清理输入框，拒绝后仍可修改草稿。
  if (publicWeb.value) {
    const session = props.sessionFile;
    let prepared = false;
    commandController = requestController;
    submitting.value = true;
    try {
      await refreshModelChoices(requestController.signal);
      if (!props.active || props.sessionFile !== session || instance !== input.value) return;
      if (!selectedModelChoice.value) return ElMessage.warning(missingModelHint.value);
      await beforeMemberAction("agent.send", source ? "resend" : "send", directory, requestController.signal);
      if (!props.active || props.sessionFile !== session || instance !== input.value) return;
      await uploadAttachments(attachments, directory, requestController.signal);
      requestController.signal.throwIfAborted();
      if (!props.active || props.sessionFile !== session || instance !== input.value) return;
      prepared = true;
    } catch (error) {
      if (!requestController.signal.aborted) ElMessage.error(error instanceof Error ? error.message : translate("发送失败，请重试"));
      return;
    } finally {
      if (!prepared) pendingDraft.value = undefined;
      commandController = undefined;
      submitting.value = false;
    }
  }
  const requestRunId = crypto.randomUUID();
  const wasRemoteRunning = remoteRunning.value;
  const initialSessionRunId = lastSessionRunId;
  const isSuperseded = () => lastSessionRunId !== initialSessionRunId && lastSessionRunId !== requestRunId;
  const canvasContext = createCanvasContext?.();
  const panelTool = props.initialSession?.parentFile ? undefined : props.panelTool;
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
  const canvasCalls = new Map<string, { controller: AbortController; runIds: string[]; promise: Promise<void> }>();
  let canvasError: Error | undefined;
  const unlistenStop = onAgentStopped(runIds => {
    for (const id of runIds) stoppedRunIds.add(id);
    for (const call of canvasCalls.values()) {
      if (call.runIds.some(id => stoppedRunIds.has(id))) call.controller.abort();
    }
  });
  const finishStats = anonymousData.startAgent();
  try {
    requestController.signal.throwIfAborted();
    if (!publicWeb.value) {
      await uploadAttachments(attachments, directory, requestController.signal);
      await refreshModelChoices(requestController.signal);
    }
    const currentModel = selectedModelChoice.value;
    if (!currentModel) throw new Error(missingModelHint.value);
    if (!isSuperseded()) remoteRunning.value = true;
    pendingRunIds.add(requestRunId);
    const response = await fetch(mentions.some(mention => mention.source.kind === "asset") ? assetUrl("/api/agent") : "/api/agent", {
      method: "POST",
      headers: { "Accept-Language": locale.value, "Content-Type": "application/json", "x-toonflow-workspace": "1" },
      body: JSON.stringify({ prompt, mentions, attachments: attachments.map(({ name, path, mimeType }) => ({ name, path, mimeType })), directory, runId: requestRunId, providerId: currentModel.providerId, modelId: currentModel.modelId, thinkingLevel: reasoningEffort.value || undefined, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, sessionFile: props.sessionFile, resendFrom, goalStart: command?.goalStart,
        canvas: canvasContext ? { id: canvasContext.id, tools: canvasContext.tools } : undefined,
        panelTool: panelTool ? { name: panelTool.name, title: panelTool.title, description: panelTool.description } : undefined }),
      signal: requestController.signal,
    });
    connected = response.ok;
    for await (const event of readAgentEvents(response, requestController.signal)) {
      if (pendingDraft.value && (event.type === "userMessage" || event.type === "accepted")) {
        try { sessionStorage.removeItem(pendingDraft.value); }
        catch { /* 临时存储不可用时仍应继续接收回复。 */ }
        await instance.clearDraft();
        pendingDraft.value = undefined;
      }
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
          void showNotification({ title: brandName.value, body: translate("工具正在等待你的确认") })
            .catch(error => console.warn("系统通知发送失败", error));
        }
      }
      if (toolEvent.type === "tool" && toolEvent.tool.status !== "running") {
        pendingQuestions.delete(`${scope}${toolEvent.tool.id}`);
        if (toolEvent.tool.name === "manageAutomation" && toolEvent.tool.status === "success") emit("automationsChanged");
        if (toolEvent.tool.name === "installMarketPlugin" && toolEvent.tool.status === "success" && toolEvent.tool.result) {
          const result = JSON.parse(toolEvent.tool.result);
          if (result.installed === true) {
            const { type, name } = result;
            notifyPluginChange(type, name, "installed", result.revision);
          }
        }
      }
      if (toolEvent.type === "canvasCall") {
        if (handledCanvasCalls.has(toolEvent.callId)) throw new Error("收到重复的画布调用");
        handledCanvasCalls.add(toolEvent.callId);
        const callId = toolEvent.callId;
        const callController = new AbortController();
        if (canvasRunIds.some(id => stoppedRunIds.has(id))) callController.abort();
        const callSignal = AbortSignal.any([requestController.signal, callController.signal,
          ...(toolEvent.name === "transcribeAudio" ? [] : [AbortSignal.timeout(toolEvent.name === "developPlugin" ? 360000 : 120000)])]);
        const promise = sendCanvasResult(toolEvent, canvasContext, callSignal)
          .catch(error => {
            if (requestController.signal.aborted) return;
            canvasError = error instanceof Error ? error : new Error("画布操作结果回传失败");
            requestController.abort(canvasError);
          })
          .finally(() => canvasCalls.delete(callId));
        canvasCalls.set(callId, { controller: callController, runIds: canvasRunIds, promise });
        continue;
      }
      switch (event.type) {
        case "accepted":
          runId = event.runId;
          remoteRunning.value = true;
          forwarded = true;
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
              if (editing) await instance.restoreEditingDraft();
            }
            accepted = true;
            ownsStream = true;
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
    await Promise.all([...canvasCalls.values()].map(call => call.promise));
    requestController.signal.throwIfAborted();
    if (ownsStream && !forwarded && !isSuperseded()) {
      remoteRunning.value = false;
      clearQueue();
    }
    pendingRunIds.delete(requestRunId);
    if (runId === requestRunId) runId = undefined;
    if (source && !accepted) throw new Error("服务端未确认重发，请重新打开对话后重试");
    finishStats("success");
    emit("sent", mentionPlainText(prompt, mentions) || attachments[0]?.name || "新对话");
    if (accepted && ownsStream && !forwarded && !isSuperseded() && !props.initialSession?.parentFile && !stopping.value && !projectStops.value
      && !requestController.signal.aborted && !stoppedRunIds.has(requestRunId)) {
      messageView.value?.markReply();
      void showNotification({ title: brandName.value, body: translate("Agent 已完成回复") })
        .catch(error => console.warn("系统通知发送失败", error));
    }
  } catch (error) {
    error = canvasError ?? error;
    if ((error as { terminal?: boolean })?.terminal) {
      pendingRunIds.delete(requestRunId);
      if (!isSuperseded() && (!wasRemoteRunning || runId === requestRunId)) {
        remoteRunning.value = false;
        runId = undefined;
        clearQueue();
      }
    }
    const cancelled = !canvasError && requestController.signal.aborted;
    finishStats(cancelled ? "cancelled" : "failed");
    const responseMessage = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
    const message = cancelled || stoppedRunIds.has(requestRunId) ? translate("已停止生成") : responseMessage || (error instanceof Error ? error.message : translate("发送失败，请重试"));
    if ((source && !accepted) || !ownsStream) { userMessage.error = message; ElMessage.error(message); }
    else if (isSuperseded()) {
      reply.error = message;
      reply.streaming = false;
      if (!messages.value.includes(reply)) { userMessage.error = message; ElMessage.error(message); }
    }
    else stream.receive({ type: "error", message });
  } finally {
    for (const call of canvasCalls.values()) call.controller.abort();
    await Promise.all([...canvasCalls.values()].map(call => call.promise));
    unlistenStop();
    // ACT: Bun 的流断开事件可能不触发；主动结束仍在等待的提问，不依赖断开通知。
    for (const callId of pendingQuestions.values()) {
      void fetch("/api/agent/answer", {
        method: "POST", headers: { "Accept-Language": locale.value, "Content-Type": "application/json", "x-toonflow-workspace": "1" },
        body: JSON.stringify({ directory, callId, cancelled: true }), keepalive: true,
      }).catch(() => {});
    }
    if (ownsStream && !forwarded && !isSuperseded()) stream.finish();
    if (!isSuperseded() && stoppedRunIds.has(requestRunId) && (!runId || runId === requestRunId)) {
      remoteRunning.value = false;
      runId = undefined;
      clearQueue();
    }
    if (!isSuperseded()) compacting.value = false;
    pendingDraft.value = undefined;
    busy.value = false;
    controller = undefined;
    connected = false;
  }
}

watch(() => !props.initialSession?.parentFile && props.active && !locked.value && !!input.value && !!createCanvasContext?.()
  && (!(busy.value || remoteRunning.value) || !workspaceStore.pendingAgentMessage?.attachments?.length) ? workspaceStore.pendingAgentMessage : null, async message => {
  const instance = input.value;
  if (!message || !instance || message.directory !== directory) return;
  const filled = await instance.fillPrompt(message.prompt, message.attachments ?? []);
  if (!filled || input.value !== instance || !props.active || workspaceStore.pendingAgentMessage !== message) return;
  workspaceStore.pendingAgentMessage = null;
  void submitMessage();
}, { flush: "post" });

onBeforeUnmount(abortRequest);
</script>

<style lang="scss">
.agentConversation {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  overflow: hidden auto;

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
        padding: 0;
        border: none;
        color: inherit;
        background: transparent;
        font: inherit;
        text-align: start;
        cursor: pointer;
        overflow: hidden;
        line-height: 24px;
        text-overflow: ellipsis;
        white-space: nowrap;

        &:hover, &:focus-visible { color: var(--el-text-color-primary); }
        &[aria-expanded="true"] {
          white-space: pre-wrap;
          overflow-wrap: anywhere;
          user-select: text;
        }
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
