<template>
  <el-dialog v-model="visible" class="providerDialog" :title="dialogTitle" :width="initial ? 'min(760px, calc(100vw - 32px))' : 'min(960px, calc(100vw - 32px))'" alignCenter appendToBody destroyOnClose :closeOnClickModal="false" :closeOnPressEscape="!busy" :showClose="!busy" @opened="focusSource" @closed="closeEditor">
    <el-tabs v-if="!initial" v-model="addMode" class="providerTabs">
      <el-tab-pane :label="translate('内置供应商')" name="builtin" :disabled="busy || noNewPresets" />
      <el-tab-pane :label="translate('自定义供应商')" name="custom" :disabled="busy" />
    </el-tabs>
    <div class="providerLayout" :class="{ providerEditing: addMode !== 'builtin' }">
      <aside v-if="addMode === 'builtin'" class="providerSidebar" :aria-label="translate('选择厂商')">
        <button v-for="preset in availablePresets" :key="preset.id" class="providerItem" type="button" :title="preset.description || preset.name" :disabled="busy" :aria-pressed="presetId === preset.id" @click="selectPreset(preset.id)">
          <modelIcon :model="preset.id" :size="18" />
          <span>{{ preset.name }}</span>
        </button>
      </aside>
      <el-scrollbar class="providerDetails">
        <section v-if="addMode === 'builtin' && !inspected" class="providerContent providerStatus" :aria-busy="loadingPreset">
          <el-text v-if="loadingPreset" type="info">{{ translate("正在获取…") }}</el-text>
          <template v-else-if="presetError || localError">
            <el-alert :title="presetError || localError" type="error" :closable="false" showIcon />
            <el-button @click="retryPreset">{{ translate("重试") }}</el-button>
          </template>
          <el-text v-else type="info">{{ translate("暂无供应商") }}</el-text>
        </section>
        <section v-else class="providerContent">
          <el-form class="providerForm" labelPosition="top" :disabled="saving || inspecting || validating || fetching" @submit.prevent>
            <div v-if="description && (method !== 'manual' || initial)" class="providerHeader">
              <h3>{{ description.label }}</h3>
              <el-tag v-if="description.version" size="small" type="info" effect="plain">v{{ description.version }}</el-tag>
            </div>
            <template v-if="readme">
              <component :is="readmeRenderer" v-if="readmeRenderer" class="providerReadme" :content="readme" />
              <p v-else class="providerReadme readmeText">{{ readme }}</p>
            </template>
            <component :is="initial ? 'details' : 'div'" v-if="method === 'code' || method === 'file' || method === 'url'" class="sourceSection" :open="initial ? editCode || !inspected : undefined">
              <summary v-if="initial">{{ translate("供应商代码") }}</summary>
              <el-form-item v-if="!initial" :label="translate('添加方式')">
                <el-segmented v-model="method" :options="sourceMethods" block :ariaLabel="translate('添加方式')" />
              </el-form-item>
              <el-form-item v-if="method === 'file'" :label="translate('供应商文件')">
                <div class="fileRow">
                  <input ref="fileInput" type="file" accept=".ts" hidden :disabled="busy" @change="readSourceFile" />
                  <el-input :modelValue="fileName" :placeholder="translate('尚未选择文件')" readonly :aria-label="translate('供应商文件')" />
                  <el-button :icon="IconFolderOpen" :disabled="busy" @click="fileInput?.click()">{{ translate("选择文件") }}</el-button>
                </div>
              </el-form-item>
              <el-form-item v-if="method === 'url'" :label="translate('供应商文件链接')" for="providerUrl">
                <el-input id="providerUrl" v-model="sourceUrl" type="url" dir="ltr" :placeholder="translate('请输入供应商 .ts 文件的直接下载链接')" />
                <el-text type="info" size="small">{{ translate("支持 HTTP/HTTPS，最大 1 MB。请使用 .ts 文件直链，不能填写 API 地址、网页或文档链接。") }}</el-text>
              </el-form-item>
              <el-form-item v-else :label="translate('供应商代码')" for="providerSource">
                <el-input id="providerSource" ref="sourceInput" v-model="source" type="textarea" dir="ltr" :rows="8" resize="vertical" spellcheck="false" />
              </el-form-item>
              <div class="inspectRow">
                <el-text type="info" size="small">{{ translate("解析后配置连接与上游模型。") }}</el-text>
                <el-button :loading="inspecting" :disabled="busy || (method === 'url' ? !sourceUrl.trim() : !source.trim() || inspected)" @click="inspectSource()">{{ translate("解析供应商") }}</el-button>
              </div>
            </component>
            <component :is="providerAssistant" v-if="showAssistant" admin
              :provider="initial && { id: initial.id, label: initial.label, models: initial.models }" :source="source" :disabled="saving || inspecting || validating"
              @generated="useGeneratedSource" @error="localError = $event" @active="assistantActive = $event" />
            <template v-if="method === 'manual' || inspected">
              <h4 class="sectionTitle" :class="{ afterAssistant: showAssistant }">{{ translate("连接配置") }}</h4>
              <div v-if="method === 'manual' || initial" class="formGrid">
                <el-form-item :label="translate('供应商 ID')" for="providerId" required>
                  <el-input id="providerId" v-model="draft.id" :readonly="!!initial" :placeholder="translate('例如 myProvider')" :maxlength="96" />
                </el-form-item>
                <el-form-item :label="translate('显示名称')" for="providerLabel" required>
                  <el-input id="providerLabel" v-model="draft.label" :readonly="method !== 'manual'" :maxlength="128" />
                </el-form-item>
                <template v-if="kind === 'text'">
                  <el-form-item :label="translate('接口地址')" for="providerApiUrl" required>
                    <el-input id="providerApiUrl" v-model="textConnection.apiUrl" dir="ltr" type="url" placeholder="https://api.example.com/v1" />
                  </el-form-item>
                  <el-form-item :label="translate('接口协议')" for="providerProtocol" required>
                    <el-select id="providerProtocol" v-model="textConnection.protocol">
                      <el-option value="openai-completions" label="OpenAI Chat Completions" />
                      <el-option value="openai-responses" label="OpenAI Responses" />
                      <el-option value="anthropic-messages" label="Anthropic Messages" />
                    </el-select>
                  </el-form-item>
                </template>
              </div>
              <el-form-item v-if="kind === 'text' && (method === 'manual' || !formRules.length)" label="API Key" for="providerApiKey">
                <el-input id="providerApiKey" v-model="textConnection.apiKey" type="password" dir="ltr" showPassword autocomplete="off" />
              </el-form-item>
              <form-create v-if="formRules.length" v-model="formValues" v-model:api="formApi" :rule="formRules" :option="formOptions" />
              <el-form-item v-if="kind === 'text' && (method === 'manual' || initial)" class="requestHeaders" :label="translate('自定义请求头')">
                <div class="headersEditor">
                  <div v-for="item in headerRows" :key="item.key" class="headerRow">
                    <el-input v-model="item.name" dir="ltr" autocomplete="off" :placeholder="translate('请求头名称')" :aria-label="translate('请求头名称')" />
                    <el-input v-model="item.value" type="password" dir="ltr" showPassword autocomplete="off" :placeholder="translate('请求头值（可留空）')" :aria-label="translate('请求头值')" />
                    <el-button text type="danger" :icon="IconTrash" :aria-label="translate('删除请求头')" @click="headerRows = headerRows.filter(header => header.key !== item.key)" />
                  </div>
                  <el-button text :icon="IconPlus" @click="headerRows.push({ key: ++headerKey, name: '', value: '' })">{{ translate("添加请求头") }}</el-button>
                </div>
              </el-form-item>
              <div class="modelHeader">
                <el-text tag="strong">{{ translate("模型列表") }} <el-text type="info">{{ models.length }}</el-text></el-text>
                <div class="modelActions">
                  <el-button v-if="kind === 'text'" size="small" :icon="IconDownload" :loading="fetching" :disabled="busy || !presetReady" @click="fetchModels">{{ translate("获取模型列表") }}</el-button>
                  <el-button size="small" :icon="IconPlus" :disabled="busy || !presetReady" @click="editModel()">{{ translate("添加模型") }}</el-button>
                </div>
              </div>
              <el-table v-if="models.length" class="modelList" :data="models" rowKey="id" :aria-label="translate('模型列表')">
                <el-table-column prop="id" :label="translate('模型 ID')" minWidth="220" showOverflowTooltip>
                  <template #default="{ row }"><modelIcon :model="row.id" :src="row.icon" :size="18" aria-hidden="true" /> {{ row.id }}</template>
                </el-table-column>
                <el-table-column prop="label" :label="translate('显示名称')" minWidth="180" showOverflowTooltip />
                <el-table-column v-if="kind === 'media'" :label="translate('类型')" width="80"><template #default="{ row }">{{ modelTypeLabel(row.type) }}</template></el-table-column>
                <el-table-column :label="translate('操作')" :width="kind === 'media' && providerTestPanel ? 162 : 114" align="right" fixed="right">
                  <template #default="{ row, $index }">
                    <el-button v-if="kind === 'media' && providerTestPanel" link type="primary" :disabled="busy || !presetReady || row.type === 'text'" :aria-label="t`测试模型 ${row.label}`" @click="testModelId = row.id">{{ translate("测试") }}</el-button>
                    <el-button link type="primary" :disabled="busy || !presetReady" :aria-label="t`编辑模型 ${row.label}`" @click="editModel($index)">{{ translate("编辑") }}</el-button>
                    <el-button link type="danger" :disabled="busy || !presetReady" :aria-label="t`删除模型 ${row.label}`" @click="removeModel($index)">{{ translate("删除") }}</el-button>
                  </template>
                </el-table-column>
              </el-table>
              <el-text v-else type="info">{{ translate("暂无模型") }}</el-text>
            </template>
          </el-form>
          <el-alert v-if="localError || error" ref="errorAlert" class="formError" :title="localError || error" type="error" :closable="false" showIcon />
        </section>
      </el-scrollbar>
    </div>
    <template #footer>
      <el-button :disabled="busy" @click="visible = false">{{ translate("取消") }}</el-button>
      <el-button type="primary" :loading="saving" :disabled="busy || !presetReady || (method !== 'manual' && !inspected)" @click="saveProvider">{{ initial ? translate("保存修改") : translate("添加供应商") }}</el-button>
    </template>
  </el-dialog>
  <el-dialog :modelValue="!!testModelId" :title="t`测试媒体模型：${draft.label}`" width="min(1120px, calc(100vw - 32px))" alignCenter appendToBody destroyOnClose :closeOnClickModal="false" @close="testModelId = ''">
    <div class="modelTestBody">
      <component :is="providerTestPanel" v-if="providerTestPanel && testModelId && description" :source="source" :modelId="testModelId"
        :provider="{ id: draft.id, label: draft.label, rules: description.rules, models }" />
    </div>
  </el-dialog>
  <textModelPicker v-if="fetchedModels" :items="fetchedModels" :models="models" @confirmed="models.push(...$event)" @closed="fetchedModels = undefined" />
  <modelEditor v-model="mediaEditorVisible" :model="editingModel" :models="models" @confirmed="saveMediaModel" />
  <el-dialog v-model="textEditorVisible" :title="editingIndex === undefined ? translate('添加模型') : translate('编辑模型')" width="min(560px, calc(100vw - 32px))" alignCenter appendToBody destroyOnClose :closeOnClickModal="false">
    <el-form class="textModelForm" labelPosition="top" @submit.prevent="saveTextModel">
      <el-form-item :label="translate('模型 ID')" for="upstreamTextModelId" required><el-input id="upstreamTextModelId" v-model="textModel.id" :maxlength="200" /></el-form-item>
      <el-form-item :label="translate('显示名称')" for="upstreamTextModelLabel"><el-input id="upstreamTextModelLabel" v-model="textModel.label" :maxlength="200" :placeholder="textModel.id" /></el-form-item>
      <div class="modelLimits">
        <el-form-item :label="translate('上下文窗口')" for="upstreamTextContext"><el-input-number id="upstreamTextContext" v-model="textModel.contextWindow" :min="1" :precision="0" controlsPosition="right" /></el-form-item>
        <el-form-item :label="translate('最大输出 Token')" for="upstreamTextOutput"><el-input-number id="upstreamTextOutput" v-model="textModel.maxOutputTokens" :min="1" :precision="0" controlsPosition="right" /></el-form-item>
      </div>
      <el-form-item :label="translate('思考强度档位')" for="upstreamTextReasoning">
        <el-select id="upstreamTextReasoning" v-model="reasoningMode">
          <el-option :label="translate('继承模型目录')" value="inherit" />
          <el-option :label="translate('禁用思考强度')" value="disabled" />
          <el-option :label="translate('自定义档位')" value="custom" />
        </el-select>
      </el-form-item>
      <div v-if="reasoningMode === 'custom'" class="reasoningSettings">
        <div v-for="(label, level) in thinkingLevelLabels" :key="level" class="reasoningRow">
          <el-checkbox :modelValue="Object.hasOwn(efforts, level)" @change="setReasoningLevel(level, !!$event)">{{ translate(label) }} ({{ level }})</el-checkbox>
          <el-input v-if="Object.hasOwn(efforts, level)" v-model="efforts[level]" :aria-label="t`${level} 接口值`"
            :placeholder="level === 'off' ? translate('留空使用协议默认值') : t`接口值，例如 ${level}`" />
        </div>
      </div>
      <el-alert v-if="modelError" :title="modelError" type="error" :closable="false" />
    </el-form>
    <template #footer><el-button @click="textEditorVisible = false">{{ translate("取消") }}</el-button><el-button type="primary" @click="saveTextModel">{{ translate("保存") }}</el-button></template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, shallowRef, watch, type ComponentPublicInstance } from "vue";
