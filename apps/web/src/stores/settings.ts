import axios from "axios";
import { normalizeLocale } from "@toonflow/i18n";
import { computed, nextTick, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { getNodeModelKey, invalidateNodeModels, readNodeModels, subscribeNodeModels } from "@toonflow/nodes-scaffold/nodeAi";
import { canvasShortcutFields, defaultCanvasShortcuts, getShortcutBindings, isShortcutAllowed, normalizeShortcut, type CanvasShortcuts } from "@/lib/canvasShortcuts";
import { normalizeNodeMenu, type StoredNodeMenuItem } from "@toonflow/server/nodeMenu";
import { nodeToolPermissionsSchema } from "@toonflow/tool-canvas/runtime";
import type { ReasoningEfforts, ThinkingLevel } from "@toonflow/server/modelReasoning";
import type { ProviderSources } from "@toonflow/server/channel";
import http from "@/lib/http";
import { toApiError } from "@/lib/apiError";
import { currentUser, publicWeb } from "@/stores/multiTenant";
import {
  resolveTextModelCatalogReason,
  type TextModelCatalogState,
  type TextModelIdentityContext,
} from "@/lib/textModelSelection";
import { resolveMasterQualityFlags } from "@/lib/qualityFlags";
import "element-plus/es/components/message/style/css";

export const settings = ref<Record<string, unknown>>({});
export const agentNodeToolPermissions = computed(() => nodeToolPermissionsSchema.parse(settings.value.agentNodeTools ?? {}));
// ACT: 页面在 loadSettings 完成后才挂载，加载标记仅保留在设置初始化与自动保存内部。
let settingsReady = false;
let saveQueue = Promise.resolve();
let applyingSettings = false;
let multiTenantVersion = 0;
let settingsRevision: number | undefined;

export const multiTenantEnabled = computed(() => settings.value.multiTenantEnabled === true);
/** 一句话成片质量开关的唯一读取结果；各面板只读此 computed。 */
export const masterQualityFlags = computed(() => resolveMasterQualityFlags(settings.value));

export function applyMultiTenantEnabled(enabled: boolean) {
  multiTenantVersion++;
  if (settings.value.multiTenantEnabled === enabled) return;
  const previous = applyingSettings;
  applyingSettings = true;
  try { settings.value = { ...settings.value, multiTenantEnabled: enabled }; }
  finally { applyingSettings = previous; }
}

export const settingsStorage = {
  getItem(key: string) {
    const stores = settings.value.stores as Record<string, unknown> | undefined;
    if (stores && Object.hasOwn(stores, key)) return JSON.stringify(stores[key]);
    if (publicWeb.value) return null;
    // ACT: 只迁移当前来源可读取的旧缓存，保留原值；不同端口的 localStorage 不能互读。
    const value = localStorage.getItem(key);
    if (value !== null) settingsStorage.setItem(key, value);
    return value;
  },
  setItem(key: string, value: string) {
    settings.value.stores = { ...(settings.value.stores as Record<string, unknown> | undefined), [key]: JSON.parse(value) };
  },
};

const lastTextModelKey = "toonflow:lastTextModel";
/** 记录用户最近一次实际使用的文本模型键，供流水线等自动任务沿用同一选择。 */
export function rememberLastTextModel(selection: string) {
  if (!selection) return;
  try {
    if (readLastTextModel() === selection) return;
    settingsStorage.setItem(lastTextModelKey, JSON.stringify(selection));
  } catch { /* 存储不可用时忽略，不影响对话发送 */ }
}

export function readLastTextModel(): string {
  try {
    const raw = settingsStorage.getItem(lastTextModelKey);
    const value = raw === null ? null : JSON.parse(raw);
    return typeof value === "string" ? value : "";
  } catch {
    return "";
  }
}

export const defaultUiSettings = { theme: "dark", language: "system", primaryColor: "#409eff", fontScale: 100, mobileScale: 75, radius: 8, startupAnimation: true };
export const uiSettings = computed(() => {
  const raw = settings.value.ui;
  const ui = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  return {
    language: normalizeLocale(ui.language) ?? "system" as const,
    theme: ui.theme === "light" || ui.theme === "dark" || ui.theme === "system" ? ui.theme : defaultUiSettings.theme,
    primaryColor: typeof ui.primaryColor === "string" && /^#[\da-f]{6}$/i.test(ui.primaryColor) ? ui.primaryColor : defaultUiSettings.primaryColor,
    fontScale: typeof ui.fontScale === "number" && Number.isFinite(ui.fontScale) ? Math.min(125, Math.max(85, ui.fontScale)) : defaultUiSettings.fontScale,
    mobileScale: typeof ui.mobileScale === "number" && Number.isFinite(ui.mobileScale) ? Math.min(100, Math.max(50, ui.mobileScale)) : defaultUiSettings.mobileScale,
    radius: typeof ui.radius === "number" && Number.isFinite(ui.radius) ? Math.min(16, Math.max(0, ui.radius)) : defaultUiSettings.radius,
    startupAnimation: ui.startupAnimation !== false,
  };
});

export function updateUiSettings(patch: Partial<typeof defaultUiSettings>) {
  const current = settings.value.ui;
  settings.value = { ...settings.value, ui: { ...(current && typeof current === "object" && !Array.isArray(current) ? current : {}), ...patch } };
}

export const generalSettings = computed(() => {
  const raw = settings.value.general;
  const general = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const shortcuts = general.canvasShortcuts && typeof general.canvasShortcuts === "object" && !Array.isArray(general.canvasShortcuts)
    ? general.canvasShortcuts as Record<string, unknown> : {};
  const savedBindings = new Map(canvasShortcutFields.flatMap(field => {
    const value = shortcuts[field.id];
    const binding = typeof value === "string" ? normalizeShortcut(value) : undefined;
    return binding !== undefined && isShortcutAllowed(field, binding) ? [[field.id, binding] as const] : [];
  }));
  return {
    nodeMenu: normalizeNodeMenu(general.nodeMenu),
    agentNotificationsEnabled: general.agentNotificationsEnabled !== false,
    assetFoldersExpanded: general.assetFoldersExpanded === true,
    canvasCompositingEnabled: general.canvasCompositingEnabled === true,
    canvasEdgeAnimationEnabled: general.canvasEdgeAnimationEnabled !== false,
    canvasEdgeColorMode: general.canvasEdgeColorMode === "none" || general.canvasEdgeColorMode === "custom" ? general.canvasEdgeColorMode : "theme",
    canvasEdgeColor: typeof general.canvasEdgeColor === "string" && /^#[\da-f]{6}$/i.test(general.canvasEdgeColor) ? general.canvasEdgeColor : defaultUiSettings.primaryColor,
    canvasShortcuts: Object.fromEntries(canvasShortcutFields.map(field => {
      if (savedBindings.has(field.id)) return [field.id, savedBindings.get(field.id)];
      const binding = defaultCanvasShortcuts[field.id];
      const conflicts = canvasShortcutFields.some(other => other.gesture === field.gesture
        && getShortcutBindings(savedBindings.get(other.id) ?? "").some(value => getShortcutBindings(binding).includes(value)));
      return [field.id, conflicts ? "" : binding];
    })) as CanvasShortcuts,
  };
});

export function updateGeneralSettings(patch: Omit<Partial<typeof generalSettings.value>, "nodeMenu"> & { nodeMenu?: StoredNodeMenuItem[] }) {
  const current = settings.value.general;
  settings.value = { ...settings.value, general: { ...(current && typeof current === "object" && !Array.isArray(current) ? current : {}), ...patch } };
}

export const privacySettings = computed(() => {
  const raw = settings.value.privacy;
  const privacy = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  return {
    dataCollectionEnabled: privacy.dataCollectionEnabled !== false,
    anonymousId: typeof privacy.anonymousId === "string" ? privacy.anonymousId : "",
  };
});

export type CustomProviderModel = { id: string; label: string; contextWindow?: number; maxOutputTokens?: number; reasoningEfforts?: ReasoningEfforts };
export type CustomProvider = { id: string; label: string; icon?: string; version?: string; apiUrl: string; apiKey: string; headers?: Record<string, string>; protocol: string; models: CustomProviderModel[] };
export const toonflowAccountToken = computed(() => {
  const account = settings.value.toonflowAccount as { token?: unknown } | null | undefined;
  return typeof account?.token === "string" ? account.token.trim() : "";
});
export const customProviders = computed<CustomProvider[]>(() => {
  const providers = Array.isArray(settings.value.customProviders) ? [...settings.value.customProviders] : [];
  const accountProvider = settings.value.toonflowProvider as CustomProvider | null | undefined;
  if (toonflowAccountToken.value && (accountProvider?.id === "Toonflow" || accountProvider?.id === "toonflow")) providers.unshift(accountProvider);
  return providers.filter((item): item is CustomProvider => !!item && typeof item.id === "string" && typeof item.label === "string" && Array.isArray(item.models)
    && item.models.every((model: CustomProviderModel) => !!model && typeof model.id === "string" && typeof model.label === "string"));
});

export const toonflowProviderLoading = ref(false);
export const toonflowProviderError = ref("");
let providerRequest: AbortController | undefined;

export async function refreshToonflowProvider() {
  providerRequest?.abort();
  toonflowProviderError.value = "";
  toonflowProviderLoading.value = false;
  const token = toonflowAccountToken.value;
  if (multiTenantEnabled.value || !token) { providerRequest = undefined; return; }
  const request = new AbortController();
  providerRequest = request;
  toonflowProviderLoading.value = true;
  try {
    const sources = await http<ProviderSources>({
      method: "GET", url: "/api/channel/provider/getSource", signal: request.signal,
      headers: { Authorization: `Bearer ${token}` },
    });
    request.signal.throwIfAborted();
    const { data } = await axios.post<{ code: number; data: { provider: CustomProvider }; message?: string }>(
      "/api/providers/account/install", { sources, token },
      { signal: request.signal, headers: { "x-toonflow-workspace": "1", Authorization: `Bearer ${token}` }, timeout: 45000 },
    );
    if (data.code !== 200 || data.data?.provider?.id !== "Toonflow") {
      throw Object.assign(new Error(data.message || "安装账号供应商失败"), {
        response: { status: data.code, data: { message: data.message } },
      });
    }
    await saveSettings(() => request.signal.aborted || multiTenantEnabled.value || toonflowAccountToken.value !== token
      ? undefined : { toonflowProvider: data.data.provider }, request.signal);
  } catch (error) {
    if (!request.signal.aborted && !multiTenantEnabled.value && toonflowAccountToken.value === token && !axios.isCancel(error)) {
      toonflowProviderError.value = toApiError(error, { source: "providerInstall" }).message || "安装账号供应商失败，请刷新重试";
    }
  } finally {
    if (providerRequest === request) { providerRequest = undefined; toonflowProviderLoading.value = false; }
  }
}

type ResolvedAiModel = { providerId: string; providerLabel: string; modelId: string; routeId?: string; label: string; contextWindow: number; reasoningLevels: ThinkingLevel[] };
const availableModels = ref<ResolvedAiModel[]>([]);
const modelCatalogLifetime = 30000;
let modelCatalogState = ref<TextModelCatalogState>({ status: "idle", hasSnapshot: false });
let modelIdentityVersion = 0;
let modelRefresh: Promise<void> | undefined;
export const textModelCatalog = computed<TextModelCatalogState>(() => ({ ...modelCatalogState.value }));
export const modelChoices = computed(() => availableModels.value.map(model => ({ ...model, value: getNodeModelKey(model) })));
// 自动选优尚未接入服务端时设置键不存在，入口按关闭处理，保持手动必选。
export const autoModelSelectionAvailable = computed(() => {
  const value = settings.value.autoModelSelection;
  if (value === true) return true;
  return !!value && typeof value === "object" && !Array.isArray(value) && (value as { enabled?: unknown }).enabled === true;
});

function applyModelReasoning(models: ResolvedAiModel[]) {
  availableModels.value = models;
}

function readModelIdentityContext(): TextModelIdentityContext {
  const accountProvider = settings.value.toonflowProvider as CustomProvider | null | undefined;
  return {
    publicWeb: publicWeb.value,
    multiTenantEnabled: multiTenantEnabled.value,
    loggedIn: !!currentUser.value || !!toonflowAccountToken.value,
    role: currentUser.value?.role,
    accountProviderLoading: toonflowProviderLoading.value,
    accountProviderInstalled: !!accountProvider && ["Toonflow", "toonflow"].includes(accountProvider.id),
    personalProviderCount: customProviders.value.filter(provider => !["Toonflow", "toonflow"].includes(provider.id)).length,
  };
}

function filterModelChoices(models: ResolvedAiModel[]) {
  const seen = new Set<string>();
  return models.filter(model => {
    if (!model || typeof model.providerId !== "string" || !model.providerId
      || typeof model.providerLabel !== "string" || !model.providerLabel
      || typeof model.modelId !== "string" || !model.modelId
      || typeof model.label !== "string" || !model.label) return false;
    const key = `${model.providerId}\u0000${model.modelId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function setModelCatalogState(patch: Partial<TextModelCatalogState>) {
  modelCatalogState.value = { ...modelCatalogState.value, ...patch };
}


async function refreshModelChoicesOnce(fresh: boolean, signal?: AbortSignal) {
  const snapshot = modelCatalogState.value;
  if (!fresh && snapshot.status === "ready" && snapshot.updatedAt && Date.now() - snapshot.updatedAt < modelCatalogLifetime) return;
  const version = modelIdentityVersion;
  setModelCatalogState({ status: "loading", reason: undefined });
  try {
    const raw = await readNodeModels<ResolvedAiModel>("language", signal, fresh);
    if (version !== modelIdentityVersion) return;
    const models = filterModelChoices(raw);
    if (raw.length && !models.length) {
      setModelCatalogState({ status: "failed", reason: "invalidResponse" });
      return;
    }
    applyModelReasoning(models);
    if (!models.length) {
      const context = readModelIdentityContext();
      if (context.accountProviderLoading && !context.multiTenantEnabled) {
        setModelCatalogState({ status: "loading", reason: undefined });
        return;
      }
      setModelCatalogState({
        status: "empty",
        reason: resolveTextModelCatalogReason(context),
        updatedAt: Date.now(),
        hasSnapshot: false,
      });
      return;
    }
    setModelCatalogState({ status: "ready", reason: undefined, updatedAt: Date.now(), hasSnapshot: true });
  } catch (error) {
    if (signal?.aborted) throw error;
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    setModelCatalogState({
      status: timedOut ? "timeout" : "failed",
      reason: timedOut ? "timedOut" : "networkFailed",
    });
    throw error;
  }
}

export function refreshModelChoices(fresh = false, signal?: AbortSignal): Promise<void> {
  if (modelRefresh) return modelRefresh;
  const wrapped = refreshModelChoicesOnce(fresh, signal).finally(() => {
    if (modelRefresh === wrapped) modelRefresh = undefined;
  });
  modelRefresh = wrapped;
  return wrapped;
}

export async function ensureModelChoices(): Promise<void> {
  const snapshot = modelCatalogState.value;
  if (snapshot.status === "ready" && snapshot.updatedAt && Date.now() - snapshot.updatedAt < modelCatalogLifetime) return;
  if (modelRefresh) return modelRefresh.catch(() => {});
  if (snapshot.status === "loading") return;
  await refreshModelChoices().catch(() => {});
}

subscribeNodeModels(type => {
  if (type !== "language" || !settingsReady) return;
  void refreshModelChoices(true).catch(() => {});
});

export async function loadSettings() {
  if (settingsReady) return;
  const { data, headers } = await axios.get("/api/settings/get", { headers: { "Cache-Control": "no-cache", "x-toonflow-workspace": "1" } })
    .catch((error: unknown) => { throw toApiError(error, { source: "startup" }); });
  if (settingsReady) return;
  if (data.code !== 200 || !data.data || typeof data.data !== "object" || Array.isArray(data.data)) {
    throw toApiError({ response: { status: data.code, data: { message: "读取设置失败" } } });
  }
  settings.value = data.data;
  settingsRevision = headers["x-toonflow-settings-revision"] === undefined ? undefined : Number(headers["x-toonflow-settings-revision"]);
  await refreshModelChoices();
  // 等初始化引发的监听执行完，再允许自动保存。
  await nextTick();
  settingsReady = true;
  void refreshToonflowProvider();
}

export function saveSettings(update?: (current: Record<string, unknown>) => Record<string, unknown> | undefined, signal?: AbortSignal) {
  // ACT: 队列内读取最新配置再计算变更，确认成功后发布；仅协调当前页面的保存。
  const saving = saveQueue.then(async () => {
    signal?.throwIfAborted();
    const patch = update?.(settings.value);
    if (update && !patch) return false;
    const requestedSettings = { ...settings.value, ...patch };
    const requestedMultiTenantVersion = multiTenantVersion;
    const providerFields = ["customProviders", "mediaProviderConfigs", "toonflowProvider"] as const;
    const requestedProviders = providerFields.map(field => JSON.stringify(requestedSettings[field]));
    const requestedNodeMenu = JSON.stringify(((patch?.general ?? settings.value.general) as { nodeMenu?: unknown } | undefined)?.nodeMenu);
    const { data, headers } = await axios.put<{ code: number; data: { customProviders?: CustomProvider[]; mediaProviderConfigs?: Record<string, unknown>; toonflowProvider?: CustomProvider | null; nodeMenu?: StoredNodeMenuItem[] | null; aiModels?: ResolvedAiModel[]; multiTenantEnabled?: boolean } | null }>(
      "/api/settings/save", { settings: requestedSettings, ...(settingsRevision === undefined ? {} : { expectedRevision: settingsRevision }) }, { signal, headers: { "x-toonflow-workspace": "1" } },
    ).catch((error: unknown) => {
      signal?.throwIfAborted();
      throw toApiError(error, { source: "request" });
    });
    signal?.throwIfAborted();
    if (data.code !== 200) throw toApiError({ response: { status: data.code, data: { message: "保存设置失败" } } });
    if (headers["x-toonflow-settings-revision"] !== undefined) settingsRevision = Number(headers["x-toonflow-settings-revision"]);
    if (typeof data.data?.multiTenantEnabled === "boolean" && requestedMultiTenantVersion === multiTenantVersion) {
      applyMultiTenantEnabled(data.data.multiTenantEnabled);
    }
    const savedPatch = { ...patch };
    delete savedPatch.multiTenantEnabled;
    providerFields.forEach((field, index) => {
      const value = data.data?.[field];
      const current = JSON.stringify(settings.value[field]);
      const changed = Object.hasOwn(savedPatch, field);
      if (value !== undefined && (changed || current === requestedProviders[index])
        && JSON.stringify(changed ? savedPatch[field] : settings.value[field]) !== JSON.stringify(value)) savedPatch[field] = value;
    });
    if (Object.keys(savedPatch).length) {
      applyingSettings = true;
      try { settings.value = { ...settings.value, ...savedPatch }; }
      finally { applyingSettings = false; }
    }
    if (data.data && Object.hasOwn(data.data, "nodeMenu")
      && requestedNodeMenu === JSON.stringify((settings.value.general as { nodeMenu?: unknown } | undefined)?.nodeMenu)
      && requestedNodeMenu !== JSON.stringify(data.data.nodeMenu ?? undefined)) {
      applyingSettings = true;
      try {
        const general = { ...(settings.value.general as Record<string, unknown> | undefined) };
        if (data.data.nodeMenu?.length) general.nodeMenu = data.data.nodeMenu;
        else delete general.nodeMenu;
        settings.value = { ...settings.value, general };
      } finally { applyingSettings = false; }
    }
    const accountChanged = Object.hasOwn(savedPatch, "toonflowProvider") || Object.hasOwn(savedPatch, "toonflowAccount");
    if (accountChanged || Object.hasOwn(savedPatch, "customProviders")) invalidateNodeModels("language");
    if (accountChanged) invalidateNodeModels("media");
    if (accountChanged || Object.hasOwn(savedPatch, "mediaProviderConfigs")) {
      window.dispatchEvent(new Event("toonflow:provider-config-changed"));
    }
    return true;
  });
  saveQueue = saving.then(() => {}, () => {});
  return saving;
}

watch(settings, () => {
  if (!settingsReady || applyingSettings) return;
  void saveSettings().catch(error => {
    ElMessage.error((error as { status?: number })?.status === 409
      ? "设置已更新，请重新读取后保存"
      : error instanceof Error && error.message ? error.message : "设置保存失败，请稍后重试");
  });
}, { deep: true, flush: "sync" });

watch([() => settings.value.toonflowAccount, multiTenantEnabled], () => {
  if (settingsReady) void refreshToonflowProvider();
}, { flush: "sync" });
watch([multiTenantEnabled, currentUser, toonflowAccountToken], () => {
  modelIdentityVersion++;
  modelCatalogState.value = { status: "idle", hasSnapshot: false };
  if (settingsReady) invalidateNodeModels("language");
}, { flush: "sync" });
/** 写入一句话成片质量开关；与现有自动保存队列一致，不改变保存接口结构。 */
export function updateMasterQualitySettings(patch: Record<string, unknown>) {
  const current = settings.value.oneClickMasterQuality;
  const base = current && typeof current === "object" && !Array.isArray(current)
    ? current as Record<string, unknown>
    : {};
  settings.value = { ...settings.value, oneClickMasterQuality: { ...base, ...patch } };
}
