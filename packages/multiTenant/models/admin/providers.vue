<template>
  <article class="adminPage providersPage">
    <slot :busy="busy" :loaded="loaded" :error="requestError || availableError" :cloudConfigured="cloudConfigured" :actions="setupActions">
    <div class="pageActions">
      <el-button size="small" text :icon="IconRefresh" :loading="loading" :disabled="busy" @click="reload">{{ translate("刷新") }}</el-button>
      <el-button size="small" type="primary" :icon="IconPlus" :disabled="busy || !loaded" @click="openProvider()">{{ translate("添加供应商") }}</el-button>
    </div>
    <p v-if="!setupStep" class="pageDescription">{{ translate("登录 Toonflow 即可同步文本和媒体模型，其他供应商按分类添加。连接后，在「模型路由」选择成员可用的模型。") }}</p>
    <el-alert v-if="requestError" :title="requestError" type="error" :closable="false" showIcon />
    <el-alert v-else-if="availableError" :title="availableError" type="warning" :closable="false" showIcon />
    <el-tabs v-if="!setupStep" v-model="activeTab" class="kindTabs">
      <el-tab-pane :label="translate('文本供应商')" name="text" />
      <el-tab-pane :label="translate('媒体供应商')" name="media" />
    </el-tabs>
    <div v-if="loaded && (!setupStep || tabProviders.length)" class="providerTools">
      <el-input v-model="search" :prefixIcon="IconSearch" clearable :placeholder="translate('搜索供应商或模型')" :aria-label="translate('搜索供应商或模型')" />
      <routeLink v-if="!setupStep && (cloudModels.length || tabProviders.some(item => item.models.length))" :to="{ name: 'multiTenantModels' }">{{ translate("前往模型路由") }}</routeLink>
    </div>
    <section v-loading="loading" class="providerList" :aria-busy="loading">
      <!-- 文本和媒体共用站点的 Toonflow 授权。 -->
      <el-card v-if="showOfficial" class="officialProvider" shadow="never">
        <div class="officialContent">
          <div class="officialMark" aria-hidden="true"><img class="officialLogo" :src="toonflowLogo" alt="" /></div>
          <div class="officialInfo">
            <div class="officialHeading">
              <el-text class="officialName" tag="strong">Toonflow</el-text>
              <el-tag size="small" type="success" effect="dark">{{ translate("官方") }}</el-tag>
            </div>
            <div class="officialMeta">
              <el-tag :type="cloudConfigured ? 'success' : 'info'" size="small" effect="plain">{{ cloudConfigured ? translate("已配置") : translate("未登录") }}</el-tag>
              <el-text v-if="cloudConfigured && !availableError" size="small" type="info">{{ t`${cloudModels.length} 个模型` }}</el-text>
              <providerSwitch v-if="cloudConfigured" label="Toonflow" :enabled="isEnabled(official)" :disabled="busy"
                :saving="isPending(official, 'switch')" @change="toggle(official, $event)" />
            </div>
          </div>
          <el-space wrap>
            <el-button v-if="cloudConfigured" plain :icon="IconEye" :disabled="busy || !!availableError" @click="catalogVisible = true">{{ translate("查看") }}</el-button>
            <el-button v-if="cloudConfigured" plain :icon="IconRefresh" :disabled="busy || !loaded" :loading="cloudSaving && !cloudVisible" @click="syncCloud()">{{ translate("同步模型") }}</el-button>
            <el-button type="primary" :plain="cloudConfigured" :disabled="busy || !loaded" @click="openCloud">{{ cloudConfigured ? translate("重新登录") : translate("登录 Toonflow") }}</el-button>
          </el-space>
        </div>
      </el-card>
      <div class="itemList">
        <el-card v-for="item in visibleProviders" :key="providerKey(item)" class="providerItem" shadow="never">
          <div class="providerHeader">
            <div v-if="item.icon" class="providerMark" aria-hidden="true">
              <img class="providerLogo" :src="item.icon" alt="" />
            </div>
            <div class="providerInfo">
              <div class="providerHeading">
                <el-text class="providerName" tag="strong">{{ item.label }}</el-text>
                <el-tag size="small" type="info" effect="plain">{{ translate("第三方") }}</el-tag>
              </div>
              <el-text class="providerId" size="small" type="info" :title="item.id">{{ item.id }}</el-text>
            </div>
            <providerSwitch :label="item.label" :enabled="isEnabled(item)" :disabled="busy" :saving="isPending(item, 'switch')" @change="toggle(item, $event)" />
          </div>
          <div class="providerFooter">
            <div class="providerMeta">
              <el-tag v-if="item.version" size="small" type="info" effect="plain">v{{ item.version }}</el-tag>
              <el-tag v-if="upgradeVersion(item)" size="small" type="warning" effect="plain">{{ t`可升级至 v${upgradeVersion(item)}` }}</el-tag>
              <el-tag size="small" type="info" effect="plain">{{ item.source ? translate("TypeScript 供应商") : translate("手动连接") }}</el-tag>
              <el-text size="small" type="info">{{ t`${item.models.length} 个模型` }}</el-text>
            </div>
            <el-space class="itemActions" wrap>
              <el-popconfirm v-if="upgradeVersion(item)" :title="item.kind === 'text' ? translate('升级会替换地址、请求头和模型列表，保留 API Key。确定升级？') : translate('升级会覆盖自定义代码和模型，保留连接配置。确定升级？')"
                :width="280" :confirmButtonText="translate('升级')" :cancelButtonText="translate('取消')" @confirm="updateProvider(item, 'upgrade')">
                <template #reference><el-button text type="warning" :icon="IconArrowUp" :disabled="busy" :loading="isPending(item, 'upgrade')">{{ translate("升级") }}</el-button></template>
              </el-popconfirm>
              <el-button v-if="item.kind === 'media' && item.modelsUrl" text :icon="IconDownload" :disabled="busy" :loading="isPending(item, 'fetch')" @click="updateProvider(item, 'fetch')">{{ translate("获取模型") }}</el-button>
              <el-button text :icon="IconPencil" :disabled="busy" @click="openProvider(item)">{{ item.kind === "media" ? translate("编辑模型") : translate("编辑") }}</el-button>
              <el-button v-if="item.kind === 'media'" text :icon="IconCode" :disabled="busy" @click="openProvider(item, true)">{{ translate("编辑代码") }}</el-button>
              <el-popconfirm :title="t`确定删除供应商「${item.label}」及其模型和连接配置？`" :width="270"
                :confirmButtonText="translate('删除')" :cancelButtonText="translate('取消')" confirmButtonType="danger" @confirm="manageProvider(item, 'remove')">
                <template #reference><el-button text type="danger" :icon="IconTrash" :disabled="busy" :loading="isPending(item, 'remove')">{{ translate("删除") }}</el-button></template>
              </el-popconfirm>
            </el-space>
          </div>
        </el-card>
      </div>
      <p v-if="!showOfficial && !visibleProviders.length" class="noMatch" role="status">
        {{ translate("当前分类没有匹配的供应商或模型") }}
        <el-button link type="primary" @click="search = ''">{{ translate("清空搜索") }}</el-button>
      </p>
    </section>
    </slot>
    <el-dialog v-model="cloudVisible" :title="translate('登录 Toonflow 账号')" width="min(420px, calc(100vw - 32px))" alignCenter appendToBody destroyOnClose
      :closeOnClickModal="false" :closeOnPressEscape="!cloudSaving" :showClose="!cloudSaving" @close="clearCloudLogin">
      <p class="cloudNote">{{ cloudConfigured ? translate("同步成功后，团队将使用本次登录账号的额度。同步失败会保留原授权。") : translate("登录后同步文本和媒体模型。团队调用时会消耗此账号的额度。") }}</p>
      <el-alert v-if="cloudError" class="cloudError" :title="cloudError" type="error" :closable="false" showIcon />
      <el-form id="providerCloudForm" labelPosition="top" :disabled="cloudSaving" @submit.prevent="syncCloud(true)">
        <el-form-item :label="translate('手机号或邮箱')" for="providerCloudAccount">
          <el-input id="providerCloudAccount" v-model="loginForm.userName" autocomplete="username" :maxlength="320" :placeholder="translate('请输入手机号或邮箱')" />
        </el-form-item>
        <el-form-item :label="translate('密码')" for="providerCloudPassword">
          <el-input id="providerCloudPassword" v-model="loginForm.password" type="password" showPassword autocomplete="current-password" :maxlength="4096" :placeholder="translate('请输入密码')" />
        </el-form-item>
        <el-form-item :label="translate('图形验证码')" for="providerCloudCaptcha" :error="captchaError">
          <div class="captchaRow">
            <el-input id="providerCloudCaptcha" v-model="loginForm.captcha" autocomplete="off" :maxlength="128" :placeholder="translate('请输入计算结果')" />
            <el-button class="captchaButton" :aria-label="translate('刷新图形验证码')" :title="translate('刷新图形验证码')" :loading="captchaLoading" @click="refreshCaptcha">
              <img v-if="captchaImage" :src="captchaImage" :alt="translate('图形验证码')" />
              <template v-else-if="!captchaLoading">{{ translate("获取验证码") }}</template>
            </el-button>
          </div>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button :disabled="cloudSaving" @click="cloudVisible = false">{{ translate("取消") }}</el-button>
        <el-button type="primary" nativeType="submit" form="providerCloudForm" :loading="cloudSaving" :disabled="busy || !loginReady">{{ translate("登录并同步") }}</el-button>
      </template>
    </el-dialog>
    <el-dialog v-model="catalogVisible" :title="activeTab === 'text' ? translate('Toonflow 文本模型') : translate('Toonflow 媒体模型')" width="min(760px, calc(100vw - 32px))" appendToBody alignCenter destroyOnClose>
      <el-table :data="cloudModels" maxHeight="60vh">
        <el-table-column prop="label" :label="translate('模型名称')" minWidth="160">
          <template #default="{ row }"><modelIcon :model="row.modelId" :src="row.icon" :size="18" aria-hidden="true" /> {{ row.label }}</template>
        </el-table-column>
        <el-table-column prop="modelId" :label="translate('模型 ID')" minWidth="200" />
        <el-table-column :label="translate('类型')" width="90">
          <template #default="{ row }">{{ translate(row.type === "text" ? "文本" : row.type === "image" ? "图片" : row.type === "video" ? "视频" : "音频") }}</template>
        </el-table-column>
      </el-table>
    </el-dialog>
    <providerEditor v-model="editorVisible" :kind="editorKind" :initial="editingProvider" :editCode="editCode" :saving="saving" :error="editorError" :inspect="inspectProvider" :listPresets="listNewPresets" :getPresetSource="getPresetSource" :request="request" @save="saveProvider" />
  </article>