import { t, translate } from "@toonflow/i18n/vue";
import { modelIcon } from "@toonflow/model-icons";
import { IconDownload, IconFolderOpen, IconPlus, IconTrash } from "@tabler/icons-vue";
import { ElAlert, ElButton, ElCheckbox, ElDialog, ElForm, ElFormItem, ElInput, ElInputNumber, ElOption, ElScrollbar, ElSegmented, ElSelect, ElTabPane, ElTable, ElTableColumn, ElTabs, ElTag, ElText, type InputInstance } from "element-plus";
import formCreate, { readValidatedForm, type Api } from "@toonflow/forms";
import { copyProviderRules, providerFormOptions } from "@toonflow/provider-web/providerRules";
import modelEditor from "@toonflow/provider-web/modelEditor";
import type { MediaProviderModel } from "@toonflow/provider-web/types";
import { providerAssistantKey, providerTestPanelKey, readmeRendererKey, type AdminRequest } from "@toonflow/multi-tenant-scaffold/admin/types";
import textModelPicker from "./textModelPicker.vue";
import type { ProviderConfiguration, ProviderDescription, ProviderInspection, ProviderKind, ProviderPreset } from "./providerTypes";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/checkbox/style/css";
import "element-plus/es/components/dialog/style/css";
import "element-plus/es/components/input-number/style/css";
import "element-plus/es/components/scrollbar/style/css";
import "element-plus/es/components/segmented/style/css";
import "element-plus/es/components/tab-pane/style/css";
import "element-plus/es/components/table/style/css";
import "element-plus/es/components/table-column/style/css";
import "element-plus/es/components/tabs/style/css";
import "element-plus/es/components/tag/style/css";
import "element-plus/es/components/text/style/css";

