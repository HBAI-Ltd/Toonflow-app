<template>
  <component v-if="panelTool && panelImages && panelCall && tool.status === 'running' && tool.question && !rendererError && closedPanelCall !== tool.question.callId"
    :is="panelTool.component" :key="tool.question.callId" :callId="tool.question.callId" :prompt="tool.question.question"
    :images="panelImages" :claim="panelCall.claim" :answer="panelCall.answer" />
  <!-- 工具组件未声明 copy 事件时，@copy 会落到根元素的原生复制事件上，只转发字符串。 -->
  <component v-else-if="renderer" :is="renderer" :tool="tool" :directory="directory" :toolSessionId="toolSessionId" @copy="typeof $event === 'string' && emit('copy', $event)" />
  <el-text v-if="rendererError" type="danger">工具界面加载失败，请停止后重试：{{ rendererError }}</el-text>
  <chat-reasoning v-model:collapsed="collapsed" class="messageReasoning toolCall" expandIconPlacement="left">
    <template #expandIcon><component :is="collapsed ? IconChevronRight : IconChevronDown" :size="14" aria-hidden="true" /></template>
    <template #header>
      <span class="toolHeader" :data-status="tool.status">
        <icon-tool :size="14" />
        <span v-if="panelTool" class="toolName">{{ panelTool.title }}</span>
        <span v-else-if="tool.name === 'manageAutomation'" class="toolName">自动化任务</span>
        <span v-else class="toolName">{{ tool.name === "installMarketPlugin" ? "安装插件" : renderer ? "操作工具" : tool.name || "工具调用" }}</span>
        <span class="toolState">{{ tool.name === 'subAgent' && tool.status === 'success' ? '调用已返回' : toolStatusLabels[tool.status] }}</span>
      </span>
    </template>
    <div v-if="!collapsed" class="toolDetails">
      <template v-for="(data, index) in [args, result]" :key="index">
        <template v-if="data">
          <span class="toolLabel">
            {{ index === 0 ? "参数" : "结果" }}
            <el-button v-if="!data.markdown" text size="small" :icon="IconCopy" :aria-label="index === 0 ? '复制工具参数' : '复制工具结果'" @click="emit('copy', data.content)" />
          </span>
          <messageMarkdown v-if="data.markdown" class="toolData" :class="{ toolError: index === 1 && tool.status === 'error' }" :content="data.markdown" :directory="directory" :codeOptions="toolCodeOptions" />
          <pre v-else class="toolData toolPlain" :class="{ toolError: index === 1 && tool.status === 'error' }" tabindex="0" :aria-label="index === 0 ? '工具参数' : '工具结果'">{{ data.content }}</pre>
        </template>
      </template>
    </div>
  </chat-reasoning>
</template>

<script setup lang="ts">
import { computed, getCurrentScope, onErrorCaptured, ref, shallowRef, watch, type Component } from "vue";
import { toolViews } from "./toolViews";
import { getCachedToolComponent, loadToolComponent, setToolHostMarkdown } from "@toonflow/tools-scaffold/client";
import { createPluginDB } from "@/lib/pluginDB";
import http, { adminPath } from "@/lib/http";
import { IconChevronDown, IconChevronRight, IconCopy, IconTool } from "@tabler/icons-vue";
import chatReasoning from "@tdesign-vue-next/chat/es/chat-reasoning";
import type { AgentToolCall } from "@toonflow/contracts/agent/types";
import type { PanelConversationTool, PanelReplyImage, PanelToolProps } from "@toonflow/panel-scaffold/runtime";
import messageMarkdown from "@/components/messageMarkdown.vue";
import marketInstallApproval from "./marketInstallApproval.vue";

// 工具插件卡片通过 toonflow:markdown 复用宿主 Markdown 渲染（含工作区图片解析）。
setToolHostMarkdown(messageMarkdown);

const { tool, directory, toolSessionId, panelTool, panelImages } = defineProps<{
  tool: AgentToolCall; directory?: string; toolSessionId?: string; panelTool?: PanelConversationTool; panelImages?: PanelReplyImage[];
}>();
const emit = defineEmits<{ copy: [content: string] }>();
const renderer = shallowRef<Component>();
const rendererError = ref("");
const scope = getCurrentScope()!;
const closedPanelCall = ref("");
const panelCall = shallowRef<Pick<PanelToolProps, "claim" | "answer">>();

