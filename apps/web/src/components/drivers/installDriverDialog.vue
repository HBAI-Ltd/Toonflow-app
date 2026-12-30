<template>
  <el-dialog
    v-if="!askingFirst"
    v-model="visible"
    class="installDriverDialog"
    :title="editing ? t`修改驱动 ${editing.name}` : translate('安装驱动')"
    width="min(760px, calc(100vw - 32px))"
    alignCenter
    appendToBody
    destroyOnClose
    :closeOnClickModal="false"
    :closeOnPressEscape="!saving"
    :showClose="!saving">
    <!-- 内容多（粘贴了代码、展开了提示词）时在这里面滚动，底部的按钮和报错一直看得到。 -->
    <el-scrollbar class="installDriverBody" maxHeight="min(540px, calc(100dvh - 230px))">
      <el-form class="importForm" labelPosition="top" :disabled="saving" @submit.prevent>
        <el-form-item v-if="!editing" class="methodField" label="添加方式">
          <el-segmented v-model="activeTab" :options="addMethods" block ariaLabel="添加方式">
            <template #default="{ item }">
              <span class="methodOption">
                <component :is="item.icon" :size="16" aria-hidden="true" />
                {{ item.label }}
              </span>
            </template>
          </el-segmented>
        </el-form-item>
        <el-form-item v-if="activeTab === 'file'" class="sourceField" label="驱动文件">
          <div class="fileImport">
            <div class="fileSource">
              <input ref="fileInput" type="file" accept=".ts" hidden :disabled="saving" @change="readSourceFile" />
              <el-input :modelValue="fileName" :prefixIcon="IconFileCode" placeholder="尚未选择文件" readonly aria-label="已选择的驱动文件" />
              <el-button :icon="IconFolderOpen" @click="fileInput?.click()">选择文件</el-button>
            </div>
            <el-text class="fieldHint" type="info" size="small">支持 .ts 文件，最大 20 MB。</el-text>
          </div>
        </el-form-item>
        <el-form-item v-else class="sourceField" label="驱动代码">
          <el-input v-model="code" class="sourceInput" type="textarea" dir="ltr" :rows="10" resize="none" :spellcheck="false" aria-label="驱动代码" />
        </el-form-item>
      </el-form>
      <section class="driverTips" aria-label="使用 AI 生成驱动">
        <h4>{{ source.trim() ? translate("修改驱动代码") : translate("还没有驱动文件？") }}</h4>
        <p>{{ aiAvailable && assistant ? assistant.description : "把提示词发给 AI，按它的引导生成驱动代码，再粘贴到这里安装。" }}</p>
        <div class="assistantActions">
          <el-button v-if="aiAvailable && assistant" type="primary" :icon="IconSparkles" :loading="openingAgent" :disabled="!assistant.ready || saving" @click="openAgent">{{ source.trim() ? "AI 修改驱动" : "AI 生成驱动" }}</el-button>
          <el-button :icon="IconCopy" @click="copyPrompt">复制提示词给其他 AI</el-button>
        </div>
        <el-text v-if="aiAvailable && assistant && !assistant.ready" class="fieldHint" type="info" size="small">请先在文本模型设置中配置模型。</el-text>
        <details class="promptDetails" :open="promptExpanded" @toggle="promptExpanded = ($event.target as HTMLDetailsElement).open">
          <summary>查看完整提示词</summary>
          <el-input v-if="promptExpanded" :modelValue="prompt" type="textarea" :rows="10" resize="none" readonly aria-label="驱动开发提示词" />
        </details>
      </section>
    </el-scrollbar>
    <el-alert v-if="formError" class="formError" :title="formError" type="error" :closable="false" showIcon />
    <template #footer>
      <el-button :disabled="saving" @click="visible = false">取消</el-button>
      <el-button class="installSubmit" type="primary" :loading="saving" :disabled="!source.trim() || source === editing?.source" @click="install">{{ editing ? translate("更新驱动") : translate("安装") }}</el-button>
    </template>
  </el-dialog>
  <component v-if="assistant && agentOptions && agentVisible" :is="assistant.dialog" v-model="agentVisible" v-bind="agentOptions" :source="source" @generated="useGeneratedSource" />
