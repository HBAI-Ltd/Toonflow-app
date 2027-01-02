<template>
  <el-dialog
    v-model="visible"
    class="providerDialog"
    :title="provider ? '编辑供应商' : '添加供应商'"
    :width="provider ? 'min(760px, calc(100vw - 32px))' : 'min(960px, calc(100vw - 32px))'"
    alignCenter
    appendToBody
    destroyOnClose
    :closeOnClickModal="false"
    :closeOnPressEscape="!saving && !builtinSaving"
    :showClose="!saving && !builtinSaving"
    @closed="resetForm">
    <el-tabs v-if="!provider" v-model="addMode" class="providerTabs">
      <el-tab-pane label="内置供应商" name="builtin" :disabled="busy" />
      <el-tab-pane label="自定义供应商" name="custom" :disabled="busy" />
    </el-tabs>
    <div class="providerLayout" :class="{ providerEditing: !!provider || addMode === 'custom' }">
      <aside v-if="!provider && addMode === 'builtin'" class="providerSidebar" aria-label="选择厂商">
        <button
          v-for="item in vendors"
          :key="item.id"
          class="providerItem"
          type="button"
          :title="item.description || item.name"
          :disabled="busy"
          :aria-pressed="addMode === 'builtin' && selectedProvider === item.id"
          @click="selectedProvider = item.id">
          <modelIcon :model="item.id" :size="18" />
          <span>{{ item.name }}</span>
        </button>
      </aside>
      <el-scrollbar class="providerDetails">
        <template v-if="!provider && addMode === 'builtin'">
          <section class="builtinNotice">
            <el-text type="info" size="small">
              内置供应商来自在线渠道，需安装供应商代码；硅基流动与星辰MaaS模型服务平台属于 API 接入，请切换到「自定义供应商」页签。
            </el-text>
            <el-button text type="primary" size="small" @click="addMode = 'custom'">切换到自定义供应商</el-button>
          </section>
          <section v-if="listLoading || sourceLoading || listError || sourceError || !vendors.length" class="providerContent" :aria-busy="listLoading || sourceLoading">
            <el-text v-if="listLoading || sourceLoading" type="info">正在获取…</el-text>
            <template v-else-if="listError || sourceError">
              <el-alert :title="listError || sourceError" type="error" :closable="false" showIcon />
              <el-button @click="listError ? listRefresh++ : sourceRefresh++">重试</el-button>
            </template>
            <el-text v-else type="info">暂无供应商</el-text>
          </section>
          <addProviderDialog
            v-else
            ref="builtinForm"
            v-model="visible"
            :provider="activeProvider"
            v-model:saving="builtinSaving"
            v-model:fetching="builtinFetching" />
        </template>
        <section v-else class="providerContent">
          <el-form ref="providerForm" :model="form" :rules="rules" labelPosition="top" :disabled="saving" class="customProviderForm">
            <h4 class="sectionTitle">连接配置</h4>
            <el-form-item v-if="!provider" label="快速填入平台预设（可选）">
              <el-select
                :modelValue="presetId"
                clearable
                placeholder="选择平台预设，自动填入地址与协议"
                aria-label="选择平台预设"
                @update:modelValue="applyPreset">
                <el-option v-for="item in providerPresets" :key="item.id" :label="item.label" :value="item.id" />
              </el-select>
              <div class="presetHint" role="note">
                {{ presetHint || "选择平台预设只会填入地址与协议，仍需填写 API 密钥并获取模型列表；预设不包含模型名。" }}
              </div>
            </el-form-item>
            <div class="formGrid">
              <el-form-item label="Provider ID" prop="id">
                <el-input v-model="form.id" placeholder="例如 myProvider" />
                <div v-if="idConflict" class="fieldHint idConflict">该供应商标识已存在，请修改标识或直接编辑已有供应商</div>
              </el-form-item>
              <el-form-item label="显示名称" prop="label"><el-input v-model="form.label" placeholder="供应商的显示名称" /></el-form-item>
              <el-form-item label="API 地址" prop="apiUrl" required><el-input v-model="form.apiUrl" dir="ltr" placeholder="https://api.example.com/v1" /></el-form-item>
              <el-form-item label="API 协议" prop="protocol" required>
                <el-select v-model="form.protocol" aria-label="API 协议">
                  <el-option v-for="protocol in protocols" :key="protocol" :label="protocol" :value="protocol" />
                </el-select>
              </el-form-item>
            </div>
            <el-form-item label="API 密钥" prop="apiKey">
              <el-input v-model="form.apiKey" type="password" dir="ltr" showPassword autocomplete="off" placeholder="本地无鉴权服务可留空" />
            </el-form-item>
            <el-form-item label="自定义请求头" prop="headers" class="requestHeaders">
              <div class="headersEditor">
                <div v-for="item in form.headers" :key="item.key" class="headerRow">
                  <el-input v-model="item.name" class="headerName" dir="ltr" autocomplete="off" placeholder="请求头名称" aria-label="请求头名称" />
                  <el-input v-model="item.value" type="password" dir="ltr" showPassword autocomplete="off" placeholder="请求头值（可留空）" aria-label="请求头值" />
                  <el-button text type="danger" :icon="IconTrash" aria-label="删除请求头" @click="form.headers = form.headers.filter(header => header.key !== item.key)" />
                </div>
                <el-button text :icon="IconPlus" @click="addRequestHeader">添加请求头</el-button>
              </div>
            </el-form-item>
            <div class="modelHeader">
              <el-text tag="strong">模型列表</el-text>
              <el-button :icon="IconDownload" :loading="fetching" @click="fetchModels()">获取模型列表</el-button>
            </div>
            <div v-if="emptyResult" class="modelEmpty">
              <el-text type="info">该账号下没有可用模型，请确认账号权限或平台模型已开通</el-text>
              <el-button size="small" @click="fetchModels()">重试</el-button>
              <el-button size="small" @click="addManualModel">手动添加模型</el-button>
            </div>
            <div v-else-if="!models.length" class="modelEmpty">
              <el-text type="info">尚未添加任何模型，该供应商保存后不会出现在模型目录中</el-text>
            </div>
            <div class="modelList">
              <div v-for="item in models" :key="item.key" class="modelItem">
                <div class="modelRow">
                  <el-input v-model="item.id" placeholder="模型 ID" aria-label="模型 ID" />
                  <el-input v-model="item.label" placeholder="显示名称" aria-label="模型显示名称" />
                  <el-button
                    text
                    :icon="expandedModels.has(item.key) ? IconChevronUp : IconChevronDown"
                    :aria-expanded="expandedModels.has(item.key)"
                    aria-label="展开模型设置"
                    @click="expandedModels.has(item.key) ? expandedModels.delete(item.key) : expandedModels.add(item.key)" />
                  <el-button
                    text
                    type="danger"
                    :icon="IconTrash"
                    aria-label="删除模型"
                    @click="models = models.filter((model) => model.key !== item.key)" />
                </div>
                <div v-if="expandedModels.has(item.key)" class="modelSettings">
                  <div class="formGrid tokenSettings">
                    <el-form-item label="上下文窗口">
                      <el-input-number
                        v-model="item.contextWindow"
                        :min="1"
                        :max="Number.MAX_SAFE_INTEGER"
                        :precision="0"
                        controlsPosition="right"
                        placeholder="未设置"
                        aria-label="上下文窗口" />
                    </el-form-item>
                    <el-form-item label="最大输出 token">
                      <el-input-number
                        v-model="item.maxOutputTokens"
                        :min="1"
                        :max="Number.MAX_SAFE_INTEGER"
                        :precision="0"
                        controlsPosition="right"
                        placeholder="未设置"
                        aria-label="最大输出 token" />
                    </el-form-item>
                  </div>
                  <el-form-item class="reasoningMode" label="思考强度档位">
                    <el-select :modelValue="getReasoningMode(item)" aria-label="思考强度配置方式" @update:modelValue="setReasoningMode(item, $event)">
                      <el-option label="继承模型目录" value="inherit" />
                      <el-option label="禁用思考强度" value="disabled" />
                      <el-option label="自定义档位" value="custom" />
                    </el-select>
                  </el-form-item>
                  <div v-if="getReasoningMode(item) === 'custom'" class="reasoningSettings">
                    <div class="reasoningChoices" aria-label="支持的思考档位">
                      <el-checkbox
                        v-for="level in thinkingLevels"
                        :key="level"
                        class="reasoningChoice"
                        border
                        :modelValue="hasReasoningLevel(item, level)"
                        @update:modelValue="setReasoningLevel(item, level, !!$event)">
                        {{ thinkingLevelLabels[level] }}
                      </el-checkbox>
                    </div>
                    <el-text type="info" size="small">勾选支持的档位并填写接口值；off 可留空，不指定强度值。</el-text>
                    <div class="reasoningMappings">
                      <div v-for="level in thinkingLevels.filter(level => hasReasoningLevel(item, level))" :key="level" class="reasoningRow">
                        <div class="reasoningLevel">
                          <span>{{ thinkingLevelLabels[level] }}</span>
                          <span class="reasoningKey">{{ level }}</span>
                        </div>
                        <el-input
                          :modelValue="getReasoningValue(item, level)"
                          :placeholder="level === 'off' ? '留空使用协议默认值' : '接口值，例如 ' + level"
                          :aria-label="level + ' 接口值'"
                          @update:modelValue="setReasoningValue(item, level, $event)" />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <el-button class="manualAdd" :icon="IconPlus" @click="addManualModel">手动添加模型</el-button>
            <el-alert v-if="formError" :title="formError" type="error" :closable="false" showIcon />
          </el-form>
        </section>
      </el-scrollbar>
    </div>
    <template #footer>
      <el-button :disabled="saving || builtinSaving" @click="visible = false">取消</el-button>
      <el-button type="primary" :loading="saving || builtinSaving" :disabled="!provider && addMode === 'builtin' ? !builtinForm?.canSubmit : fetching" @click="submitProvider">
        {{ provider ? "保存修改" : "添加供应商" }}
      </el-button>
    </template>
  </el-dialog>
  <el-dialog v-model="resultsVisible" title="选择要添加的模型" width="min(680px, 92vw)" alignCenter appendToBody destroyOnClose>
    <el-input v-model="modelSearch" clearable :prefixIcon="IconSearch" placeholder="搜索模型 ID 或显示名称" aria-label="搜索模型" />
    <div class="modelResults">
      <el-auto-resizer>
        <template #default="{ height, width }">
          <el-table-v2
            :columns="resultColumns"
            :data="filteredModels"
            :width="width"
            :height="height"
            :rowHeight="38"
            :headerHeight="36"
            rowKey="id"
            fixed />
        </template>
      </el-auto-resizer>
    </div>
    <div class="resultHint">
      <el-text type="info">{{ filteredModels.length }} 个结果，已勾选 {{ selectedIds.size }} 个</el-text>
      <el-text type="info" size="small">勾选后点击「添加勾选的模型」才会写入供应商；直接关闭不会添加。</el-text>
    </div>
    <template #footer>
      <el-button @click="resultsVisible = false">取消</el-button>
      <el-button type="primary" :disabled="!selectedIds.size" @click="addSelectedModels">添加勾选的模型（{{ selectedIds.size }}）</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, h, onBeforeUnmount, reactive, ref, shallowRef, watch } from "vue";