// 提交前必须是当前可见会话。领取后的任务可在卡片卸载后向原目录的原提问回传结果。
watch([() => tool.question?.callId, () => directory, () => panelTool?.name], ([callId, target, name]) => {
  panelCall.value = undefined;
  if (!callId || !target || !name) return;
  let pending = false;
  let claimed = false;
  let answered = false;
  const submit = async (data: { claim: true } | { answer: string }) => {
    if (pending || answered || (claimed && "claim" in data)) throw new Error("请勿重复提交面板操作");
    if (!claimed && (!scope.active || !panelImages || closedPanelCall.value === callId || directory !== target || tool.name !== name
      || tool.status !== "running" || tool.question?.callId !== callId)) throw new Error("当前面板提问已失效");
    pending = true;
    try {
      const result = await http<{ claimed?: boolean }>({ method: "POST", url: "/api/agent/answer", data: { directory: target, callId, ...data } });
      if ("claim" in data) {
        if (result?.claimed !== true) throw new Error("未能确认面板操作，请勿继续执行");
        claimed = true;
      } else {
        answered = true;
        closedPanelCall.value = callId;
      }
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (status === 404 || status === 409) closedPanelCall.value = callId;
      throw error;
    } finally {
      pending = false;
    }
  };
  panelCall.value = { claim: () => submit({ claim: true }), answer: answer => submit({ answer }) };
}, { immediate: true });

watch(() => [tool.name, tool.question?.callId, toolViews.value, panelTool?.name] as const, async ([name, , views], previous, onCleanup) => {
  let active = true;
  onCleanup(() => { active = false; });
  rendererError.value = "";
  if (panelTool) { renderer.value = undefined; return; }
  if (name === "installMarketPlugin" && !toolSessionId) {
    renderer.value = marketInstallApproval;
    return;
  }
  if (["subAgent", "exit_plan_mode", "getGoal", "updateGoal", "manageAutomation"].includes(name)) { renderer.value = undefined; return; }
  if (!views.enabled) { renderer.value = undefined; return; }
  if (name !== previous?.[0] || views !== previous?.[2]) renderer.value = getCachedToolComponent(name);
  const initialRenderer = renderer.value;
  try {
    const component = await loadToolComponent(name, packageName => createPluginDB("tool", packageName), adminPath);
    if (active && (!rendererError.value || component !== initialRenderer)) {
      renderer.value = component;
      rendererError.value = "";
      if (!component && tool.status === "running" && tool.question?.callId) rendererError.value = "该工具未提供可用的交互组件";
    }
  } catch (error) {
    if (active) {
      renderer.value = undefined;
      rendererError.value = error instanceof Error ? error.message : String(error);
    }
  }
}, { immediate: true });
onErrorCaptured(error => {
  if (!renderer.value && !panelTool) return;
  renderer.value = undefined;
  rendererError.value = error.message;
  return false;
});
const collapsed = defineModel<boolean>("collapsed", { default: true });
const toolStatusLabels = { running: "调用中…", success: "已完成", error: "调用失败", interrupted: "已中断" };
const toolCodeOptions = { maxHeight: 240, lineNumbers: false };
const args = computed(() => formatToolData(tool.args));
const result = computed(() => formatToolData(tool.result));

function formatToolData(value: unknown) {
  if (value === undefined) return;
  try {
    const content = JSON.stringify(typeof value === "string" ? JSON.parse(value) : value, null, 2) ?? "";
    // ACT: 超过 16K 字符只渲染完整文本，限制高亮与 token DOM 开销；更大数据量可改为虚拟行。
    return { content, markdown: content.length <= 16_384 ? `~~~json\n${content}\n~~~` : undefined };
  } catch {
    return { content: String(value), markdown: undefined };
  }
}
</script>

<style scoped lang="scss">
.toolCall {
  min-width: 0;
  :deep(.t-collapse-panel__icon) { color: var(--el-text-color-secondary); }

  .toolHeader {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    color: var(--el-text-color-secondary);

    .toolName {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .toolState {
      flex-shrink: 0;
      font-size: 12px;
    }

    &[data-status="error"] .toolState { color: var(--el-color-danger); }
  }

  .toolDetails {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    font-size: 12px;

    .toolLabel {
      display: flex;
      align-items: center;
      justify-content: space-between;
      color: var(--el-text-color-secondary);
    }

    .toolData {
      margin: 0 0 6px;
      font-size: 12px;
      line-height: 1.5;

      :deep([data-stream-markdown="code-block"]) {
        margin: 0;
        border-radius: var(--ui-radius);
      }

      :deep([data-stream-markdown="code-block-content"]) {
        overscroll-behavior: contain;
        pre {
          white-space: pre;
          overflow-wrap: normal;
        }
      }

      &.toolError :deep([data-stream-markdown="code-block"]) { border-color: var(--el-color-danger-light-5); }

      &.toolPlain {
        min-width: 0;
        max-width: 100%;
        max-height: 240px;
        padding: 12px;
        overflow: auto;
        overscroll-behavior: contain;
        white-space: pre;
        overflow-wrap: normal;
        font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
        color: var(--el-text-color-primary);
        background: var(--el-fill-color-light);
        border: 1px solid var(--el-border-color-lighter);
        border-radius: var(--ui-radius);

        &.toolError { border-color: var(--el-color-danger-light-5); }
      }
    }
  }
}
</style>