const props = defineProps<{
  request: AdminRequest;
  kind: ProviderKind;
  initial?: ProviderDescription;
  editCode?: boolean;
  saving: boolean;
  error?: string;
  inspect: (input: ProviderInspection, signal: AbortSignal) => Promise<ProviderDescription>;
  listPresets: (kind: ProviderKind, signal: AbortSignal) => Promise<ProviderPreset[]>;
  getPresetSource: (kind: ProviderKind, id: string, signal: AbortSignal) => Promise<string>;
}>();
const visible = defineModel<boolean>({ default: false });
const emit = defineEmits<{ save: [provider: ProviderConfiguration] }>();
// 宿主提供 Markdown 组件时用它显示供应商说明，否则按纯文本显示。
const readmeRenderer = inject(readmeRendererKey, null);
const providerAssistant = inject(providerAssistantKey, null);
const providerTestPanel = inject(providerTestPanelKey, null);
const assistantActive = ref(false);
const availablePresets = shallowRef<ProviderPreset[]>([]);
const noNewPresets = ref(false);
const presetsLoading = ref(false);
const presetSourceLoading = ref(false);
const presetError = ref("");
const presetFailure = ref<"list" | "source">("list");
const sourcePresetId = ref("");
// preset 为内置供应商，manual 为手动填写的文本供应商，媒体供应商有三种源码来源。
const method = ref("preset");
const showAssistant = computed(() => visible.value && !!providerAssistant && props.kind === "media" && method.value !== "preset");
const sourceMethods = computed(() => [
  { label: translate("粘贴代码"), value: "code" }, { label: translate("文件导入"), value: "file" }, { label: translate("链接导入"), value: "url" },
]);
const addMode = computed({
  get: () => method.value === "preset" ? "builtin" : "custom",
  set(value: string) {
    if (busy.value || value === addMode.value) return;
    resetDraft();
    method.value = value === "builtin" ? "preset" : props.kind === "text" ? "manual" : "code";
  },
});
const dialogTitle = computed(() => props.initial ? translate("编辑供应商") : props.kind === "text" ? translate("添加供应商") : translate("添加媒体供应商"));
const source = ref("");
const sourceInput = ref<InputInstance>();
function focusSource() { if (props.initial && props.editCode) sourceInput.value?.focus(); }
const sourceUrl = ref("");
const inspectedSource = ref("");
const presetId = ref("");
const fileName = ref("");
const fileInput = ref<HTMLInputElement>();
const draft = ref<ProviderConfiguration>({ kind: props.kind, id: "", label: "", config: {} });
const description = shallowRef<ProviderDescription>();
const readme = computed(() => description.value?.readme?.trim() ?? "");
const models = ref<MediaProviderModel[]>([]);
const testModelId = ref("");
const fetchedModels = shallowRef<MediaProviderModel[]>();
const fetching = ref(false);
let fetchRequest: AbortController | undefined;
const formRules = shallowRef<ReturnType<typeof formCreate.copyRules>>([]);
const formValues = ref<Record<string, unknown>>({});
const formApi = shallowRef<Api>();
const headerRows = ref<{ key: number; name: string; value: string }[]>([]);
const textConnection = ref({ apiUrl: "", apiKey: "", protocol: "openai-completions" });
const inspecting = ref(false);
const localError = ref("");
const errorAlert = ref<ComponentPublicInstance>();
watch(() => localError.value || props.error, message => {
  if (message) errorAlert.value?.$el.scrollIntoView({ block: "nearest" });
}, { flush: "post" });
const validating = ref(false);
const busy = computed(() => props.saving || inspecting.value || validating.value || assistantActive.value || fetching.value);
const loadingPreset = computed(() => presetsLoading.value || presetSourceLoading.value || inspecting.value);
const presetReady = computed(() => method.value !== "preset" || !presetsLoading.value && !presetSourceLoading.value && !!presetId.value && sourcePresetId.value === presetId.value);
const inspected = computed(() => method.value !== "url" && !!description.value && source.value.trim() === inspectedSource.value.trim());
const formOptions = computed(() => providerFormOptions(busy.value));
const editingIndex = ref<number>();
const editingModel = computed(() => editingIndex.value === undefined ? undefined : models.value[editingIndex.value]);
const mediaEditorVisible = ref(false);
const textEditorVisible = ref(false);
const textModel = ref<{ id: string; label: string; contextWindow?: number; maxOutputTokens?: number }>({ id: "", label: "" });
const thinkingLevelLabels = { off: "关闭", minimal: "最小", low: "低", medium: "中", high: "高", xhigh: "极高", max: "最高" };
const reasoningMode = ref<"inherit" | "disabled" | "custom">("inherit");
const efforts = ref<Record<string, string>>({});
const modelError = ref("");
let inspectionRequest: AbortController | undefined;
let presetsRequest: AbortController | undefined;
let presetSourceRequest: AbortController | undefined;
let textModelExtra: Record<string, unknown> = {};
let sourceRead = 0;
let headerKey = 0;

