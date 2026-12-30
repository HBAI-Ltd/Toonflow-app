<template>
  <singleAgentDialog
    v-model="visible"
    v-model:model="selectedModel"
    v-model:msgList="msgList"
    :tools="agentTools"
    :adminModels="adminModels"
    :validatePrompt="driver.validatePrompt"
    :systemPrompt="driver.prompt"
    :title="driver.title"
    :placeholder="driver.placeholder">
    <template #tool="{ tool, sessionId }">
      <div v-if="tool.name === driver.submitTool" class="submissionStatus" role="status">
        <el-text :type="tool.status === 'error' ? 'danger' : 'info'">{{ tool.status === 'running' ? '正在检查驱动文件…' : tool.status === 'success' ? '驱动文件格式检查通过，可在右侧预览' : tool.result || '文件提交已中断' }}</el-text>
      </div>
      <div v-else-if="isBrowserTool(tool)" class="browserActivity" :class="{ failedActivity: tool.status === 'error' }" role="status">
        <icon-browser :size="15" aria-hidden="true" />
        <span>浏览器</span>
        <span class="activityState">{{ tool.status === 'running' ? '正在浏览…' : tool.status === 'success' ? '操作完成' : tool.status === 'error' ? '操作失败' : '已中断' }}</span>
      </div>
      <toolMessage v-else :tool="tool" :toolSessionId="sessionId || undefined" @copy="copyText" />
    </template>
    <template #aside="{ sessionId, tools, status, busy }">
      <el-tabs v-model="activePane" class="generationPreview">
        <el-tab-pane v-if="browserEnabled" label="浏览器" name="browser">
          <div class="browserPreview">
            <template v-if="tools.some(isBrowserTool)">
              <div class="previewNotice"><icon-info-circle :size="16" aria-hidden="true" /><span>{{ browserHint(tools, status, busy) }}</span></div>
              <browserPanel :apiBase="adminPath" :tools="tools.filter(isBrowserTool)" :toolSessionId="sessionId || undefined" :active="visible && activePane === 'browser'" :live="true" :interactive="canOperateBrowser(tools, status, busy)" />
            </template>
            <div v-else class="previewEmpty">
              <icon-browser :size="36" stroke="1.5" aria-hidden="true" />
              <p>{{ driver.documentHint }}</p>
              <span>需要登录时，可暂停后手动操作。</span>
            </div>
          </div>
        </el-tab-pane>
        <el-tab-pane label="驱动文件" name="source">
          <template #label><span class="previewTab">驱动文件<span v-if="generatedSource" class="fileReadyDot" aria-label="文件已生成" /></span></template>
          <div v-if="currentSource.trim()" class="sourcePreview">
            <div class="sourceHeader">
              <strong dir="ltr">{{ fileName }}</strong>
              <el-tag v-if="generatedSource" type="success" size="small">格式检查通过</el-tag>
              <el-tag v-else type="info" size="small">当前代码</el-tag>
            </div>
            <el-input class="generatedSource" :modelValue="currentSource" type="textarea" readonly resize="none" dir="ltr" :spellcheck="false" aria-label="驱动代码预览" />
            <el-text type="info" size="small">{{ generatedSource ? driver.checkedHint : '安装窗口里现有的代码，可以让助手在它的基础上修改。' }}</el-text>
          </div>
          <div v-else class="previewEmpty">
            <icon-file-code :size="36" stroke="1.5" aria-hidden="true" />
            <strong>等待生成驱动文件</strong>
            <p>生成后可在这里查看源码，再使用或下载文件。</p>
          </div>
        </el-tab-pane>
      </el-tabs>
    </template>
    <template #footer="{ busy }">
      <div class="generationActions">
        <el-button :disabled="busy || !generatedSource" :loading="downloading" :icon="IconDownload" @click="downloadSource">下载 .ts 文件</el-button>
        <el-button type="primary" :disabled="busy || !generatedSource" :icon="IconFileCode" @click="useSource">使用此代码</el-button>
      </div>
    </template>
  </singleAgentDialog>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { computed, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { IconBrowser, IconDownload, IconFileCode, IconInfoCircle } from "@tabler/icons-vue";
import type { ToolCall } from "@toonflow/tools-scaffold/runtime";
import type { SingleAgentStatus } from "@toonflow/contracts/singleAgent/types";
import browserPanel from "@toonflow/tool-browser/panel";
import { isBrowserTool } from "@toonflow/tool-browser/client";
import singleAgentDialog, { type SingleAgentTool } from "@/components/singleAgentDialog.vue";
import type { AgentMessage } from "@/components/agent/types";
import toolMessage from "@/components/agent/toolMessage.vue";
import { adminPath } from "@/lib/http";
import type { ResolvedAiModel } from "@/stores/settings";
import saveFile from "@/lib/saveFile";
import { writeClipboardText } from "@/lib/clipboard";

// source 是打开助手时安装窗口里已有的代码：有的话助手在它的基础上修改。
const props = defineProps<{
  source?: string;
  askUserEnabled: boolean;
  browserEnabled: boolean;
  adminModels?: ResolvedAiModel[];
  driver: {
    title: string;
    placeholder: string;
    welcome: string;
    prompt: string;
    suffix: string;
    readTool: string;
    submitTool: string;
    documentHint: string;
    checkedHint: string;
    validatePrompt?(prompt: string): void;
    validate(source: string, signal: AbortSignal): Promise<unknown>;
  };
}>();
const visible = defineModel<boolean>({ default: false });
const emit = defineEmits<{ generated: [source: string] }>();
const selectedModel = ref("");
const msgList = ref<AgentMessage[]>([]);
const activePane = ref("browser");
const generatedSource = ref("");
const initialSource = ref("");
const downloading = ref(false);
const currentSource = computed(() => generatedSource.value || initialSource.value);
// 文件名取驱动自己的名称；只用来显示和下载，安装时以驱动导出的名称为准。
const fileName = computed(() => {
  const name = /\bname\s*:\s*["']([a-z][a-zA-Z0-9]*)["']/.exec(currentSource.value)?.[1] ?? "driver";
  return name + props.driver.suffix;
});

const readSourceTool: SingleAgentTool = {
  name: props.driver.readTool,
  label: "读取驱动代码",
  description: "只读获取当前驱动的完整 TypeScript 源码。每次修改前调用。优先返回本次对话最新通过检查的代码，否则返回打开助手时安装窗口里的代码。不读取配置，不写入文件，不调用外部接口。",
  parameters: { type: "object", properties: {}, additionalProperties: false },
  execute(_id, _args, signal) {
    signal.throwIfAborted();
    const source = currentSource.value;
    if (!source.trim()) throw new Error("尚无可读取的驱动代码");
    return { content: [{ type: "text", text: JSON.stringify({ source }) }], details: { fileName: fileName.value } };
  },
};

const submitTool: SingleAgentTool = {
  name: props.driver.submitTool,
  label: "检查驱动文件",
  description: "提交已根据真实接口资料写好的完整驱动 TypeScript 源码，静态检查语法、默认导出和引用，并显示文件预览。不会执行代码、安装驱动或调用外部接口。检查不通过时按返回的原因修正后重新提交。",
  parameters: { type: "object", properties: { source: { type: "string", description: "完整的 TypeScript 源码，不含 Markdown 代码围栏。" } }, required: ["source"], additionalProperties: false },
  async execute(_id, args, signal) {
    const source = args.source;
    if (typeof source !== "string" || !source.trim()) throw new Error("请提交完整的驱动源码");
    await props.driver.validate(source, signal);
    signal.throwIfAborted();
    generatedSource.value = source;
    activePane.value = "source";
    const result = { fileName: fileName.value, message: "驱动文件已通过格式检查并显示预览，尚未安装或验证实际接口。简短告知可使用此代码或下载文件后结束本次回复，不再询问或引导下一步。" };
    return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
  },
};
const agentTools = ref<SingleAgentTool[]>([]);

watch(visible, value => {
  if (!value) return;
  initialSource.value = props.source ?? "";
  generatedSource.value = "";
  const content = props.adminModels?.length === 0 ? translate("请先在后台的文本供应商中配置文本模型，再打开助手。") : props.driver.welcome;
  msgList.value = [{ id: crypto.randomUUID(), role: "assistant", content }];
  activePane.value = initialSource.value.trim() || !props.browserEnabled ? "source" : "browser";
  agentTools.value = [...(props.browserEnabled ? ["browser"] : []), ...(props.askUserEnabled ? ["askUser"] : []), readSourceTool, submitTool];
}, { immediate: true });

function canOperateBrowser(tools: ToolCall[], status: SingleAgentStatus, busy: boolean) {
  return !busy || status === "paused" || (tools.some(tool => tool.name === "askUser" && tool.status === "running" && tool.question?.callId) && !tools.some(tool => tool.name !== "askUser" && tool.status === "running"));
}

function browserHint(tools: ToolCall[], status: SingleAgentStatus, busy: boolean) {
  if (status === "paused") return translate("已暂停，可点击画面或放大后登录。操作完成后点击继续。");
  if (status === "pausing" && !canOperateBrowser(tools, status, busy)) return translate("正在等待当前操作结束，暂停后即可人工操作。");
  return canOperateBrowser(tools, status, busy) ? translate("可直接点击画面或放大操作，完成后在左侧继续对话。") : translate("助手正在浏览。需要登录或人工操作时，先点击暂停。");
}

function useSource() {
  if (!generatedSource.value) return;
  emit("generated", generatedSource.value);
  visible.value = false;
}

async function downloadSource() {
  if (!generatedSource.value || downloading.value) return;
  downloading.value = true;
  try { await saveFile(new Blob([generatedSource.value], { type: "text/plain;charset=utf-8" }), fileName.value); }
  catch (error) { ElMessage.error(error instanceof Error ? error.message : translate("下载文件失败")); }
  finally { downloading.value = false; }
}

async function copyText(value: string) {
  try { await writeClipboardText(value); }
  catch { ElMessage.error(translate("复制失败")); }
}
</script>

<style lang="scss" scoped>
.submissionStatus { margin-bottom: 12px; overflow-wrap: anywhere; }
.browserActivity {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 8px 0;
  color: var(--el-text-color-secondary);
  font-size: 12px;
  &.failedActivity { color: var(--el-color-danger); }
}
.generationPreview {
  display: flex;
  height: 100%;
  min-height: 0;
  flex-direction: column;
  overflow: hidden;

  :deep(.el-tabs__header) { flex-shrink: 0; }
  :deep(.el-tabs__content) { flex: 1; min-height: 0; overflow: auto; }
  :deep(.el-tab-pane) { height: 100%; }

  .previewTab {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    .fileReadyDot { width: 6px; height: 6px; border-radius: 50%; background: var(--el-color-success); }
  }
  .previewEmpty {
    display: flex;
    height: 100%;
    min-height: 240px;
    align-items: center;
    justify-content: center;
    flex-direction: column;
    padding: 24px;
    color: var(--el-text-color-placeholder);
    text-align: center;
    line-height: 1.7;
    > svg { margin-bottom: 16px; }
    strong { color: var(--el-text-color-regular); font-size: 14px; font-weight: 500; }
    p { max-width: 280px; margin: 8px 0; color: var(--el-text-color-secondary); font-size: 13px; }
    > span { font-size: 12px; }
  }
  .browserPreview {
    display: flex;
    height: 100%;
    min-height: 0;
    flex-direction: column;
    gap: 12px;
    .previewNotice {
      display: flex;
      flex-shrink: 0;
      align-items: flex-start;
      gap: 8px;
      color: var(--el-text-color-secondary);
      font-size: 12px;
      line-height: 1.7;
      > svg { flex-shrink: 0; margin-top: 2px; }
    }
    :deep(.browserPanel) { width: 100%; flex-shrink: 0; }
    :deep(.browserPanelScreen:not(.expandedScreen)) { max-height: none; }
  }
  .sourcePreview {
    display: flex;
    height: 100%;
    min-height: 0;
    flex-direction: column;
    gap: 12px;

    .sourceHeader { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; overflow-wrap: anywhere; }
    .generatedSource {
      flex: 1;
      min-height: 140px;
      :deep(.el-textarea__inner) { height: 100%; padding: 14px; font-family: Consolas, "Cascadia Code", monospace; font-size: 12px; line-height: 1.7; tab-size: 2; }
    }
  }
}
.generationActions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  .el-button { margin: 0; }
  @media (max-width: 480px) {
    .el-button { flex: 1; padding-inline: 8px; }
  }
}
</style>