</template>

<script setup lang="ts" generic="State">
import { t, translate } from "@toonflow/i18n/vue";
import { computed, onBeforeUnmount, ref, shallowRef, watch, type Component } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconCode, IconCopy, IconFileCode, IconFolderOpen, IconSparkles } from "@tabler/icons-vue";
import { writeClipboardText } from "@/lib/clipboard";

// 驱动提示词、安装接口和可选的生成助手由使用方提供，窗口只处理文件选择、预览和确认。
const { aiAvailable, assistant, startWithAssistant, editing, install: request, prompt } = defineProps<{
  aiAvailable: boolean;
  startWithAssistant?: boolean;
  editing?: { name: string; source: string };
  assistant?: { ready: boolean; description: string; dialog: Component; prepare(signal: AbortSignal): Promise<Record<string, unknown>> };
  install(source: string, force: boolean): Promise<State>;
  prompt: string;
}>();
const emit = defineEmits<{ installed: [state: State] }>();
const visible = defineModel<boolean>({ default: false });
const activeTab = ref<"file" | "code">("file");
const addMethods = [
  { get label() { return translate("文件导入"); }, value: "file", icon: IconFileCode },
  { get label() { return translate("粘贴代码"); }, value: "code", icon: IconCode },
];
const code = ref("");
const fileSource = ref("");
const fileName = ref("");
const fileInput = ref<HTMLInputElement>();
const saving = ref(false);
const formError = ref("");
const promptExpanded = ref(false);
const openingAgent = ref(false);
const askingFirst = ref(false);
const agentVisible = ref(false);
const agentOptions = shallowRef<Record<string, unknown>>();
let agentOpening: AbortController | undefined;
const source = computed(() => activeTab.value === "file" ? fileSource.value : code.value);
const message = (cause: unknown, fallback: string) => cause instanceof Error && cause.message ? cause.message : translate(fallback);

watch(activeTab, () => { formError.value = ""; });
watch(agentVisible, open => {
  // 从引导直接进入对话时，取消就回到引导。只有采用草稿才进入安装确认。
  if (!open && askingFirst.value) visible.value = false;
});
watch(visible, value => {
  agentOpening?.abort();
  agentOpening = undefined;
  openingAgent.value = false;
  if (!value) { askingFirst.value = false; agentVisible.value = false; agentOptions.value = undefined; return; }
  activeTab.value = editing ? "code" : "file";
  promptExpanded.value = false;
  code.value = editing?.source ?? "";
  fileSource.value = fileName.value = formError.value = "";
  askingFirst.value = !!(startWithAssistant && !editing && aiAvailable && assistant?.ready);
  if (askingFirst.value) void openAgent();
}, { immediate: true });
onBeforeUnmount(() => agentOpening?.abort());

async function readSourceFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  formError.value = "";
  try {
    if (!/\.ts$/i.test(file.name) || file.size > 20 * 1024 * 1024) throw new Error(translate("请选择不超过 20 MB 的 .ts 文件"));
    fileSource.value = await file.text();
    fileName.value = file.name;
  } catch (cause) {
    fileSource.value = fileName.value = "";
    formError.value = message(cause, "读取文件失败");
  }
}

async function openAgent() {
  if (openingAgent.value || saving.value || !aiAvailable || !assistant?.ready) return;
  openingAgent.value = true;
  formError.value = "";
  const controller = new AbortController();
  agentOpening = controller;
  try {
    const options = await assistant.prepare(controller.signal);
    if (controller.signal.aborted || !visible.value) return;
    agentOptions.value = options;
    agentVisible.value = true;
  } catch (cause) {
    if (controller.signal.aborted) return;
    formError.value = message(cause, "打开生成助手失败");
    if (askingFirst.value) {
      ElMessage.error(formError.value);
      visible.value = false;
    }
  } finally { if (agentOpening === controller) { agentOpening = undefined; openingAgent.value = false; } }
}

