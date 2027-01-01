<template>
  <aside class="detectionChat" aria-label="AI 检测助手" data-theme-part="agent">
    <header class="chatHeader">
      <h3><icon-sparkles :size="17" aria-hidden="true" />AI 检测助手</h3>
    </header>

    <div ref="history" class="chatHistory" role="log" aria-label="检测对话与结果" tabindex="0"
      @scroll="trackScroll" @toggle.capture="revealContents">
      <template v-for="(message, index) in messages" :key="index">
        <article class="chatMessage" :class="{ fromUser: message.role === 'user', isError: message.role === 'error' }"
          :aria-label="message.role === 'user' ? '我的指令' : message.role === 'error' ? '检测错误' : '助手回复'">
          <icon-alert-circle v-if="message.role === 'error'" :size="16" aria-hidden="true" />
          <span>{{ message.text }}</span>
        </article>
        <template v-if="canvas && message.preview && index >= latestPreview">
          <canvasContents :canvas="canvas" :view="message.preview === 'summary' ? undefined : message.preview" />
          <slot v-if="index === latestPreview" />
        </template>
      </template>
      <p v-if="assisting" class="pending" role="status">正在分析画布和检测脚本…</p>
    </div>

    <div class="composer" data-theme-part="composer">
      <el-input v-model="draft" type="textarea" resize="none" :autosize="{ minRows: 2, maxRows: 4 }" :maxlength="1200"
        aria-label="画布检测指令" placeholder="描述遗漏的内容，或询问画布细节" :disabled="disabled || confirming" @keydown="handleKey" />
      <div class="composerActions">
        <modelPopover v-model="modelKey" v-model:reasoningEffort="reasoningEffort" :choices="apiChoices" :disabled="locked" />
        <el-button class="sendButton" type="primary" circle :aria-label="sendLabel" :title="sendLabel"
          :disabled="locked || !model" :loading="assisting" @click="send">
          <icon-arrow-up v-if="!assisting" :size="16" aria-hidden="true" />
        </el-button>
      </div>
      <p v-if="apiChoices && !apiChoices.length" class="modelHint" role="status">请在设置中启用支持 API 调用的文本模型。</p>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { ElMessageBox } from "element-plus";
import type { DetectionInstruction, ImportCanvas } from "@toonflow/contracts/canvasImport";
import { IconAlertCircle, IconArrowUp, IconSparkles } from "@tabler/icons-vue";
import { getNodeModelLabel } from "@toonflow/node-shared/groupNodeModels";
import { useNodeModelSelection } from "@toonflow/nodes-scaffold/nodeAi";
import modelPopover from "@/components/modelPopover.vue";
import { modelChoices } from "@/stores/settings";
import canvasContents from "./canvasContents.vue";
import type { DetectionMessage } from "./useCanvasImport";

const props = defineProps<{
  messages: DetectionMessage[];
  busy: boolean;
  assisting: boolean;
  disabled: boolean;
  canvas?: ImportCanvas;
}>();
const emit = defineEmits<{ send: [request: DetectionInstruction] }>();
// 同一版画布的追问共用一份内容。重跑脚本后，旧回复只保留当时的统计。
const latestPreview = computed(() => props.messages.findLastIndex(message => message.updatedCanvas));
// 只有需要排除命令行模型时才传独立列表，其他情况下沿用主对话的刷新和登录引导。
const apiChoices = computed(() => {
  const models = modelChoices.value.filter(item => !("protocol" in item) || item.protocol !== "cli");
  return models.length === modelChoices.value.length ? undefined : models;
});
const modelKey = ref("");
const reasoningEffort = ref("");
const model = useNodeModelSelection(() => apiChoices.value ?? modelChoices.value, modelKey);
const draft = ref("");
const sendLabel = computed(() => draft.value.trim() ? "发送" : props.canvas ? "重新生成检测脚本" : "AI 检测画布");
const history = ref<HTMLElement>();
const confirming = ref(false);
const locked = computed(() => props.disabled || props.busy || confirming.value);
let confirmed = false;
let following = true;
const lifetime = new AbortController();
onBeforeUnmount(() => lifetime.abort());
watch(modelKey, () => { confirmed = false; }, { flush: "sync" });

function trackScroll() {
  const list = history.value;
  following = !list || list.scrollHeight - list.scrollTop - list.clientHeight < 48;
}

