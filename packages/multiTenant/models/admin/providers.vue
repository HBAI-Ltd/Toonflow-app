<template>
  <article class="adminPage providersPage">
    <div class="pageActions">
      <el-button size="small" text :icon="IconRefresh" :loading="loading" :disabled="busy" @click="reload">{{ translate("刷新") }}</el-button>
      <el-button size="small" type="primary" :icon="IconPlus" :disabled="busy || !loaded" @click="openProvider()">{{ translate("添加供应商") }}</el-button>
    </div>
    <p class="pageDescription">{{ translate("登录 Toonflow 即可同步文本和媒体模型，其他供应商按分类添加。连接后，在「模型路由」选择成员可用的模型。") }}</p>
    <el-alert v-if="requestError" :title="requestError" type="error" :closable="false" showIcon />
    <el-tabs v-model="activeTab" class="kindTabs">
      <el-tab-pane :label="translate('文本供应商')" name="text" />
      <el-tab-pane :label="translate('媒体供应商')" name="media" />
    </el-tabs>
    <div v-if="loaded" class="providerTools">
      <el-input v-model="search" :prefixIcon="IconSearch" clearable :placeholder="translate('搜索供应商或模型')" :aria-label="translate('搜索供应商或模型')" />
      <routeLink v-if="cloudModelCount || tabProviders.some(item => item.models.length)" :to="{ name: 'multiTenantModels' }">{{ translate("前往模型路由") }}</routeLink>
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
              <el-text v-if="cloudConfigured" size="small" type="info">{{ t`${cloudModelCount} 个模型` }}</el-text>
            </div>
          </div>
          <el-space wrap>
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
              </div>
              <el-text class="providerId" size="small" type="info" :title="item.id">{{ item.id }}</el-text>
            </div>
          </div>
          <div class="providerFooter">
            <div class="providerMeta">
              <el-tag v-if="item.version" size="small" type="info" effect="plain">v{{ item.version }}</el-tag>
              <el-tag size="small" type="info" effect="plain">{{ item.source ? translate("TypeScript 供应商") : translate("手动连接") }}</el-tag>
              <el-text size="small" type="info">{{ t`${item.models.length} 个模型` }}</el-text>
            </div>
            <el-space class="itemActions" wrap>
              <el-button text :icon="IconPencil" :disabled="busy" @click="openProvider(item)">{{ translate("编辑") }}</el-button>
            </el-space>
          </div>
        </el-card>
      </div>
      <p v-if="!showOfficial && !visibleProviders.length" class="noMatch" role="status">
        {{ translate("当前分类没有匹配的供应商或模型") }}
        <el-button link type="primary" @click="search = ''">{{ translate("清空搜索") }}</el-button>
      </p>
    </section>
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
    <providerEditor v-model="editorVisible" :kind="editorKind" :initial="editingProvider" :saving="saving" :error="editorError" :inspect="inspectProvider" :listPresets="listPresets" :getPresetSource="getPresetSource" @save="saveProvider" />
  </article>
</template>

<script setup lang="ts">
import { computed, h, onBeforeUnmount, onMounted, reactive, ref, shallowRef } from "vue";
import { t, translate } from "@toonflow/i18n/vue";
import { IconPencil, IconPlus, IconRefresh, IconSearch } from "@tabler/icons-vue";
import toonflowLogo from "@toonflow/assets/logo.svg";
import { ElAlert, ElButton, ElCard, ElDialog, ElForm, ElFormItem, ElInput, ElMessage, ElMessageBox, ElSpace, ElTabPane, ElTabs, ElTag, ElText, vLoading } from "element-plus";
import providerEditor from "./providerEditor.vue";
import type { ProviderConfiguration, ProviderDescription, ProviderInspection, ProviderKind, ProviderPreset } from "./providerTypes";
import type { ManagedModelProvider, ProviderConfigurationSnapshot } from "../config";
import type { AdminRequest } from "@toonflow/multi-tenant-scaffold/admin/types";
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
import "element-plus/es/components/space/style/css";
import "element-plus/es/components/tab-pane/style/css";
import "element-plus/es/components/tabs/style/css";
import "element-plus/es/components/tag/style/css";
import "element-plus/es/components/text/style/css";