function useGeneratedSource(generated: string) {
  askingFirst.value = false;
  activeTab.value = "code";
  code.value = generated;
  formError.value = "";
}

async function install() {
  if (saving.value || !source.value.trim()) return;
  saving.value = true;
  formError.value = "";
  try {
    let next: State;
    try { next = await request(source.value, false); }
    catch (cause) {
      if ((cause as { status?: number }).status !== 409) throw cause;
      // 已有同名的外部驱动：确认后才覆盖。
      await ElMessageBox.confirm(translate("已经安装了同名的驱动，确定用这个文件覆盖？"), translate("安装驱动"), {
        type: "warning", confirmButtonText: translate("覆盖"), cancelButtonText: translate("取消"), closeOnClickModal: false,
      });
      next = await request(source.value, true);
    }
    emit("installed", next);
    visible.value = false;
    ElMessage.success(translate("驱动已安装"));
  } catch (cause) {
    if (cause !== "cancel" && cause !== "close") formError.value = message(cause, "安装失败，请重试");
  } finally { saving.value = false; }
}

async function copyPrompt() {
  try {
    await writeClipboardText(prompt);
    ElMessage.success(translate("提示词已复制，发给其他 AI 后跟着回答问题即可"));
  } catch {
    ElMessage.error(translate("复制失败，请展开「查看完整提示词」后手动复制"));
  }
}
</script>

<style lang="scss" scoped>
.installDriverBody {
  .importForm {
    .methodField {
      :deep(.el-segmented) { width: 100%; }

      .methodOption {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        padding: 4px 0;
      }
    }

    .sourceField {
      margin-bottom: 0;

      .fileImport {
        width: 100%;

        .fileSource {
          display: flex;
          width: 100%;
          gap: 8px;

          .el-input { min-width: 0; }
          .el-button { flex-shrink: 0; }
        }
      }

      .sourceInput :deep(.el-textarea__inner) {
        height: min(28dvh, 240px);
        min-height: 140px;
        padding: 12px;
        font-family: "Cascadia Code", "SFMono-Regular", Consolas, monospace;
        font-size: 13px;
        line-height: 1.7;
      }
    }
  }

  .fieldHint {
    display: block;
    margin-top: 6px;
    line-height: 1.5;
  }

  .driverTips {
    margin-top: 24px;
    padding-top: 20px;
    border-top: 1px solid var(--el-border-color-lighter);

    h4 {
      margin: 0;
      color: var(--el-text-color-primary);
      font-size: 14px;
      font-weight: 500;
    }

    p {
      margin: 8px 0 12px;
      color: var(--el-text-color-secondary);
      font-size: 13px;
      line-height: 1.6;
    }

    .assistantActions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;

      .el-button { margin-left: 0; }
    }

    .fieldHint { margin-top: 8px; }

    .promptDetails {
      margin-top: 12px;

      summary {
        width: fit-content;
        color: var(--el-text-color-secondary);
        font-size: 12px;
        line-height: 20px;
        cursor: pointer;

        &:hover { color: var(--el-color-primary); }
        &:focus-visible {
          outline: 2px solid var(--el-color-primary);
          outline-offset: 4px;
          border-radius: var(--el-border-radius-small);
        }
      }

      .el-textarea {
        margin-top: 12px;

        :deep(.el-textarea__inner) {
          padding: 12px;
          font-size: 12px;
          line-height: 1.7;
        }
      }
    }
  }

  @media (max-width: 560px) {
    .importForm .sourceField .fileImport .fileSource {
      flex-direction: column;

      .el-button { align-self: flex-start; }
    }

    .driverTips .assistantActions {
      .el-button { flex: 1 1 180px; }
    }
  }
}
.formError { margin-top: 16px; }
</style>