</template>

<script setup lang="ts">
import { computed, h, inject, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from "vue";
import { t, translate } from "@toonflow/i18n/vue";
import { modelIcon } from "@toonflow/model-icons";
import { IconArrowUp, IconCode, IconDownload, IconEye, IconPencil, IconPlus, IconRefresh, IconSearch, IconTrash } from "@tabler/icons-vue";
import toonflowLogo from "@toonflow/assets/logo.svg";
import { ElAlert, ElButton, ElCard, ElDialog, ElForm, ElFormItem, ElInput, ElMessage, ElMessageBox, ElPopconfirm, ElSpace, ElTable, ElTableColumn, ElTabPane, ElTabs, ElTag, ElText, vLoading } from "element-plus";
import providerSwitch from "@toonflow/provider-web/providerSwitch";
import providerEditor from "./providerEditor.vue";
import type { ProviderChoice, ProviderConfiguration, ProviderDescription, ProviderInspection, ProviderKind, ProviderPreset } from "./providerTypes";
import { providerDisabled, type ManagedModelProvider, type ProviderAction, type ProviderConfigurationSnapshot, type ProviderIdentity } from "../config";
import type { AvailableModel } from "../types";
import { providerUpgradeKey, type AdminRequest, type AdminSetupStatus } from "@toonflow/multi-tenant-scaffold/admin/types";
import routeLink from "@toonflow/multi-tenant-scaffold/admin/routeLink";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/card/style/css";
import "element-plus/es/components/dialog/style/css";
import "element-plus/es/components/form/style/css";
import "element-plus/es/components/form-item/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/loading/style/css";
import "element-plus/es/components/message/style/css";
import "element-plus/es/components/message-box/style/css";
import "element-plus/es/components/popconfirm/style/css";
import "element-plus/es/components/table/style/css";
import "element-plus/es/components/space/style/css";
import "element-plus/es/components/tab-pane/style/css";
import "element-plus/es/components/tabs/style/css";
import "element-plus/es/components/tag/style/css";
import "element-plus/es/components/text/style/css";

const props = defineProps<{ request: AdminRequest; enabled: boolean; saving: boolean; creationUrl: string; setupStep?: string }>();
const emit = defineEmits<{ sessionExpired: []; catalog: [choices: ProviderChoice[], connectedKey?: string] }>();
const providers = shallowRef<ManagedModelProvider[]>([]);
const disabledProviders = shallowRef<ProviderIdentity[]>([]);
type CardAction = "switch" | "remove" | "upgrade" | "fetch";
const pending = shallowRef<{ key: string; action: CardAction }>();
const editCode = ref(false);
const catalogVisible = ref(false);
const revision = ref(0);
const loaded = ref(false);
const loading = ref(false);
const saving = ref(false);
const cloudSaving = ref(false);
const cloudConfigured = ref(false);
const cloudVisible = ref(false);
const cloudError = ref("");
const loginForm = reactive({ userName: "", password: "", captcha: "", originalCaptcha: "" });
const captchaImage = ref("");
const captchaLoading = ref(false);
const captchaError = ref("");
let captchaRequest: AbortController | undefined;
const loginReady = computed(() => !!loginForm.userName.trim() && !!loginForm.password && !!loginForm.captcha.trim()
  && !!loginForm.originalCaptcha && !captchaLoading.value);
const activeTab = ref<ProviderKind>(props.setupStep === "media" ? "media" : "text");
const official = computed(() => ({ id: "toonflow", kind: activeTab.value }));
const availableModels = shallowRef<AvailableModel[]>([]);
const availableError = ref("");
const tabModels = computed(() => availableModels.value.filter(item => (item.type === "text") === (activeTab.value === "text")));
const cloudModels = computed(() => tabModels.value.filter(item => item.target === "toonflowCloud"));
const requestError = ref("");
const editorVisible = ref(false);
const editorKind = ref<ProviderKind>("text");
const editingProvider = shallowRef<ProviderDescription>();
const editorError = ref("");
const confirmingReload = ref(false);
const busy = computed(() => loading.value || saving.value || cloudSaving.value || confirmingReload.value || props.saving || !!pending.value);
const setupStatus = computed<AdminSetupStatus>(() => {
  if (busy.value) return { busy: true };
  if (editorVisible.value) return { dirty: true, message: translate("请先保存或取消供应商编辑。") };
  if (cloudVisible.value) return { dirty: true, message: translate("请先完成或取消登录。") };
  if (!loaded.value || availableError.value) return { message: availableError.value || translate("无法确认可用模型，请刷新后重试。") };
  if (props.setupStep === "providers") return {};
  if (tabModels.value.some(model => !providerDisabled(disabledProviders.value, activeTab.value, model.providerId))) return {};
  return { message: activeTab.value === "text" ? translate("请先同步或添加至少一个文本模型。") : translate("请先同步或添加至少一个媒体模型。") };
});
defineExpose({ setupStatus });

const search = ref("");
const tabProviders = computed(() => providers.value.filter(provider => provider.kind === activeTab.value));
const keyword = computed(() => search.value.trim().toLocaleLowerCase());
const matches = (value: string) => value.toLocaleLowerCase().includes(keyword.value);
const showOfficial = computed(() => matches("Toonflow") || matches(translate("官方"))
  || cloudModels.value.some(item => matches(item.modelId) || matches(item.label)));
const visibleProviders = computed(() => tabProviders.value.filter(item => matches(item.id) || matches(item.label)
  || item.models.some(model => matches(model.id) || matches(model.label))));
const controller = new AbortController();
let closeReloadPrompt: (() => void) | undefined;

function providerKey(provider: ProviderIdentity) { return JSON.stringify([provider.kind, provider.id]); }
function isPending(item: ProviderIdentity, action: CardAction) {
  return pending.value?.action === action && pending.value.key === providerKey(item);
}
function isEnabled(provider: ProviderIdentity) { return !providerDisabled(disabledProviders.value, provider.kind, provider.id); }
const compareUpgrade = inject(providerUpgradeKey, undefined);
const latestVersions = shallowRef(new Map<string, string>());
function upgradeVersion(provider: ManagedModelProvider) {
  return compareUpgrade?.(provider.version, latestVersions.value.get(providerKey(provider))) ?? "";
}

watch([activeTab, providers], async ([tab, items], _, onCleanup) => {
  latestVersions.value = new Map();
  const kinds = props.setupStep === "providers"
    ? new Set(items.filter(item => item.source).map(item => item.kind))
    : compareUpgrade && items.some(item => item.kind === tab && item.version) ? [tab] : [];
  const request = new AbortController();
  onCleanup(() => request.abort());
  await Promise.all(Array.from(kinds, async kind => {
    try {
      const presets = await listPresets(kind, request.signal);
      if (request.signal.aborted) return;
      const versions = new Map(latestVersions.value);
      for (const item of presets) versions.set(providerKey({ kind, id: item.id }), item.version ?? "");
      latestVersions.value = versions;
    } catch { /* 与单机一致，离线时不提示升级，不影响已保存的供应商。 */ }
  }));
});

function applySnapshot(snapshot: ProviderConfigurationSnapshot) {
  providers.value = snapshot.providers;
  disabledProviders.value = snapshot.disabledProviders;
  revision.value = snapshot.revision;
  cloudConfigured.value = snapshot.cloudConfigured;
  loaded.value = true;
}
function errorMessage(cause: unknown, fallback: string) {
  if ((cause as { status?: number } | null)?.status === 401) emit("sessionExpired");
  return cause instanceof Error ? cause.message : fallback;
}

async function load() {
  loading.value = true;
  requestError.value = "";
  if (props.setupStep) loaded.value = false;
  try {
    const result = await props.request<ProviderConfigurationSnapshot>({ method: "GET", url: "/api/multiTenant/models/providers/get", signal: controller.signal });
    if (!controller.signal.aborted) applySnapshot(result);
  } catch (cause) { if (!controller.signal.aborted) requestError.value = errorMessage(cause, translate("读取供应商配置失败")); }
  if (loaded.value) await loadAvailableModels();
  loading.value = false;
}

// 引导以已保存且可供路由选择的模型为准，供应商可以尚未添加任何模型。
async function loadAvailableModels(connectedKey?: string) {
  if (controller.signal.aborted) return;
  availableError.value = "";
  try {
    const setup = props.setupStep === "providers";
    const params = setup ? undefined : { purpose: "providerManagement" };
    const models = await props.request<AvailableModel[]>({ method: "GET", url: "/api/multiTenant/models/available", params, signal: controller.signal });
    if (controller.signal.aborted) return;
    availableModels.value = models;
    if (setup) emit("catalog", providerChoices(models), connectedKey);
  } catch (cause) {
    if (controller.signal.aborted) return;
    availableModels.value = [];
    availableError.value = errorMessage(cause, translate("读取可用模型失败，请刷新后重试。"));
  }
}

// 官方登录覆盖两类模型。引导只接收公开标识和可用模型，不传出连接配置。
function providerChoices(models: AvailableModel[]): ProviderChoice[] {
  const officialDisabled = providerDisabled(disabledProviders.value, "text", "toonflow") && providerDisabled(disabledProviders.value, "media", "toonflow");
  const official: ProviderChoice = { key: "toonflow", id: "toonflow", label: "Toonflow", disabled: officialDisabled, models: [] };
  const choices = new Map<string, ProviderChoice>([[official.key, official]]);
  for (const provider of providers.value) {
    const key = providerKey(provider);
    choices.set(key, { key, id: provider.id, kind: provider.kind, label: provider.label, icon: provider.icon, disabled: !isEnabled(provider), models: [] });
  }
  for (const model of models) {
    const key = model.target === "toonflowCloud" ? official.key : providerKey({ id: model.providerId, kind: model.type === "text" ? "text" : "media" });
    choices.get(key)?.models.push(model);
  }
  return [...choices.values()];
}

function openCloud() {
  if (busy.value || !loaded.value) return;
  cloudVisible.value = true;
  void refreshCaptcha();
}

function clearCloudLogin() {
  captchaRequest?.abort();
  Object.assign(loginForm, { userName: "", password: "", captcha: "", originalCaptcha: "" });
  captchaImage.value = "";
  captchaError.value = "";
  cloudError.value = "";
}

async function refreshCaptcha() {
  if (!cloudVisible.value || controller.signal.aborted) return;
  captchaRequest?.abort();
  const request = new AbortController();
  captchaRequest = request;
  captchaLoading.value = true;
  captchaError.value = "";
  captchaImage.value = "";
  loginForm.captcha = "";
  loginForm.originalCaptcha = "";
  try {
    const result = await props.request<{ svg: string; captcha: string }>({ method: "GET", url: "/api/multiTenant/models/cloud/captcha", signal: request.signal });
    if (request.signal.aborted) return;
    captchaImage.value = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(result.svg)}`;
    loginForm.originalCaptcha = result.captcha;
  } catch (cause) {
    if (!request.signal.aborted) captchaError.value = errorMessage(cause, translate("获取图形验证码失败"));
  } finally {
    if (captchaRequest === request) captchaLoading.value = false;
  }
}

async function reload() {
  if (busy.value) return;
  if (editorVisible.value) {
    confirmingReload.value = true;
    try {
      await ElMessageBox.confirm(({ close }) => { closeReloadPrompt = close; return h("p", translate("重新加载会放弃当前编辑，是否继续？")); }, translate("重新加载"), {
        type: "warning", confirmButtonText: translate("重新加载"), cancelButtonText: translate("取消"), closeOnClickModal: false,
      });
    } catch { return; }
    finally { closeReloadPrompt = undefined; confirmingReload.value = false; }
    editorVisible.value = false;
  }
  if (!controller.signal.aborted) await load();
}

function openProvider(provider?: ManagedModelProvider, code = false, kind = activeTab.value) {
  if (busy.value || !loaded.value) return;
  editCode.value = code;
  editorKind.value = kind;
  editingProvider.value = provider ? JSON.parse(JSON.stringify(provider)) : undefined;
  editorError.value = "";
  editorVisible.value = true;
}

const setupActions = {
  reload, openCloud, syncCloud,
  builtin: (key: string) => latestVersions.value.has(key),
  add: (kind: ProviderKind) => openProvider(undefined, false, kind),
  edit(key: string) {
    const provider = providers.value.find(item => providerKey(item) === key);
    if (provider) openProvider(provider, false, provider.kind);
  },
};

async function inspectProvider(input: ProviderInspection, signal: AbortSignal) {
  try { return await props.request<ManagedModelProvider>({ method: "POST", url: "/api/multiTenant/models/providers/inspect", data: input, signal }); }
  catch (cause) { throw new Error(errorMessage(cause, translate("解析供应商失败")), { cause }); }
}

async function listPresets(kind: ProviderKind, signal: AbortSignal) {
  try {
    return await props.request<ProviderPreset[]>({ method: "GET", url: "/api/multiTenant/models/providers/builtin/list", params: { kind: kind === "text" ? "language" : kind }, signal });
  } catch (cause) { throw new Error(errorMessage(cause, translate("读取供应商配置失败")), { cause }); }
}

async function listNewPresets(kind: ProviderKind, signal: AbortSignal) {
  const presets = await listPresets(kind, signal);
  const configured = new Set(providers.value.filter(item => item.kind === kind).map(item => item.id));
  return presets.filter(item => !configured.has(item.id));
}

async function getPresetSource(kind: ProviderKind, id: string, signal: AbortSignal) {
  try {
    const result = await props.request<{ source: string }>({ method: "GET", url: "/api/multiTenant/models/providers/builtin/source", params: { kind: kind === "text" ? "language" : kind, id }, signal });
    return result.source;
  } catch (cause) { throw new Error(errorMessage(cause, translate("读取供应商代码失败")), { cause }); }
}

function toggle(item: ProviderIdentity, enabled: boolean) {
  if (isEnabled(item) !== enabled) void manageProvider(item, enabled ? "enable" : "disable");
}

async function runCardAction(item: ProviderIdentity, action: CardAction, update: () => Promise<string>) {
  if (busy.value || !loaded.value || editorVisible.value) return;
  pending.value = { key: providerKey(item), action };
  requestError.value = "";
  try {
    const message = await update();
    if (!controller.signal.aborted) ElMessage.success(message);
  } catch (cause) {
    if (!controller.signal.aborted) {
      requestError.value = errorMessage(cause, translate("更新供应商失败"));
      ElMessage.error(requestError.value);
    }
  } finally { pending.value = undefined; }
}

function manageProvider(item: ProviderIdentity, action: ProviderAction["action"]) {
  if (item.id === "toonflow" && action === "remove") return;
  return runCardAction(item, action === "remove" ? "remove" : "switch", async () => {
    const snapshot = await props.request<ProviderConfigurationSnapshot>({
      method: "POST", url: "/api/multiTenant/models/providers/manage",
      data: { kind: item.kind, id: item.id, action, expectedRevision: revision.value }, signal: controller.signal,
    });
    controller.signal.throwIfAborted();
    applySnapshot(snapshot);
    await loadAvailableModels();
    return translate(action === "remove" ? "供应商已删除" : action === "disable" ? "供应商已禁用" : "供应商已启用");
  });
}

async function persistProvider(provider: ProviderConfiguration, previous?: ProviderIdentity) {
  const configurations: ProviderConfiguration[] = providers.value.map(({ kind, id, label, source, config }) => ({ kind, id, label, source, config }));
  const index = configurations.findIndex(item => providerKey(item) === providerKey(provider));
  const { kind, id, label, source, config } = provider;
  const next = { kind, id, label, source, config };
  if (previous) {
    if (providerKey(previous) !== providerKey(provider)) throw new Error(translate("不能修改已有供应商的 ID"));
    if (index < 0) throw new Error(translate("供应商配置已变更，请重新加载"));
    configurations[index] = next;
  } else {
    if (index >= 0) throw new Error(translate("供应商 ID 不能重复"));
    configurations.push(next);
  }
  controller.signal.throwIfAborted();
  const result = await props.request<ProviderConfigurationSnapshot>({ method: "PUT", url: "/api/multiTenant/models/providers/save",
    data: { providers: configurations, expectedRevision: revision.value }, signal: controller.signal });
  controller.signal.throwIfAborted();
  applySnapshot(result);
  await loadAvailableModels(previous ? undefined : providerKey(provider));
}

async function upgradedProvider(item: ManagedModelProvider) {
  const source = await getPresetSource(item.kind, item.id, controller.signal);
  let config = item.config;
  if (item.kind === "text") {
    // 新版接管协议、请求头与模型，保留管理员填写的凭据。部分供应商需从账号单独获取模型。
    const { apiUrl, protocol, headers, models, maxRequestImageBytes, maxRequestBytes, ...connection } = config;
    config = connection;
  }
  const latest = await inspectProvider({ kind: item.kind, source, config }, controller.signal);
  if (!compareUpgrade?.(item.version, latest.version)) throw new Error(translate("没有可升级的供应商版本，请刷新后重试"));
  if (item.kind === "text" && !latest.models.length) latest.config.models = item.config.models;
  return latest;
}

function updateProvider(item: ManagedModelProvider, action: "upgrade" | "fetch") {
  if (action === "upgrade" ? !upgradeVersion(item) : !item.modelsUrl) return;
  return runCardAction(item, action, async () => {
    const next = action === "upgrade" ? await upgradedProvider(item) : await props.request<ManagedModelProvider>({
      method: "POST", url: "/api/multiTenant/models/providers/fetchModels", data: { id: item.id, expectedRevision: revision.value },
      timeout: 35000, signal: controller.signal,
    });
    await persistProvider(next, item);
    return translate(action === "upgrade" ? "供应商已升级" : "模型列表已更新");
  });
}

async function saveProvider(provider: ProviderConfiguration) {
  if (busy.value || !loaded.value || !editorVisible.value) return;
  saving.value = true;
  editorError.value = "";
  try {
    await persistProvider(provider, editingProvider.value);
    if (controller.signal.aborted) return;
    requestError.value = "";
    editorVisible.value = false;
    search.value = "";
    ElMessage.success(translate("供应商配置已保存"));
  } catch (cause) { if (!controller.signal.aborted) editorError.value = errorMessage(cause, translate("保存供应商失败")); }
  finally { saving.value = false; }
}

async function syncCloud(login = false) {
  if (busy.value || !loaded.value || (login ? !loginReady.value : !cloudConfigured.value)) return;
  cloudSaving.value = true;
  cloudError.value = "";
  requestError.value = "";
  const credentials = login ? { ...loginForm, userName: loginForm.userName.trim(), captcha: loginForm.captcha.trim() } : undefined;
  try {
    const result = await props.request<{ revision: number; cloudConfigured: boolean }>({
      method: "POST", url: "/api/multiTenant/models/cloud",
      // 渠道登录和获取供应商配置依次执行，单次超时为 20 秒。
      timeout: 45000,
      data: { ...(credentials ? { credentials } : {}), expectedRevision: revision.value }, signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    revision.value = result.revision;
    cloudConfigured.value = result.cloudConfigured;
    cloudVisible.value = false;
    ElMessage.success(translate("文本和媒体模型已同步"));
    await loadAvailableModels(login ? "toonflow" : undefined);
  } catch (cause) {
    if (controller.signal.aborted) return;
    const message = errorMessage(cause, translate("同步云端模型失败"));
    if (login) {
      cloudError.value = message;
      loginForm.password = "";
      void refreshCaptcha();
    } else {
      requestError.value = message;
    }
  } finally {
    cloudSaving.value = false;
  }
}

onMounted(load);
onBeforeUnmount(() => { closeReloadPrompt?.(); controller.abort(); clearCloudLogin(); providers.value = []; editingProvider.value = undefined; });
</script>

<style lang="scss" scoped src="@toonflow/provider-web/providerList.scss"></style>

<style lang="scss" scoped>
.providersPage {
  .providerTools {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 12px;
    .el-input { width: min(280px, 100%); }
    a { margin-inline-start: auto; color: var(--el-color-primary); text-decoration: none; font-size: 13px; &:hover { text-decoration: underline; } }
  }
  .noMatch { text-align: center; color: var(--el-text-color-secondary); }
  .kindTabs { margin-bottom: -12px; :deep(.el-tabs__header) { margin: 0; } }
  // 照单机的 Toonflow 官方供应商卡片（toonflowProviderCard）。
  .officialProvider {
    --el-card-padding: 20px;
    margin-bottom: 16px;
    border-color: color-mix(in srgb, var(--el-color-primary) 45%, var(--el-border-color-light));
    background: color-mix(in srgb, var(--el-color-primary) 10%, var(--el-bg-color-overlay));

    .officialContent {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 16px;

      .officialMark {
        display: grid;
        place-items: center;
        flex: 0 0 52px;
        height: 52px;
        border-radius: var(--ui-radius-large, 12px);
        background: color-mix(in srgb, var(--el-color-primary) 18%, var(--el-bg-color-overlay));

        .officialLogo { width: 36px; height: 36px; object-fit: contain; .dark & { filter: invert(1); } }
      }
      .officialInfo {
        display: grid;
        flex: 1;
        gap: 6px;
        min-width: 120px;

        .officialHeading, .officialMeta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
        .officialName { color: var(--el-text-color-primary); font-size: 16px; }
      }
    }
  }
}
.cloudError { margin-bottom: 12px; }
.cloudNote { margin: 0 0 16px; color: var(--el-text-color-regular); font-size: 13px; line-height: 1.6; }
.captchaRow {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 116px;
  align-items: center;
  gap: 10px;
  width: 100%;
  .captchaButton {
    height: 38px;
    padding: 0;
    overflow: hidden;
    img { display: block; width: 114px; height: 36px; object-fit: contain; background: white; }
  }
}
</style>