import axios from "axios";
import { t } from "@toonflow/i18n/vue";
import { ElCheckbox, ElMessage, ElMessageBox, type FormInstance, type FormRules, type Column } from "element-plus";
import {
  IconPlus,
  IconDownload,
  IconTrash,
  IconChevronDown,
  IconChevronUp,
  IconSearch,
} from "@tabler/icons-vue";
import { saveSettings, customProviders, type CustomProvider, type CustomProviderModel } from "@/stores/settings";
import { useBuiltinProviders, type BuiltinLanguageProvider } from "@/lib/builtinProviders";
import { modelIcon } from "@toonflow/model-icons";
import { thinkingLevels, type ThinkingLevel, type ReasoningEfforts } from "@toonflow/server/modelReasoning";
import addProviderDialog from "./addProviderDialog.vue";

const props = defineProps<{ provider?: CustomProvider }>();
const visible = defineModel<boolean>({ default: false });
const addMode = ref<"builtin" | "custom">("builtin");
const { vendors, selectedProvider, activeProvider, listLoading, sourceLoading, listError, sourceError, listRefresh, sourceRefresh } = useBuiltinProviders<BuiltinLanguageProvider>(
  "language", () => visible.value && !props.provider && addMode.value === "builtin",
);
const builtinForm = ref<InstanceType<typeof addProviderDialog>>();
const builtinSaving = ref(false);
const builtinFetching = ref(false);
const busy = computed(() => saving.value || fetching.value || builtinSaving.value || builtinFetching.value);
const providerForm = ref<FormInstance>();
const form = reactive({ id: "", label: "", apiUrl: "", protocol: "openai-completions", apiKey: "", headers: [] as { key: string; name: string; value: string }[] });
const models = ref<(CustomProviderModel & { key: string })[]>([]);
const expandedModels = ref(new Set<string>());
const fetchedModels = shallowRef<CustomProviderModel[]>([]);
const selectedIds = ref(new Set<string>());
const modelSearch = ref("");
const saving = ref(false);
const thinkingLevelLabels: Record<ThinkingLevel, string> = { off: "关闭", minimal: "最小", low: "低", medium: "中", high: "高", xhigh: "极高", max: "最高" };
const protocols = ["openai-completions", "openai-responses", "anthropic-messages"];
type LanguageProviderPreset = {
  id: string;
  label: string;
  apiUrl: string;
  protocol: "openai-completions" | "openai-responses" | "anthropic-messages";
  requiresApiKey: boolean;
};
// ACT: 平台地址与协议来自官方文档；模型仍由用户填写 API Key 后实时获取，不预置可能过期的模型名。
const providerPresets: LanguageProviderPreset[] = [
  { id: "siliconflow", label: "硅基流动", apiUrl: "https://api.siliconflow.cn/v1", protocol: "openai-completions", requiresApiKey: true },
  { id: "xingchenMaas", label: "星辰MaaS模型服务平台", apiUrl: "https://maas-api.cn-huabei-1.xf-yun.com/v2", protocol: "openai-completions", requiresApiKey: true },
];
const presetId = ref("");
const presetHint = ref("");
const addedIds = computed(() => new Set(models.value.map((item) => item.id.trim())));
const idConflict = computed(() => {
  const id = form.id.trim().toLowerCase();
  if (!id) return false;
  const editingId = props.provider?.id.toLowerCase();
  return customProviders.value.some(provider => provider.id.toLowerCase() !== editingId && provider.id.toLowerCase() === id);
});
const filteredModels = computed(() => {
  const query = modelSearch.value.trim().toLowerCase();
  return query ? fetchedModels.value.filter((item) => `${item.id} ${item.label}`.toLowerCase().includes(query)) : fetchedModels.value;
});
const resultColumns = computed<Column[]>(() => [
  {
    key: "selection",
    width: 42,
    cellRenderer: ({ rowData }) =>
      h(ElCheckbox, {
        modelValue: selectedIds.value.has(rowData.id),
        disabled: addedIds.value.has(rowData.id),
        ariaLabel: t`选择 ${rowData.id}`,
        onChange: (value: boolean | string | number) => {
          if (value) selectedIds.value.add(rowData.id);
          else selectedIds.value.delete(rowData.id);
        },
      }),
  },
  { key: "id", dataKey: "id", title: "模型 ID", width: 240, flexGrow: 1 },
  { key: "label", dataKey: "label", title: "显示名称", width: 200, flexGrow: 1 },
]);
const resultsVisible = ref(false);
const fetching = ref(false);
const formError = ref("");
const emptyResult = ref(false);