function revealContents(event: Event) {
  const list = history.value;
  const section = event.target;
  if (!list || !(section instanceof HTMLDetailsElement) || !section.open) return;
  if (!following && !section.contains(document.activeElement)) return;
  // 只滚动对话区，窄窗口下保留上方浏览器的位置。
  const frame = list.getBoundingClientRect();
  const bounds = section.getBoundingClientRect();
  if (bounds.bottom > frame.bottom || bounds.top < frame.top) list.scrollTop += bounds.top - frame.top - 8;
}

watch([() => props.messages.length, () => props.canvas, () => props.busy], () => {
  const list = history.value;
  if (list && following) list.scrollTop = list.scrollHeight;
}, { flush: "post" });

function handleKey(event: Event | KeyboardEvent) {
  if (!(event instanceof KeyboardEvent) || event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  if (!event.repeat && draft.value.trim()) void send();
}

async function send() {
  const selected = model.value;
  if (locked.value || !selected) return;
  const preferSaved = !draft.value.trim() && !props.canvas;
  const instruction = draft.value.trim() || (props.canvas ? "重新生成检测脚本" : "检测当前画布");
  if (!confirmed) {
    confirming.value = true;
    try {
      await ElMessageBox.confirm(
        `将向 ${getNodeModelLabel(selected)} 发送你的消息、画布结构统计和当前页面下该模型最近 6 轮对话。画布原文、素材和截图不会自动发送。每次调用可能产生费用。`,
        "使用 AI 检测助手", { confirmButtonText: "确认发送", cancelButtonText: "取消" },
      );
    } catch { return; }
    finally { confirming.value = false; }
    if (lifetime.signal.aborted || locked.value || model.value?.value !== selected.value) return;
    confirmed = true;
  }
  following = true;
  draft.value = "";
  const thinkingLevel = selected.reasoningLevels.find(level => level === reasoningEffort.value);
  emit("send", { providerId: selected.providerId, modelId: selected.modelId, thinkingLevel, instruction, preferSaved, hasPreview: !!props.canvas });
}
</script>

<style scoped lang="scss">
.detectionChat {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  box-sizing: border-box;
  overflow: hidden;
  border: 1px solid var(--el-border-color-light);
  border-radius: var(--ui-radius-large);
  background: var(--el-bg-color);
  color: var(--el-text-color-primary);

  .chatHeader {
    padding: 14px;
    border-bottom: 1px solid var(--el-border-color-lighter);
    h3 {
      display: flex;
      align-items: center;
      gap: 7px;
      margin: 0;
      font-size: 14px;
      line-height: 1.5;
      font-weight: 600;
      svg { color: var(--el-color-primary); }
    }
  }

  .chatHistory {
    flex: 1;
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
    padding: 14px;
    font-size: 13px;
    line-height: 1.65;
    overflow-wrap: anywhere;
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
    .chatMessage {
      display: flex;
      align-items: flex-start;
      gap: 6px;
      width: fit-content;
      max-width: 100%;
      margin-bottom: 12px;
      white-space: pre-wrap;
      user-select: text;
      &.fromUser {
        box-sizing: border-box;
        max-width: 90%;
        margin-inline-start: auto;
        padding: 8px 12px;
        border-radius: var(--ui-radius-large);
        background: var(--el-color-primary-light-9);
      }
      &.isError {
        color: var(--el-color-danger);
        svg { flex: none; margin-top: 3px; }
      }
    }
    .pending { margin: 0 0 12px; color: var(--el-text-color-secondary); }
  }

  .composer {
    margin: 0 12px 12px;
    padding: 10px;
    border-radius: var(--ui-radius-large);
    border: 1px solid var(--el-border-color);
    &:focus-within { border-color: var(--el-color-primary); }
    :deep(.el-textarea__inner) { padding: 0; background: transparent; box-shadow: none; }
    .composerActions {
      display: flex;
      align-items: center;
      gap: 6px;
      margin-top: 8px;
      color: var(--el-text-color-secondary);
      font-size: 12px;
      .modelPopover { flex: 1; min-width: 0; margin-inline-start: -6px; }
      .sendButton { flex: none; }
    }
    .modelHint { margin: 6px 0 0; font-size: 12px; color: var(--el-text-color-regular); }
  }

  @media (pointer: coarse) {
    .composer .composerActions {
      :deep(.modelButton) { min-height: 44px; }
      .sendButton { width: 44px; height: 44px; }
    }
    .composer :deep(.el-textarea__inner) { font-size: 16px; }
  }
}
</style>