function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)); }
function modelTypeLabel(type: string) { return translate(type === "text" ? "文本" : type === "image" ? "图片" : type === "video" ? "视频" : "音频"); }

function applyDescription(value: ProviderDescription) {
  description.value = clone(value);
  draft.value = { kind: value.kind, id: value.id, label: value.label, source: value.source, config: clone(value.config) };
  models.value = clone(value.models);
  formRules.value = copyProviderRules(value);
  formValues.value = clone(value.config);
  formApi.value = undefined;
  const headers = value.config.headers && typeof value.config.headers === "object" ? value.config.headers as Record<string, unknown> : {};
  headerRows.value = Object.entries(headers).map(([name, item]) => ({ key: ++headerKey, name, value: String(item ?? "") }));
  textConnection.value = { apiUrl: String(value.config.apiUrl ?? ""), apiKey: String(value.config.apiKey ?? ""), protocol: String(value.config.protocol ?? "openai-completions") };
  source.value = value.source ?? source.value;
  inspectedSource.value = source.value;
}

function resetDraft() {
  stopInspection();
  stopPresetRequests();
  stopModelRequests();
  sourceRead++;
  localError.value = "";
  fileName.value = "";
  sourceUrl.value = "";
  description.value = undefined;
  draft.value = { kind: props.kind, id: "", label: "", config: {} };
  models.value = [];
  source.value = inspectedSource.value = "";
  formValues.value = {};
  formRules.value = [];
  formApi.value = undefined;
  headerRows.value = [];
  textConnection.value = { apiUrl: "", apiKey: "", protocol: "openai-completions" };
}