type ProviderModelFetchFailureKind = "auth" | "notFound" | "unreachable" | "timeout" | "incompatible" | "conflict" | "unknown";
type ProviderModelFetchView = { kind: ProviderModelFetchFailureKind; message: string; retryable: boolean };

function describeModelFetchError(error: unknown): ProviderModelFetchView {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    const upstream = (error.response?.data as { message?: unknown } | undefined)?.message;
    if (status === 401 || status === 403) return { kind: "auth", message: "API 密钥无效或权限不足，请检查密钥后重试。", retryable: true };
    if (status === 404) return { kind: "notFound", message: "接口地址返回 404，请核对 API 基础地址与协议版本；可先手动添加模型名。", retryable: false };
    if (status === 409) return { kind: "conflict", message: "供应商标识已存在，请修改标识或直接编辑已有供应商。", retryable: false };
    if (!error.response) return { kind: "unreachable", message: "无法连接该地址，请检查网络、代理或 API 地址。", retryable: true };
    if (error.code === "ECONNABORTED" || error.name === "TimeoutError" || /timeout|超时/i.test(error.message)) {
      return { kind: "timeout", message: "请求超时，请检查网络后重试。", retryable: true };
    }
    if (status === 400) return { kind: "incompatible", message: "平台返回结构不兼容 OpenAI 模型列表，请确认协议与地址；可先手动添加模型名。", retryable: false };
    if (typeof upstream === "string" && upstream.trim()) return { kind: "unknown", message: upstream, retryable: true };
    return { kind: "unknown", message: "获取模型列表失败，请检查连接配置", retryable: true };
  }
  if (error instanceof Error && /参数错误|响应格式|data/i.test(error.message)) {
    return { kind: "incompatible", message: "平台返回结构不兼容 OpenAI 模型列表，请确认协议与地址；可先手动添加模型名。", retryable: false };
  }
  return { kind: "unknown", message: error instanceof Error && error.message ? error.message : "获取模型列表失败，请检查连接配置", retryable: true };
}
let request: AbortController | undefined;
const rules: FormRules = {
  id: [
    { required: true, message: "请输入 Provider ID", trigger: "blur" },
    { pattern: /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/, message: "仅支持字母、数字、点、下划线和短横线", trigger: "blur" },
  ],
  label: [{ required: true, whitespace: true, message: "请输入显示名称", trigger: "blur" }],
  apiUrl: [
    {
      validator: (_rule, value, callback) => {
        try {
          const url = new URL(value);
          if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
          callback();
        } catch {
          callback(new Error("请输入有效的 HTTP API 基础地址，不包含查询参数"));
        }
      },
      trigger: "blur",
    },
  ],
  headers: [{
    validator: (_rule, _value, callback) => {
      try { getProviderHeaders(); callback(); }
      catch (error) { callback(error as Error); }
    },
    trigger: "blur",
  }],
};