const props = defineProps<{ request: AdminRequest; enabled: boolean; saving: boolean; creationUrl: string }>();
const emit = defineEmits<{ sessionExpired: [] }>();
const providers = shallowRef<ManagedModelProvider[]>([]);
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
// 云端同步过来的模型（模型路由可选的 toonflowCloud 模型），按当前页签分文本与媒体计数。
type CloudModel = { target: string; type: string; modelId: string; label: string };
const cloudModels = shallowRef<CloudModel[]>([]);
const activeTab = ref<"text" | "media">("text");
const requestError = ref("");
const editorVisible = ref(false);
const editorKind = ref<ProviderKind>("text");
const editingProvider = shallowRef<ProviderDescription>();
const editorError = ref("");
const confirmingReload = ref(false);
const busy = computed(() => loading.value || saving.value || cloudSaving.value || confirmingReload.value || props.saving);
const search = ref("");
const tabProviders = computed(() => providers.value.filter(provider => provider.kind === activeTab.value));
const keyword = computed(() => search.value.trim().toLocaleLowerCase());
const matches = (value: string) => value.toLocaleLowerCase().includes(keyword.value);
const showOfficial = computed(() => matches("Toonflow") || matches(translate("官方"))
  || cloudModels.value.some(item => item.target === "toonflowCloud" && (item.type === "text") === (activeTab.value === "text") && (matches(item.modelId) || matches(item.label))));
const visibleProviders = computed(() => tabProviders.value.filter(item => matches(item.id) || matches(item.label)
  || item.models.some(model => matches(model.id) || matches(model.label))));
const cloudModelCount = computed(() => cloudModels.value.filter(item => item.target === "toonflowCloud" && (item.type === "text") === (activeTab.value === "text")).length);
const controller = new AbortController();
let closeReloadPrompt: (() => void) | undefined;

function providerKey(provider: Pick<ManagedModelProvider, "kind" | "id">) { return JSON.stringify([provider.kind, provider.id]); }
function applySnapshot(snapshot: ProviderConfigurationSnapshot) {
  providers.value = snapshot.providers;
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
  try {
    const result = await props.request<ProviderConfigurationSnapshot>({ method: "GET", url: "/api/multiTenant/models/providers/get", signal: controller.signal });
    if (!controller.signal.aborted) applySnapshot(result);
  } catch (cause) { if (!controller.signal.aborted) requestError.value = errorMessage(cause, translate("读取供应商配置失败")); }
  finally { loading.value = false; }
  await loadCloudModels();
}

// 模型数只用于展示，读取失败时不显示数量，不影响供应商列表。
async function loadCloudModels() {
  try { cloudModels.value = await props.request<CloudModel[]>({ method: "GET", url: "/api/multiTenant/models/available", signal: controller.signal }); }
  catch { if (!controller.signal.aborted) cloudModels.value = []; }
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

function openProvider(provider?: ManagedModelProvider) {
  if (busy.value || !loaded.value) return;
  editorKind.value = activeTab.value;
  editingProvider.value = provider ? JSON.parse(JSON.stringify(provider)) : undefined;
  editorError.value = "";
  editorVisible.value = true;
}

async function inspectProvider(input: ProviderInspection, signal: AbortSignal) {
  try { return await props.request<ManagedModelProvider>({ method: "POST", url: "/api/multiTenant/models/providers/inspect", data: input, signal }); }
  catch (cause) { throw new Error(errorMessage(cause, translate("解析供应商失败")), { cause }); }
}

async function listPresets(kind: ProviderKind, signal: AbortSignal) {
  try {
    return await props.request<ProviderPreset[]>({ method: "GET", url: "/api/multiTenant/models/providers/builtin/list", params: { kind: kind === "text" ? "language" : kind }, signal });
  } catch (cause) { throw new Error(errorMessage(cause, translate("读取供应商配置失败")), { cause }); }
}

async function getPresetSource(kind: ProviderKind, id: string, signal: AbortSignal) {
  try {
    const result = await props.request<{ source: string }>({ method: "GET", url: "/api/multiTenant/models/providers/builtin/source", params: { kind: kind === "text" ? "language" : kind, id }, signal });
    return result.source;
  } catch (cause) { throw new Error(errorMessage(cause, translate("读取供应商代码失败")), { cause }); }
}

async function saveProvider(provider: ProviderConfiguration) {
  if (busy.value || !loaded.value || !editorVisible.value) return;
  saving.value = true;
  editorError.value = "";
  try {
    const configurations: ProviderConfiguration[] = providers.value.map(item => ({ kind: item.kind, id: item.id, label: item.label, ...(item.source ? { source: item.source } : {}), config: item.config }));
    const previous = editingProvider.value;
    if (previous) {
      if (provider.kind !== previous.kind || provider.id !== previous.id) throw new Error(translate("不能修改已有供应商的 ID"));
      const index = configurations.findIndex(item => providerKey(item) === providerKey(previous));
      if (index < 0) throw new Error(translate("供应商配置已变更，请重新加载"));
      configurations.splice(index, 1, provider);
    } else {
      if (configurations.some(item => providerKey(item) === providerKey(provider))) throw new Error(translate("供应商 ID 不能重复"));
      configurations.push(provider);
    }
    const result = await props.request<ProviderConfigurationSnapshot>({ method: "PUT", url: "/api/multiTenant/models/providers/save", data: { providers: configurations, expectedRevision: revision.value }, signal: controller.signal });
    if (controller.signal.aborted) return;
    applySnapshot(result);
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
    await loadCloudModels();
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