watch([visible, () => props.kind], ([value]) => {
  resetDraft();
  if (!value) return;
  availablePresets.value = [];
  noNewPresets.value = false;
  presetId.value = sourcePresetId.value = presetError.value = "";
  method.value = props.initial ? (props.initial.source || props.kind === "media" ? "code" : "manual") : "preset";
  if (props.initial) applyDescription(props.initial);
}, { immediate: true });

watch([visible, method, () => props.kind], ([isVisible, value]) => {
  if (isVisible && value === "preset") void loadPresets();
}, { immediate: true });

async function loadPresets() {
  if (!visible.value || method.value !== "preset") return;
  stopPresetRequests();
  const request = new AbortController();
  presetsRequest = request;
  presetsLoading.value = true;
  sourcePresetId.value = "";
  presetError.value = "";
  presetFailure.value = "list";
  let selectedId = "";
  try {
    const presets = await props.listPresets(props.kind, request.signal);
    if (request.signal.aborted || !visible.value) return;
    availablePresets.value = presets;
    if (!presets.length) {
      noNewPresets.value = true;
      addMode.value = "custom";
      return;
    }
    selectedId = [presetId.value, props.initial?.id].find(id => presets.some(preset => preset.id === id)) ?? presets[0]?.id ?? "";
    presetId.value = selectedId;
  } catch (cause) {
    if (!request.signal.aborted) presetError.value = cause instanceof Error ? cause.message : translate("读取供应商配置失败");
  } finally {
    if (presetsRequest === request) { presetsRequest = undefined; presetsLoading.value = false; }
  }
  if (!request.signal.aborted && selectedId) await selectPreset(selectedId);
}