watch(visible, (value) => {
  if (value) {
    addMode.value = props.provider ? "custom" : "builtin";
    resetForm();
    if (props.provider) {
      const { models: providerModels, id, label, apiUrl, protocol, apiKey, headers } = props.provider;
      Object.assign(form, { id, label, apiUrl, protocol, apiKey });
      form.headers = Object.entries(headers ?? {}).map(([name, value]) => ({ key: crypto.randomUUID(), name, value }));
      models.value = providerModels.map((item) => ({ ...item, key: crypto.randomUUID() }));
    }
  }
}, { immediate: true });
watch([visible, addMode], ([isVisible, mode]) => {
  if (isVisible && mode === "custom") return;
  request?.abort();
  request = undefined;
  fetching.value = false;
  resultsVisible.value = false;
  formError.value = "";
  providerForm.value?.clearValidate();
}, { flush: "sync" });
onBeforeUnmount(() => request?.abort());
watch([() => form.id, () => form.apiUrl, () => form.protocol, () => form.apiKey], () => request?.abort());
watch(() => form.headers, () => request?.abort(), { deep: true });

function resetForm() {
  Object.assign(form, { id: "", label: "", apiUrl: "", protocol: "openai-completions", apiKey: "" });
  presetId.value = "";
  presetHint.value = "";
  form.headers = [];
  models.value = [];
  expandedModels.value = new Set();
  fetchedModels.value = [];
  selectedIds.value = new Set();
  modelSearch.value = "";
  formError.value = "";
}

