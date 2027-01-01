<template>
  <el-dialog
    v-model="visible"
    class="providerDialog"
    :title="provider ? `编辑供应商代码：${provider.label}` : '添加媒体供应商'"
    :width="provider ? 'min(760px, calc(100vw - 32px))' : 'min(960px, calc(100vw - 32px))'"
    alignCenter
    appendToBody
    destroyOnClose
    :closeOnClickModal="false"
    :closeOnPressEscape="!saving"
    :showClose="!saving">
    <el-alert v-if="!provider" class="thirdPartyNotice" title="各平台独立计费：添加后使用该平台的 API Key，在该平台充值的余额用于该平台的模型；Toonflow 官方模型使用 Toonflow 账号余额。" type="info" :closable="false" showIcon />
    <el-tabs v-if="!provider" v-model="mode" class="providerTabs">
      <el-tab-pane label="内置供应商" name="builtin" :disabled="navigationDisabled" />
      <el-tab-pane label="自定义供应商" name="custom" :disabled="navigationDisabled" />
    </el-tabs>
    <div class="providerLayout" :class="{ providerEditing: !!provider || mode === 'custom' }">
      <aside v-if="!provider && mode === 'builtin'" class="providerSidebar" aria-label="选择厂商">
        <button
          v-for="item in vendors"
          :key="item.id"
          class="providerItem"
          type="button"
          :title="item.description || item.name"
          :disabled="navigationDisabled"
          :aria-pressed="mode === 'builtin' && selectedProvider === item.id"
          @click="selectedProvider = item.id">
          <i v-if="item.icon === undefined" class="providerLogo" aria-hidden="true" />
          <modelIcon v-else :model="item.id" :src="item.icon" :size="18" />
          <span>{{ item.name }}</span>
        </button>
      </aside>
      <el-scrollbar class="providerDetails" :native="mode === 'custom' && activeTab === 'code'">
        <section v-if="mode === 'builtin' && (listLoading || builtinSourceLoading || listError || sourceError || !vendors.length)" class="providerContent" :aria-busy="listLoading || builtinSourceLoading">
          <el-text v-if="listLoading || builtinSourceLoading" type="info">正在获取…</el-text>
          <template v-else-if="listError || sourceError">
            <el-alert :title="listError || sourceError" type="error" :closable="false" showIcon />
            <el-button @click="listError ? listRefresh++ : sourceRefresh++">重试</el-button>
          </template>
          <el-text v-else type="info">暂无供应商</el-text>
        </section>
        <section v-else-if="mode === 'builtin' && activeProvider" :key="selectedProvider" class="providerContent" :aria-label="activeProvider.label">
          <div class="providerHeader">
            <h3>{{ activeProvider.label }}</h3>
            <el-tag v-if="activeProvider.version" size="small" type="info" effect="plain">v{{ activeProvider.version }}</el-tag>
          </div>
          <details v-if="providerReadme" class="providerHelp">
            <summary>查看供应商说明</summary>
            <messageMarkdown class="providerReadme" :content="providerReadme" />
          </details>
          <p class="providerHelp">请从{{ activeProvider.label }}的控制台获取连接信息，带星号的项目必填。</p>
          <form-create v-model:api="formApi" :rule="providerRules" :option="formOptions" />
          <div class="modelHeader">
            <el-text tag="strong">模型列表 <el-text type="info">{{ models.length }}</el-text></el-text>
          </div>
          <el-table v-if="models.length" class="modelList" :data="models" rowKey="id" aria-label="模型列表">
            <el-table-column prop="id" label="模型 ID" minWidth="220" showOverflowTooltip />
            <el-table-column prop="label" label="显示名称" minWidth="180" showOverflowTooltip />
          </el-table>
          <el-alert v-if="formError" ref="errorAlert" :title="formError" type="error" :closable="false" showIcon />
        </section>
        <section v-else v-loading="loadingSource" class="providerContent dialogContent">
          <el-form class="importForm" labelPosition="top" :disabled="sourceDisabled" @submit.prevent>
            <el-form-item v-if="!provider" class="methodField" label="添加方式">
              <el-segmented v-model="activeTab" :options="addMethods" block ariaLabel="添加方式">
                <template #default="{ item }">
                  <span class="methodOption">
                    <component :is="item.icon" :size="16" aria-hidden="true" />
                    {{ item.label }}
                  </span>
                </template>
              </el-segmented>
            </el-form-item>
            <el-form-item v-if="activeTab === 'file'" class="sourceField" label="供应商文件">
              <div class="fileImport">
                <div class="fileSource">
                  <!-- ACT: Android 会把 .ts 识别为视频，选中后再校验扩展名和大小。 -->
                  <input ref="fileInput" type="file" :accept="actualPlatform.isMobile ? undefined : '.ts'" hidden :disabled="saving" @change="readSourceFile" />
                  <el-input :modelValue="fileName" :prefixIcon="IconFileCode" placeholder="尚未选择文件" readonly aria-label="已选择的供应商文件" />
                  <el-button :icon="IconFolderOpen" @click="fileInput?.click()">选择文件</el-button>
                </div>
                <el-text class="fieldHint" type="info" size="small">支持 .ts 文件，最大 1 MB。</el-text>
              </div>
            </el-form-item>
            <el-form-item v-else-if="activeTab === 'code'" class="sourceField" label="供应商代码" :for="codeInputId">
              <!-- 固定高度的源码框无需 el-input 每次复制全文到隐藏文本框测量。 -->
              <textarea :id="codeInputId" v-model="code" class="sourceInput" dir="ltr" rows="10" :disabled="sourceDisabled" spellcheck="false" aria-label="供应商代码"></textarea>
            </el-form-item>
            <el-form-item v-else class="sourceField" label="供应商文件链接">
              <div class="urlImport">
                <el-input v-model="sourceUrl" type="url" dir="ltr" :prefixIcon="IconLink" placeholder="请输入供应商 .ts 文件的直接下载链接" aria-label="供应商文件链接" />
                <div class="urlHint" role="note" aria-label="文件链接填写说明">
                  <span class="urlHintMeta">HTTP/HTTPS · 最大 1 MB</span>
                  <p><strong>不要填写中转站地址或 API Base URL</strong>，网页、文档及登录页无法导入。</p>
                </div>
              </div>
            </el-form-item>
          </el-form>
          <providerAssistant v-if="visible" :provider="provider" :source="code" :disabled="sourceDisabled" :hasModels="!!modelChoices.length"
            @active="assistantActive = $event" @error="formError = $event" @generated="useGeneratedSource" />
          <el-alert v-if="formError" ref="errorAlert" class="formError" :title="formError" type="error" :closable="false" showIcon />
        </section>
      </el-scrollbar>
    </div>
    <template #footer>
      <el-button :disabled="saving" @click="visible = false">取消</el-button>
      <el-button type="primary" :loading="saving" :disabled="loadingSource || (!!provider && !revision) || !(isUrlImport ? sourceUrl : source).trim()" @click="addProvider">{{ provider ? '保存修改' : '添加供应商' }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import axios from "axios";
import { computed, onBeforeUnmount, ref, shallowRef, useId, watch, type ComponentPublicInstance } from "vue";
import formCreate, { readValidatedForm, type Api } from "@toonflow/forms";
import { copyProviderRules, providerFormOptions } from "@toonflow/provider-web/providerRules";
import { IconFileCode, IconCode, IconFolderOpen, IconLink } from "@tabler/icons-vue";
import { useBuiltinProviders } from "@/lib/builtinProviders";
import { modelIcon } from "@toonflow/model-icons";
import messageMarkdown from "@/components/messageMarkdown.vue";
import { invalidateNodeModels } from "@toonflow/nodes-scaffold/nodeAi";
import type { MediaProvider } from "@toonflow/provider-web/types";
import providerAssistant from "./providerAssistant.vue";
import { modelChoices, saveSettings } from "@/stores/settings";
import { actualPlatform } from "@/lib/platform";
import { withTerminalConfirm } from "@/lib/pluginInstallConfirmation";
import "@toonflow/provider-web/providerDialog.scss";

const { provider } = defineProps<{ provider?: MediaProvider }>();
const visible = defineModel<boolean>({ default: false });
const mode = ref<"builtin" | "custom">("builtin");
const emit = defineEmits<{ added: [provider: MediaProvider]; saved: [provider: MediaProvider] }>();
const { vendors, selectedProvider, activeProvider, source: builtinSource, listLoading, sourceLoading: builtinSourceLoading,
  listError, sourceError, listRefresh, sourceRefresh } = useBuiltinProviders<MediaProvider>("media", () => visible.value && !provider && mode.value === "builtin");
const models = computed<MediaProvider["models"]>(() => activeProvider.value?.models ?? []);
const providerReadme = computed(() => {
  const provider = activeProvider.value;
  return provider && "readme" in provider && typeof provider.readme === "string" ? provider.readme : "";
});
const activeTab = ref<"file" | "code" | "url">("file");
const isUrlImport = computed(() => mode.value === "custom" && activeTab.value === "url");
const addMethods = [
  { label: "文件导入", value: "file", icon: IconFileCode },
  { label: "粘贴代码", value: "code", icon: IconCode },
  { label: "通过链接获取", value: "url", icon: IconLink },
];
const codeInputId = useId();
const code = ref("");
const sourceUrl = ref("");
const fileSource = ref("");
const fileName = ref("");
const fileInput = ref<HTMLInputElement>();
const saving = ref(false);
const loadingSource = ref(false);
const revision = ref("");
const sourceDisabled = computed(() => saving.value || loadingSource.value || (!!provider && !revision.value));
let sourceLoading: AbortController | undefined;
const assistantActive = ref(false);
const formError = ref("");
const errorAlert = ref<ComponentPublicInstance>();
const formApi = shallowRef<Api>();
const addedProvider = shallowRef<MediaProvider>();
const navigationDisabled = computed(() => saving.value || assistantActive.value || !!addedProvider.value);
const formOptions = computed(() => providerFormOptions(saving.value));
const providerRules = computed(() => copyProviderRules(activeProvider.value));
const source = computed(() => mode.value === "builtin" ? builtinSource.value : activeTab.value === "file" ? fileSource.value : code.value);

watch([mode, activeTab, selectedProvider], () => {
  formError.value = "";
  addedProvider.value = undefined;
});
watch([mode, activeProvider], () => { formApi.value = undefined; }, { flush: "sync" });
// 错误提示在滚动区底部，首屏常常看不到：出错时滚进可见区，免得以为点了没反应。
watch(formError, message => { if (message) errorAlert.value?.$el.scrollIntoView({ block: "nearest" }); }, { flush: "post" });

watch(visible, value => {
  sourceLoading?.abort();
  sourceLoading = undefined;
  loadingSource.value = false;
  if (!value) return;
  mode.value = provider ? "custom" : "builtin";
  activeTab.value = provider ? "code" : "file";
  formApi.value = undefined;
  addedProvider.value = undefined;
  code.value = sourceUrl.value = fileSource.value = fileName.value = formError.value = revision.value = "";
  if (provider) void loadSource(provider.fileName);
}, { immediate: true });

async function loadSource(fileName: string) {
  const controller = new AbortController();
  sourceLoading = controller;
  loadingSource.value = true;
  try {
    const { data } = await axios.get<{ code: number; data: { source: string; revision: string }; message?: string }>("/api/providers/media/source", {
      params: { fileName }, headers: { "x-toonflow-workspace": "1" }, signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    if (data.code !== 200 || !data.data) throw new Error(data.message || "读取供应商代码失败");
    code.value = data.data.source;
    revision.value = data.data.revision;
  } catch (error) {
    if (controller.signal.aborted) return;
    formError.value = axios.isAxiosError(error) ? error.response?.data?.message || error.message : error instanceof Error ? error.message : "读取供应商代码失败";
  } finally {
    if (sourceLoading === controller) { sourceLoading = undefined; loadingSource.value = false; }
  }
}

onBeforeUnmount(() => sourceLoading?.abort());

function useGeneratedSource(source: string) {
  activeTab.value = "code";
  code.value = source;
  formError.value = "";
  addedProvider.value = undefined;
}

async function readSourceFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  formError.value = "";
  try {
    if (!/\.ts$/i.test(file.name) || file.size > 1024 * 1024) throw new Error("请选择不超过 1 MB 的 .ts 文件");
    fileSource.value = await file.text();
    fileName.value = file.name;
  } catch (error) {
    fileSource.value = fileName.value = "";
    formError.value = error instanceof Error ? error.message : "读取文件失败";
  }
}

async function addProvider() {
  if (sourceDisabled.value || !(isUrlImport.value ? sourceUrl.value : source.value).trim()) return;
  if (mode.value === "builtin" && !formApi.value) return;
  saving.value = true;
  formError.value = "";
  try {
    if (provider) {
      const response = await withTerminalConfirm(allowTerminal => axios.put<{ code: number; data: MediaProvider; message?: string }>("/api/providers/media/save", {
        fileName: provider.fileName, revision: revision.value, source: code.value, allowTerminal,
      }, { headers: { "x-toonflow-workspace": "1" } }));
      if (!response) return;
      const { data } = response;
      if (data.code !== 200 || !data.data) throw new Error(data.message || "保存供应商代码失败");
      revision.value = data.data.revision;
      emit("saved", data.data);
      invalidateNodeModels("media");
      visible.value = false;
      return;
    }
    let values: Record<string, unknown> | undefined;
    if (mode.value === "builtin") {
      const api = formApi.value;
      values = await readValidatedForm(api);
      if (!values || api !== formApi.value) return;
      if ("apiKey" in values) {
        values.apiKey = typeof values.apiKey === "string" ? values.apiKey.trim() : "";
        if (!values.apiKey) throw new Error("请填写 API Key");
        if ((values.apiKey as string).length > 8192) throw new Error("API Key 过长");
      }
    }
    if (!addedProvider.value) {
      const payload = isUrlImport.value ? { url: sourceUrl.value.trim() } : { source: source.value };
      const response = await withTerminalConfirm(allowTerminal => axios.post<{ data: MediaProvider }>("/api/providers/media/add", { ...payload, allowTerminal }));
      if (!response) return;
      addedProvider.value = response.data.data;
      emit("added", response.data.data);
      invalidateNodeModels("media");
    }
    if (values) {
      const providerId = addedProvider.value.id;
      // ACT: 安装成功但配置保存失败时保留安装结果，重试只保存配置。
      await saveSettings(settings => {
        const configs = settings.mediaProviderConfigs as Record<string, Record<string, unknown>> | undefined;
        if (configs !== undefined && (!configs || typeof configs !== "object" || Array.isArray(configs))) throw new Error("媒体供应商配置格式无效");
        const current = configs?.[providerId];
        if (current !== undefined && (!current || typeof current !== "object" || Array.isArray(current))) throw new Error("当前供应商配置格式无效");
        return { mediaProviderConfigs: { ...configs, [providerId]: { ...current, ...values } } };
      });
    }
    invalidateNodeModels("media");
    visible.value = false;
  } catch (error) {
    const message = axios.isAxiosError(error) ? error.response?.data?.message || error.message : error instanceof Error ? error.message : provider ? translate("保存失败，请重试") : translate("添加失败，请重试");
    formError.value = addedProvider.value ? `供应商已添加，连接配置未保存：${message}。填写内容已保留，请重试。` : message;
  } finally {
    saving.value = false;
  }
}
</script>

<style lang="scss" scoped>
.dialogContent {
  .sourceInput {
    display: block;
    width: 100%;
    resize: none;
    padding: 12px;
    border: 1px solid var(--el-border-color);
    border-radius: var(--el-border-radius-base);
    background: var(--el-fill-color-blank);
    color: var(--el-text-color-regular);
    font: inherit;
    line-height: 1.7;

    &:hover { border-color: var(--el-border-color-hover); }
    &:focus { outline: none; border-color: var(--el-color-primary); }
    &:disabled {
      border-color: var(--el-disabled-border-color);
      background: var(--el-disabled-bg-color);
      color: var(--el-disabled-text-color);
      cursor: not-allowed;
    }
  }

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

      .urlImport {
        display: grid;
        gap: 8px;
        width: 100%;

        .urlHint {
          color: var(--el-text-color-secondary);
          font-size: 12px;
          line-height: 1.6;

          p {
            margin: 6px 0 0;
            color: var(--el-text-color-regular);

            strong { font-weight: 600; }
          }
        }
      }

      .fileImport {
        width: 100%;

        .fileSource {
          display: flex;
          width: 100%;
          gap: 8px;

          .el-input { min-width: 0; }
          .el-button { flex-shrink: 0; }
        }

        .fieldHint {
          display: block;
          margin-top: 6px;
          line-height: 1.5;
        }
      }

      .sourceInput {
        height: min(28dvh, 240px);
        min-height: 140px;
        font-family: "Cascadia Code", "SFMono-Regular", Consolas, monospace;
        font-size: 13px;
      }
    }
  }

  .formError {
    margin-top: 16px;
  }

  @media (max-width: 560px) {
    .importForm .sourceField .fileImport .fileSource {
      flex-direction: column;

      .el-button { align-self: flex-start; }
    }

  }
}
</style>