// 选中内置供应商后取代码并直接解析，右侧随即显示说明、连接配置和模型列表。
async function selectPreset(id: string) {
  presetSourceRequest?.abort();
  presetSourceRequest = undefined;
  presetSourceLoading.value = false;
  if (!visible.value || method.value !== "preset" || !id) return;
  stopInspection();
  presetId.value = id;
  sourcePresetId.value = "";
  const request = new AbortController();
  presetSourceRequest = request;
  presetSourceLoading.value = true;
  presetError.value = "";
  presetFailure.value = "source";
  localError.value = "";
  description.value = undefined;
  try {
    const content = await props.getPresetSource(props.kind, id, request.signal);
    if (request.signal.aborted || !visible.value || presetId.value !== id) return;
    source.value = content;
    sourcePresetId.value = id;
    models.value = [];
    formRules.value = [];
    formApi.value = undefined;
    formValues.value = {};
    draft.value = { kind: props.kind, id: "", label: "", config: {} };
  } catch (cause) {
    if (!request.signal.aborted) presetError.value = cause instanceof Error ? cause.message : translate("读取供应商代码失败");
  } finally {
    if (presetSourceRequest === request) { presetSourceRequest = undefined; presetSourceLoading.value = false; }
  }
  if (!request.signal.aborted && sourcePresetId.value === id) await inspectSource();
}

function retryPreset() { return presetFailure.value === "list" ? loadPresets() : selectPreset(presetId.value); }

function stopPresetRequests() {
  presetsRequest?.abort();
  presetSourceRequest?.abort();
  presetsRequest = presetSourceRequest = undefined;
  presetsLoading.value = presetSourceLoading.value = false;
}

async function readSourceFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  const reading = ++sourceRead;
  try {
    if (!file.name.toLowerCase().endsWith(".ts") || file.size > 2 * 1024 * 1024) throw new Error(translate("请选择不超过 2 MB 的 TypeScript 供应商文件"));
    const content = await file.text();
    if (!visible.value || reading !== sourceRead) return;
    source.value = content;
    fileName.value = file.name;
    localError.value = "";
  } catch (cause) { localError.value = cause instanceof Error ? cause.message : translate("读取供应商代码失败"); }
}

function currentConfig(fields: Record<string, unknown> = formApi.value?.formData() ?? formValues.value) {
  const config = { ...clone(draft.value.config), ...clone(fields) };
  if (props.kind === "text") {
    config.apiUrl = textConnection.value.apiUrl.trim();
    config.protocol = textConnection.value.protocol;
    if (method.value === "manual" || !formRules.value.length) config.apiKey = textConnection.value.apiKey;
    if (headerRows.value.some(item => !item.name.trim() && item.value.trim())) throw new Error(translate("请输入请求头名称"));
    const names = headerRows.value.map(item => item.name.trim()).filter(Boolean);
    if (new Set(names.map(name => name.toLowerCase())).size !== names.length) throw new Error(translate("请求头名称不能重复"));
    config.headers = Object.fromEntries(headerRows.value.filter(item => item.name.trim()).map(item => [item.name.trim(), item.value]));
    config.models = models.value.map(({ type, ...model }) => model);
  }
  return config;
}

async function fetchModels() {
  if (busy.value || !presetReady.value || props.kind !== "text") return;
  const request = new AbortController();
  fetchRequest = request;
  fetching.value = true;
  localError.value = "";
  try {
    if (formRules.value.length && !formApi.value) throw new Error(translate("请等待供应商表单加载完成"));
    const { apiUrl, protocol, apiKey, headers } = currentConfig();
    if (!apiUrl) throw new Error(translate("请填写接口地址"));
    const results = await props.request<{ id: string; label: string; icon?: string; contextWindow?: number; maxOutputTokens?: number }[]>({
      method: "POST", url: "/api/providers/models", signal: request.signal, timeout: 35000,
      data: { apiUrl, protocol, apiKey: typeof apiKey === "string" ? apiKey.trim() : "", headers },
    });
    if (request.signal.aborted || !visible.value) return;
    if (!results.length) throw new Error(translate("未获取到模型"));
    fetchedModels.value = results.map(model => ({ ...model, type: "text" }));
  } catch (cause) {
    if (!request.signal.aborted) localError.value = cause instanceof Error ? cause.message : translate("获取模型列表失败，请检查连接配置");
  } finally {
    if (fetchRequest === request) { fetchRequest = undefined; fetching.value = false; }
  }
}

function stopModelRequests() {
  fetchRequest?.abort();
  fetchRequest = undefined;
  fetching.value = false;
  fetchedModels.value = undefined;
  testModelId.value = "";
}