function submitProvider() {
  return !props.provider && addMode.value === "builtin" ? builtinForm.value?.addProvider() : addProvider();
}

function applyPreset(id: string) {
  presetId.value = id;
  providerForm.value?.clearValidate(["id", "label", "apiUrl"]);
  if (!id) {
    presetHint.value = "";
    return;
  }
  const preset = providerPresets.find(item => item.id === id);
  if (!preset) return;
  Object.assign(form, { id: preset.id, label: preset.label, apiUrl: preset.apiUrl, protocol: preset.protocol });
  presetHint.value = "已填入地址与协议，请继续填写 API 密钥并获取模型列表。";
}

function addRequestHeader() {
  form.headers.push({ key: crypto.randomUUID(), name: "", value: "" });
}

function getProviderHeaders() {
  const entries: [string, string][] = [];
  const names = new Set<string>();
  for (const item of form.headers) {
    const name = item.name.trim();
    if (!name && /^[\t ]*$/.test(item.value)) continue;
    if (!name) throw new Error("请输入请求头名称");
    if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name)) throw new Error("请求头名称只能包含字母、数字和 HTTP 标记字符");
    if (names.has(name.toLowerCase())) throw new Error("请求头名称不能重复（不区分大小写）");
    if (!/^[\t\x20-\x7e\x80-\xff]*$/.test(item.value)) throw new Error("请求头值不能包含控制字符、换行或非 Latin1 字符");
    names.add(name.toLowerCase());
    entries.push([name, item.value]);
  }
  return entries.length ? Object.fromEntries(entries) : undefined;
}

async function fetchModels() {
  if (saving.value || fetching.value || !visible.value || addMode.value !== "custom") return;
  const preset = providerPresets.find(item => item.id === presetId.value);
  if (preset?.requiresApiKey && !form.apiKey.trim()) {
    formError.value = "请填写 API 密钥";
    return;
  }
  fetching.value = true;
  formError.value = "";
  const controller = new AbortController();
  request = controller;
  try {
    if (!(await providerForm.value?.validateField(["apiUrl", "headers"]).catch(() => false)) || controller.signal.aborted) return;
    const { data } = await axios.post(
      "/api/providers/models",
      { apiUrl: form.apiUrl.trim(), protocol: form.protocol, apiKey: form.apiKey.trim(), headers: getProviderHeaders() },
      { signal: controller.signal, timeout: 35000 }
    );
    if (controller.signal.aborted) return;
    if (data.code !== 200 || !Array.isArray(data.data)) throw new Error(data.message || "获取模型列表失败");
    fetchedModels.value = data.data;
    selectedIds.value = new Set();
    modelSearch.value = "";
    if (!data.data.length) {
      emptyResult.value = true;
      resultsVisible.value = false;
      return;
    }
    emptyResult.value = false;
    resultsVisible.value = true;
  } catch (error) {
    if (!controller.signal.aborted) {
      const view = describeModelFetchError(error);
      formError.value = presetId.value === "xingchenMaas" && (view.kind === "notFound" || view.kind === "incompatible")
        ? `${view.message} 可先手动添加模型名，或向平台核对模型列表接口路径。`
        : view.message;
    }
  } finally {
    if (request === controller) {
      request = undefined;
      fetching.value = false;
    }
  }
}

function addSelectedModels() {
  const added = new Set(addedIds.value);
  for (const item of fetchedModels.value) {
    if (selectedIds.value.has(item.id) && !added.has(item.id)) {
      models.value.push({ ...item, key: crypto.randomUUID() });
      added.add(item.id);
    }
  }
  resultsVisible.value = false;
}

function addManualModel() {
  const key = crypto.randomUUID();
  models.value.push({ key, id: "", label: "" });
}

function getReasoningMode(model: CustomProviderModel) {
  return model.reasoningEfforts === undefined ? "inherit" : model.reasoningEfforts === false ? "disabled" : "custom";
}

function setReasoningMode(model: CustomProviderModel, mode: string) {
  model.reasoningEfforts = mode === "inherit" ? undefined : mode === "disabled" ? false : {};
}