function useGeneratedSource(code: string) {
  sourceRead++;
  fileName.value = "";
  method.value = "code";
  source.value = code;
  localError.value = "";
}

async function inspectSource(nextModels?: MediaProviderModel[]) {
  const fromUrl = method.value === "url";
  if (busy.value || !presetReady.value || !(fromUrl ? sourceUrl.value : source.value).trim()) return;
  inspectionRequest?.abort();
  const request = new AbortController();
  inspectionRequest = request;
  inspecting.value = true;
  localError.value = "";
  try {
    if (fromUrl) {
      const result = await props.request<{ source: string }>({
        method: "POST", url: "/api/multiTenant/models/providers/download", data: { url: sourceUrl.value.trim() }, signal: request.signal, timeout: 35000,
      });
      if (request.signal.aborted || !visible.value) return;
      useGeneratedSource(result.source);
    }
    // 改写媒体模型只需要源码。新增时换过源码也不能把上一份草稿的连接凭据交给新供应商。
    const omitConnection = props.kind === "media" && (nextModels !== undefined || (!props.initial && !inspected.value));
    let config: ProviderConfiguration["config"] = omitConnection ? {} : description.value ? currentConfig() : clone(draft.value.config);
    if (props.kind === "text" && source.value !== inspectedSource.value) {
      const { apiUrl, protocol, models: previousModels, headers, maxRequestImageBytes, maxRequestBytes, ...connectionConfig } = config;
      config = connectionConfig;
    }
    const parsed = await props.inspect({ kind: props.kind, source: source.value, config, ...(nextModels ? { models: nextModels } : {}) }, request.signal);
    if (request.signal.aborted || !visible.value) return;
    if (props.initial && (parsed.id !== props.initial.id || parsed.kind !== props.initial.kind)) throw new Error(translate("不能修改已有供应商的 ID"));
    // 媒体模型存放在源码里。只在服务端改写并校验成功后更新草稿，保留正在编辑的连接表单。
    if (nextModels) {
      if (!parsed.source) throw new Error(translate("未返回更新后的供应商代码"));
      source.value = inspectedSource.value = parsed.source;
      models.value = clone(parsed.models);
      description.value = parsed;
      return;
    }
    applyDescription(parsed);
  } catch (cause) {
    if (!request.signal.aborted) localError.value = cause instanceof Error ? cause.message : translate("解析供应商失败");
  } finally { if (inspectionRequest === request) { inspectionRequest = undefined; inspecting.value = false; } }
}

async function removeModel(index: number) {
  if (busy.value || !presetReady.value || !models.value[index]) return;
  const next = models.value.filter((_, position) => position !== index);
  if (props.kind === "media") await inspectSource(next);
  else models.value = next;
}

function editModel(index?: number) {
  if (busy.value || !presetReady.value) return;
  editingIndex.value = index;
  if (props.kind === "media") { mediaEditorVisible.value = true; return; }
  const model = index === undefined ? undefined : models.value[index];
  const original: Partial<MediaProviderModel> = model ?? {};
  const { id, label, type, contextWindow, maxOutputTokens, reasoningEfforts, ...extra } = original;
  textModelExtra = extra;
  reasoningMode.value = reasoningEfforts === undefined ? "inherit" : reasoningEfforts === false ? "disabled" : "custom";
  efforts.value = Object.fromEntries(Object.entries(reasoningEfforts || {}).map(([level, value]) => [level, value ?? ""]));
  textModel.value = { id: String(id ?? ""), label: String(label ?? ""), ...(typeof contextWindow === "number" ? { contextWindow } : {}), ...(typeof maxOutputTokens === "number" ? { maxOutputTokens } : {}) };
  modelError.value = "";
  textEditorVisible.value = true;
}

function setReasoningLevel(level: string, enabled: boolean) {
  if (enabled) efforts.value[level] = level === "off" ? "" : level;
  else delete efforts.value[level];
}

function saveTextModel() {
  const id = textModel.value.id.trim();
  const label = textModel.value.label.trim() || id;
  if (!id) { modelError.value = translate("请填写模型 ID"); return; }
  if (models.value.some((model, index) => index !== editingIndex.value && model.id === id)) { modelError.value = translate("模型 ID 不能重复"); return; }
  const { contextWindow, maxOutputTokens } = textModel.value;
  if ([contextWindow, maxOutputTokens].some(value => value != null && (!Number.isSafeInteger(value) || value < 1))) { modelError.value = translate("模型配置无效"); return; }
  const levels = Object.entries(efforts.value);
  if (reasoningMode.value === "custom") {
    if (!levels.some(([level]) => level !== "off")) { modelError.value = translate("请至少启用一个思考档位，或选择继承目录 / 禁用"); return; }
    if (levels.some(([level, value]) => level !== "off" && !value.trim())) { modelError.value = translate("思考档位接口值不能为空，只有 off 可以留空"); return; }
  }
  const model: MediaProviderModel = { ...textModelExtra, id, label, type: "text",
    ...(reasoningMode.value === "inherit" ? {} : { reasoningEfforts: reasoningMode.value === "disabled" ? false
      : Object.fromEntries(levels.map(([level, value]) => [level, value.trim() || null])) }),
    ...(contextWindow != null ? { contextWindow } : {}), ...(maxOutputTokens != null ? { maxOutputTokens } : {}) };
  updateModel(models.value, model);
  textEditorVisible.value = false;
}