function hasReasoningLevel(model: CustomProviderModel, level: ThinkingLevel) {
  return !!model.reasoningEfforts && Object.hasOwn(model.reasoningEfforts, level);
}

function getReasoningValue(model: CustomProviderModel, level: ThinkingLevel) {
  return model.reasoningEfforts && model.reasoningEfforts[level] || "";
}

function setReasoningLevel(model: CustomProviderModel, level: ThinkingLevel, enabled: boolean) {
  const efforts = { ...(model.reasoningEfforts || {}) };
  if (enabled) efforts[level] = level === "off" ? null : level;
  else delete efforts[level];
  model.reasoningEfforts = efforts;
}

function setReasoningValue(model: CustomProviderModel, level: ThinkingLevel, value: string) {
  model.reasoningEfforts = { ...(model.reasoningEfforts || {}), [level]: level === "off" && !value ? null : value };
}

async function confirmZeroModelSave(): Promise<"save" | "backToSelection"> {
  try {
    await ElMessageBox.confirm(
      "该供应商不会出现在模型目录中。模型目录只展示已勾选保存的模型。",
      "未添加模型",
      { distinguishCancelAndClose: true, confirmButtonText: "仍然保存", cancelButtonText: "返回勾选模型", type: "warning" },
    );
    return "save";
  } catch (action) {
    if (action === "cancel") {
      if (fetchedModels.value.length > 0) {
        resultsVisible.value = true;
      } else {
        document.querySelector<HTMLElement>(".manualAdd")?.scrollIntoView({ block: "center", behavior: "smooth" });
      }
    }
    return "backToSelection";
  }
}

async function addProvider() {
  if (fetching.value) return;
  formError.value = "";
  if (saving.value || !(await providerForm.value?.validate().catch(() => false))) return;
  if (!visible.value || addMode.value !== "custom") return;
  if (form.id.toLowerCase() === "toonflow") {
    formError.value = "toonflow 为账号供应商保留 ID，请使用其他 ID";
    return;
  }
  const providerId = props.provider?.id;
  const ids = models.value.map((item) => item.id.trim());
  if (ids.some((id) => !id) || new Set(ids).size !== ids.length) {
    formError.value = "模型 ID 不能为空或重复";
    return;
  }
  if (
    models.value.some((item) =>
      [item.contextWindow, item.maxOutputTokens].some((value) => value != null && (!Number.isSafeInteger(value) || value < 1))
    )
  ) {
    formError.value = "token 限制必须为正整数或留空";
    return;
  }
  for (const item of models.value) {
    const efforts = item.reasoningEfforts;
    if (!efforts) continue;
    if (!Object.keys(efforts).some(level => level !== "off")) {
      formError.value = `${item.id} 请至少启用一个思考档位，或选择继承目录 / 禁用`;
      return;
    }
    if (Object.entries(efforts).some(([level, value]) => !(level === "off" && value === null) && (typeof value !== "string" || !value.trim()))) {
      formError.value = `${item.id} 的思考档位接口值不能为空，只有 off 可以留空`;
      return;
    }
  }
  if (models.value.length === 0) {
    const decision = await confirmZeroModelSave();
    if (decision === "backToSelection") return;
  }
  const savedWithoutModels = models.value.length === 0;
  saving.value = true;
  try {
    const updatedProvider = {
      ...form,
      label: form.label.trim(),
      apiUrl: form.apiUrl.trim(),
      apiKey: form.apiKey.trim(),
      headers: getProviderHeaders(),
      models: models.value.map(({ key, ...item }) => ({
        ...item,
        id: item.id.trim(),
        label: item.label.trim() || item.id.trim(),
        contextWindow: item.contextWindow ?? undefined,
        maxOutputTokens: item.maxOutputTokens ?? undefined,
        reasoningEfforts: item.reasoningEfforts
          ? Object.fromEntries(Object.entries(item.reasoningEfforts).map(([level, value]) => [level, value === null ? null : value.trim()])) as ReasoningEfforts
          : item.reasoningEfforts,
      })),
    };
    await saveSettings(settings => {
      const existing = settings.customProviders;
      if (existing !== undefined && !Array.isArray(existing)) throw new Error("已保存的供应商配置格式不正确");
      if (existing?.some(item => typeof item?.id === "string" && item.id !== providerId && item.id.toLowerCase() === updatedProvider.id.toLowerCase())) {
        throw new Error("Provider ID 已存在");
      }
      if (providerId && !existing?.some(item => item.id === providerId)) throw new Error("供应商已不存在");
      return { customProviders: providerId
        ? existing!.map(item => item.id === providerId ? { ...item, ...updatedProvider } : item)
        : [...(existing ?? []), updatedProvider] };
    });
    visible.value = false;
    if (savedWithoutModels) ElMessage.warning("已保存供应商，但未添加模型，该供应商不会出现在模型目录中");
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    formError.value = /Provider ID 已存在|已存在/.test(message)
      ? "该供应商标识已存在，请修改标识或直接编辑已有供应商"
      : message || "保存失败，请重试；当前填写的内容已保留";
  } finally {
    saving.value = false;
  }
}
</script>

<style lang="scss" src="../../providerDialog.scss"></style>

<style lang="scss" scoped>
.customProviderForm {
  .requestHeaders {
    .headersEditor {
      width: 100%;

      .headerRow {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr) auto;
        gap: 8px;
        margin-bottom: 8px;

        @media (max-width: 560px) {
          grid-template-columns: minmax(0, 1fr) auto;

          .headerName {
            grid-column: 1 / -1;
          }
        }
      }
    }
  }

  .formGrid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0 20px;

    .el-input-number {
      width: 100%;
    }
  }

  .modelHeader {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: 8px 0 16px;
  }

  .modelList {
    .modelItem {
      padding: 8px 0;
      border-bottom: 1px solid var(--el-border-color-lighter);

      .modelRow {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 28px 28px;
        align-items: center;
        gap: 8px;

        .el-button {
          margin: 0;
          padding: 4px;
        }
      }

      .modelSettings {
        display: grid;
        gap: 16px;
        margin-top: 12px;
        padding: 16px;
        border-radius: var(--el-border-radius-base);
        background: var(--el-fill-color-light);

        .tokenSettings {
          .el-form-item {
            margin-bottom: 0;
          }
        }

        .reasoningMode {
          margin-bottom: 0;
        }

        .reasoningSettings {
          display: grid;
          gap: 12px;

          .reasoningChoices {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(72px, 1fr));
            gap: 8px;

            .reasoningChoice {
              display: flex;
              justify-content: center;
              height: 32px;
              margin: 0;
              padding: 0 8px;
              background: var(--el-bg-color);
              border-color: var(--el-border-color);

              &.is-checked {
                border-color: var(--el-color-primary);
                background: var(--el-color-primary-light-9);
              }
            }
          }

          .reasoningMappings {
            display: grid;
            gap: 8px;

            .reasoningRow {
              display: grid;
              grid-template-columns: 112px minmax(0, 1fr);
              align-items: center;
              gap: 12px;

              .reasoningLevel {
                display: flex;
                align-items: center;
                gap: 8px;
                color: var(--el-text-color-primary);
                font-size: 13px;

                .reasoningKey {
                  color: var(--el-text-color-secondary);
                  font-size: 12px;
                }
              }

              @media (max-width: 420px) {
                grid-template-columns: minmax(0, 1fr);
                gap: 6px;
              }
            }
          }
        }
      }
    }
  }

  .manualAdd {
    width: 100%;
    margin: 16px 0;
  }

  @media (max-width: 560px) {
    .formGrid {
      grid-template-columns: 1fr;
    }
  }
}
.modelResults {
  height: min(420px, 55dvh);
  margin: 12px 0;
}

.presetHint,
.fieldHint {
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--el-text-color-secondary);
}

.fieldHint.idConflict {
  color: var(--el-color-danger);
}

.builtinNotice {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  padding: 10px 12px;
  margin-bottom: 8px;
  border-radius: 6px;
  background: var(--el-fill-color-light);
}

.modelEmpty {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  margin-bottom: 8px;
  border-radius: 6px;
  background: var(--el-fill-color-light);
}

.resultHint {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: 8px;
}
</style>