function updateModel(items: MediaProviderModel[], model: MediaProviderModel) {
  const index = editingIndex.value;
  if (index === undefined) {
    items.push(model);
    return;
  }
  // 供应商报价只对原模型有效，改名不影响报价，改 ID 或类型时不能沿用。
  const previous = items[index];
  if (previous?.id !== model.id || previous.type !== model.type) delete model.upstreamPrice;
  items[index] = model;
}

async function saveMediaModel(model: MediaProviderModel) {
  const next = clone(models.value);
  updateModel(next, model);
  await inspectSource(next);
}

async function saveProvider() {
  if (busy.value || !presetReady.value) return;
  validating.value = true;
  localError.value = "";
  try {
    if (method.value !== "manual" && !inspected.value) throw new Error(translate("请先解析修改后的供应商代码"));
    const id = draft.value.id.trim();
    const label = draft.value.label.trim();
    if (!id || !label) throw new Error(translate("请填写供应商 ID 和显示名称"));
    const api = formApi.value;
    if (formRules.value.length && !api) throw new Error(translate("请等待供应商表单加载完成"));
    const fields = formRules.value.length ? await readValidatedForm(api) : formValues.value;
    if (!fields || !visible.value || api !== formApi.value || props.saving) return;
    const config = currentConfig(fields);
    if (props.kind === "text" && !textConnection.value.apiUrl.trim()) throw new Error(translate("请填写接口地址"));
    emit("save", { kind: props.kind, id, label, ...(method.value === "manual" ? {} : { source: source.value }), config });
  } catch (cause) { localError.value = cause instanceof Error ? cause.message : translate("保存供应商失败"); }
  finally { validating.value = false; }
}

function stopInspection() { const pending = inspectionRequest; inspectionRequest = undefined; inspecting.value = false; pending?.abort(); }
function closeEditor() {
  stopInspection();
  stopPresetRequests();
  stopModelRequests();
  sourceRead++;
  formApi.value = undefined;
  mediaEditorVisible.value = textEditorVisible.value = false;
  draft.value.config = {};
  formValues.value = {};
  textConnection.value.apiKey = "";
  headerRows.value = [];
}
onBeforeUnmount(closeEditor);
</script>

<style lang="scss" src="@toonflow/provider-web/providerDialog.scss"></style>

<style lang="scss" scoped>
.providerContent {
  padding-inline-end: 12px;

  &.providerStatus { display: flex; flex-direction: column; align-items: flex-start; gap: 12px; }

  .providerForm {
    .afterAssistant { margin-top: 24px; }
    .modelActions { display: flex; flex-wrap: wrap; gap: 8px; .el-button { margin-left: 0; } }
    .readmeText { margin: 0 0 20px; color: var(--el-text-color-regular); line-height: 1.7; white-space: pre-wrap; }
    .sourceSection {
      margin-bottom: 20px;

      > summary { width: fit-content; margin-bottom: 12px; color: var(--el-text-color-regular); cursor: pointer; font-weight: 500; }
      .fileRow { display: flex; gap: 8px; width: 100%; .el-input { flex: 1; min-width: 0; } }
      .inspectRow { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
      :deep(textarea) { font-family: ui-monospace, monospace; font-size: 13px; line-height: 1.6; }
    }
    .formGrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 20px; }
    .el-select { width: 100%; }
    .requestHeaders .headersEditor {
      width: 100%;

      .headerRow { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr) auto; gap: 8px; margin-bottom: 8px; }
    }
  }
  .formError { margin-top: 16px; }
}
.modelTestBody { height: min(660px, calc(100dvh - 160px)); min-height: 0; }
.textModelForm {
  .modelLimits { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; .el-input-number { width: 100%; } }
  .reasoningSettings {
    display: grid;
    gap: 8px;
    margin-bottom: 12px;
    .reasoningRow { display: grid; grid-template-columns: 145px minmax(0, 1fr); align-items: center; }
  }
}
@media (max-width: 560px) {
  .providerContent .providerForm { .formGrid, .requestHeaders .headersEditor .headerRow { grid-template-columns: minmax(0, 1fr); } }
  .textModelForm .modelLimits { grid-template-columns: minmax(0, 1fr); }
}
</style>
