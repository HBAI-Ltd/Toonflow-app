import axios from "axios";
import { defaultUiSettings, resolveUiSettings, scaleField } from "@/lib/appearance";
import { resolveThemeFile, type ThemeFile } from "@/lib/themeFile";
import { translate } from "@toonflow/i18n/vue";
import { computed, nextTick, ref, shallowRef, watch } from "vue";
import { ElMessage } from "element-plus";
import { emptyModelHint, getNodeModelKey, invalidateNodeModels, readNodeModels, refreshIdleNodeModels, subscribeNodeModels } from "@toonflow/nodes-scaffold/nodeAi";
import { canvasShortcutFields, defaultCanvasShortcuts, getShortcutBindings, isShortcutAllowed, normalizeShortcut, sharesShortcutGesture, type CanvasShortcuts } from "@/lib/canvasShortcuts";
import { resolveCanvasLayout } from "@/lib/canvasLayouts";
import { normalizeNodeMenu, type StoredNodeMenuItem } from "@toonflow/contracts/nodeMenu";
import { nodeToolPermissionsSchema } from "@toonflow/tool-canvas/runtime";
import type { ReasoningEfforts, ThinkingLevel } from "@toonflow/contracts/modelReasoning";
import type { ProviderSources } from "@toonflow/contracts/channel";
import http, { onChannelUnauthorized } from "@/lib/http";
import { currentUser, publicWeb, site } from "@/stores/multiTenant";
import "element-plus/es/components/message/style/css";

export const settings = ref<Record<string, unknown>>({});
export const agentNodeToolPermissions = computed(() => nodeToolPermissionsSchema.parse(settings.value.agentNodeTools ?? {}));
// ACT: 页面在 loadSettings 完成后才挂载，加载标记仅保留在设置初始化与自动保存内部。
let settingsReady = false;
let collabNameChannel: BroadcastChannel | undefined;
let saveQueue = Promise.resolve();
let applyingSettings = false;
let settingsRevision: number | undefined;
// 最近一次同步（读取或保存成功）时服务端设置的内容（stableText）：自动保存据此跳过没有变化的写入，保存冲突时据此找出本窗口改过的项。
let syncedText = "{}";
// 保存没收到明确结果时服务端可能已经写入，直到下一次同步成功前自动保存不按 syncedText 跳过。
let syncedUnsure = false;

// 标题栏的设置按钮打开当前页面自己的设置弹窗：首页和显示中的工作区各自登记，离开时注销。
export const settingsOpener = shallowRef<() => void>();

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

// 站点默认值只参与成员端读取，不把合并结果写进个人偏好。管理员的后台外观独立保存。
export const memberDefaults = computed(() => currentUser.value?.role === "user" ? site.value.defaults : undefined);

function effectiveSettings(group: "ui" | "general") {
  const personal = settings.value[group];
  return { ...memberDefaults.value?.[group], ...(isSettingsRecord(personal) ? personal : {}) };
}

// 一次移除所选个人偏好，读取时继续跟随站点或产品默认值。
export function resetPreferenceFields(fields: { group: "ui" | "general"; key: string }[]) {
  const next = { ...settings.value };
  for (const group of ["ui", "general"] as const) {
    const current = next[group];
    if (!isSettingsRecord(current)) continue;
    const patch = { ...current };
    for (const item of fields) if (item.group === group) delete patch[item.key];
    next[group] = patch;
  }
  settings.value = next;
}

// 主题文件只读取个人偏好，不让站点默认值向登录页或其他账号注入样式。
export const savedThemeFile = computed(() => {
  const ui = settings.value.ui;
  return isSettingsRecord(ui) ? resolveThemeFile(ui.themeFile) : undefined;
});
// 预览只参与渲染，不进入自动保存的设置快照。刷新、离开或超时仍使用已确认的倍率。
export const previewScale = ref<number>();
export const uiSettings = computed(() => {
  const ui = effectiveSettings("ui");
  if (previewScale.value !== undefined) ui[scaleField] = previewScale.value;
  return resolveUiSettings(ui, savedThemeFile.value);
});

export function updateUiSettings(patch: Partial<typeof defaultUiSettings> & { themeFile?: ThemeFile }) {
  const current = settings.value.ui;
  const ui = { ...(isSettingsRecord(current) ? current : {}), ...patch };
  if (ui.themeFile === undefined) delete ui.themeFile;
  settings.value = { ...settings.value, ui };
}

export const generalSettings = computed(() => resolveGeneralSettings(effectiveSettings("general")));
export const defaultEdgeGlowColor = "#56d4ff";

// 每项单独保存，成员可以只覆盖某一主题的底色，其他选项仍跟随站点。
export const canvasBackgroundFields = {
  light: { background: "canvasLightBackground", pattern: "canvasLightPattern", color: "canvasLightPatternColor" },
  dark: { background: "canvasDarkBackground", pattern: "canvasDarkPattern", color: "canvasDarkPatternColor" },
} as const;
export const defaultCanvasColors = {
  canvasLightBackground: "#f2f3f5",
  canvasLightPatternColor: "#b4bdca",
  canvasDarkBackground: "#141414",
  canvasDarkPatternColor: "#4c4d4f",
};

export function resolveCanvasPattern(value: unknown): "none" | "dots" | "lines" {
  return value === "none" || value === "lines" ? value : "dots";
}

function colorSetting(value: unknown, fallback: string) {
  return typeof value === "string" && /^#[\da-f]{6}$/i.test(value) ? value : fallback;
}

function integerSetting(value: unknown, min: number, max: number, fallback: number) {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

export function resolveGeneralSettings(general: Record<string, unknown>) {
  const shortcuts = general.canvasShortcuts && typeof general.canvasShortcuts === "object" && !Array.isArray(general.canvasShortcuts)
    ? general.canvasShortcuts as Record<string, unknown> : {};
  const savedBindings = new Map(canvasShortcutFields.flatMap(field => {
    const value = shortcuts[field.id];
    const binding = typeof value === "string" ? normalizeShortcut(value) : undefined;
    return binding !== undefined && isShortcutAllowed(field, binding) ? [[field.id, binding] as const] : [];
  }));
  return {
    nodeMenu: normalizeNodeMenu(general.nodeMenu),
    collabName: typeof general.collabName === "string" ? general.collabName.trim() : "",
    agentNotificationsEnabled: general.agentNotificationsEnabled !== false,
    assetFoldersExpanded: general.assetFoldersExpanded === true,
    canvasLayoutMode: resolveCanvasLayout(general.canvasLayoutMode),
    canvasCompositingEnabled: general.canvasCompositingEnabled === true,
    canvasWebglEdgesEnabled: general.canvasWebglEdgesEnabled !== false,
    canvasLightBackground: colorSetting(general.canvasLightBackground, defaultCanvasColors.canvasLightBackground),
    canvasLightPattern: resolveCanvasPattern(general.canvasLightPattern),
    canvasLightPatternColor: colorSetting(general.canvasLightPatternColor, defaultCanvasColors.canvasLightPatternColor),
    canvasDarkBackground: colorSetting(general.canvasDarkBackground, defaultCanvasColors.canvasDarkBackground),
    canvasDarkPattern: resolveCanvasPattern(general.canvasDarkPattern),
    canvasDarkPatternColor: colorSetting(general.canvasDarkPatternColor, defaultCanvasColors.canvasDarkPatternColor),
    canvasEdgeStyle: general.canvasEdgeStyle === "dashed" ? "dashed" as const : "glow" as const,
    canvasEdgeAnimationEnabled: general.canvasEdgeAnimationEnabled !== false,
    canvasEdgeGlowStyle: general.canvasEdgeGlowStyle === "smooth" ? "smooth" as const : "meteor" as const,
    canvasEdgeGlowColor: colorSetting(general.canvasEdgeGlowColor, defaultEdgeGlowColor),
    canvasEdgeGlowSize: integerSetting(general.canvasEdgeGlowSize, 1, 16, 1),
    canvasEdgeTrailLength: integerSetting(general.canvasEdgeTrailLength, 5, 80, 50),
    canvasEdgeFlowSpeed: integerSetting(general.canvasEdgeFlowSpeed, 25, 300, 100),
    canvasEdgeDensity: integerSetting(general.canvasEdgeDensity, 1, 6, 2),
    canvasConnectedNodeHighlightEnabled: general.canvasConnectedNodeHighlightEnabled !== false,
    canvasDimUnrelatedEnabled: general.canvasDimUnrelatedEnabled === true,
    canvasDimUnrelatedOpacity: integerSetting(general.canvasDimUnrelatedOpacity, 0, 100, 30),
    canvasEdgeColorMode: general.canvasEdgeColorMode === "none" || general.canvasEdgeColorMode === "custom" ? general.canvasEdgeColorMode : "theme",
    canvasEdgeColor: colorSetting(general.canvasEdgeColor, defaultUiSettings.primaryColor),
    canvasShortcuts: Object.fromEntries(canvasShortcutFields.map(field => {
      if (savedBindings.has(field.id)) return [field.id, savedBindings.get(field.id)];
      const binding = defaultCanvasShortcuts[field.id];
      const conflicts = canvasShortcutFields.some(other => sharesShortcutGesture(field, other)
        && getShortcutBindings(savedBindings.get(other.id) ?? "").some(value => getShortcutBindings(binding).includes(value)));
      return [field.id, conflicts ? "" : binding];
    })) as CanvasShortcuts,
  };
}

export function updateGeneralSettings(patch: Omit<Partial<typeof generalSettings.value>, "nodeMenu"> & { nodeMenu?: StoredNodeMenuItem[] }) {
  const current = settings.value.general;
  settings.value = { ...settings.value, general: { ...(current && typeof current === "object" && !Array.isArray(current) ? current : {}), ...patch } };
}

type MediaCostReminder = { remindersEnabled: boolean; reminderAmount: number };

function isSettingsRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// 比较内容用的序列化：对象的键排好序。多租户用 MySQL 时 json 列读回的键顺序和写入时不同，内容没变也不能当成改过。
export function stableText(value: unknown) {
  return JSON.stringify(value, (_key, item: unknown) => isSettingsRecord(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
}

export function getMediaCostReminder(providerId?: string): MediaCostReminder {
  const reminders = settings.value.mediaCostReminders;
  const saved = providerId !== undefined && isSettingsRecord(reminders) && Object.hasOwn(reminders, providerId) ? reminders[providerId] : undefined;
  const preference = isSettingsRecord(saved) ? saved : {};
  const amount = preference.reminderAmount;
  return {
    remindersEnabled: preference.remindersEnabled !== false,
    reminderAmount: typeof amount === "number" && Number.isFinite(amount) && amount >= 0 ? amount : 30,
  };
}

export async function saveMediaCostReminder(providerId: string, preference: MediaCostReminder) {
  if (typeof providerId !== "string" || !providerId.trim()) throw new Error("供应商 ID 无效");
  if (!preference || typeof preference.remindersEnabled !== "boolean" || !Number.isFinite(preference.reminderAmount) || preference.reminderAmount < 0) {
    throw new Error("当前供应商配置格式无效");
  }
  const { remindersEnabled, reminderAmount } = preference;
  await saveSettings(current => {
    const reminders = current.mediaCostReminders;
    if (reminders !== undefined && !isSettingsRecord(reminders)) throw new Error("媒体供应商配置格式无效");
    const saved = reminders && Object.hasOwn(reminders, providerId) ? reminders[providerId] : undefined;
    if (isSettingsRecord(saved) && saved.remindersEnabled === remindersEnabled && saved.reminderAmount === reminderAmount) return;
    return { mediaCostReminders: { ...reminders, [providerId]: { remindersEnabled, reminderAmount } } };
  });
}

function providerIds(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

export const disabledProviders = computed(() => {
  const raw = isSettingsRecord(settings.value.disabledProviders) ? settings.value.disabledProviders : {};
  return { text: providerIds(raw.text), media: providerIds(raw.media) };
});

export function setProviderEnabled(scope: "text" | "media", id: string, enabled: boolean) {
  return saveSettings(current => {
    const raw = isSettingsRecord(current.disabledProviders) ? current.disabledProviders : {};
    const ids = providerIds(raw[scope]).filter(item => item !== id);
    return { disabledProviders: { ...raw, [scope]: enabled ? ids : [...ids, id] } };
  });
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
export type CustomProvider = { id: string; label: string; icon?: string; version?: string; apiUrl: string; apiKey: string; headers?: Record<string, string>; protocol: string; cli?: string; models: CustomProviderModel[] };
const savedAccountToken = computed(() => {
  const account = settings.value.toonflowAccount as { token?: unknown } | null | undefined;
  return typeof account?.token === "string" ? account.token.trim() : "";
});
const expiredToken = ref("");
export const toonflowAccountToken = computed(() => savedAccountToken.value === expiredToken.value ? "" : savedAccountToken.value);

onChannelUnauthorized(authorization => {
  const token = toonflowAccountToken.value;
  if (publicWeb.value || !token || authorization !== `Bearer ${token}`) return;
  // 立即停用失效凭据，合并并发的 401。保存排队和冲突重放时都要核对账号，避免退出新会话。
  expiredToken.value = token;
  void saveSettings(() => !publicWeb.value && savedAccountToken.value === token ? { toonflowAccount: null } : undefined).then(saved => {
    if (saved) ElMessage.warning("账号登录已失效，请到账号与余额重新登录");
  }, () => {
    if (savedAccountToken.value === token) ElMessage.error("账号登录已失效，退出状态保存失败，请到账号与余额重新登录");
  });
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
  if (publicWeb.value || !token) { providerRequest = undefined; return; }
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
    if (data.code !== 200 || data.data?.provider?.id !== "Toonflow") throw new Error(data.message || "安装账号供应商失败");
    await saveSettings(() => request.signal.aborted || publicWeb.value || toonflowAccountToken.value !== token
      ? undefined : { toonflowProvider: data.data.provider }, request.signal);
  } catch (error) {
    if (!request.signal.aborted && !publicWeb.value && toonflowAccountToken.value === token) {
      toonflowProviderError.value = axios.isAxiosError<{ message?: string }>(error)
        ? error.response?.data?.message || "安装账号供应商失败，请刷新重试"
        : error instanceof Error ? error.message : "安装账号供应商失败，请刷新重试";
    }
  } finally {
    if (providerRequest === request) { providerRequest = undefined; toonflowProviderLoading.value = false; }
  }
}

export type ResolvedAiModel = { providerId: string; providerLabel: string; modelId: string; routeId?: string; label: string; tags?: { text: string; style: string }[]; icon?: string; contextWindow: number; reasoningLevels: ThinkingLevel[] };
const availableModels = ref<ResolvedAiModel[]>([]);
const modelRequests = ref(0);
const modelLoadFailed = ref(false);
let modelRequestId = 0;
let lastSuccessfulModelRequest = 0;
export const modelChoices = computed(() => availableModels.value.map(model => ({ ...model, value: getNodeModelKey(model) })));
export const modelChoicesLoading = computed(() => !modelChoices.value.length && modelRequests.value > 0);
export const modelChoicesStatus = computed(() => {
  if (modelChoicesLoading.value) return translate("加载中…");
  return !modelChoices.value.length && modelLoadFailed.value ? translate("读取模型失败，请稍后重试") : "";
});
export const missingModelHint = computed(() => modelChoicesStatus.value || (publicWeb.value && !modelChoices.value.length
  ? emptyModelHint("text") : translate("请先选择模型")));

export async function refreshModelChoices(signal?: AbortSignal) {
  // 后台只读个人偏好，模型管理走模块自己的接口，不加载创作端的模型选择器。
  if (currentUser.value?.role === "admin") return;
  const requestId = ++modelRequestId;
  modelRequests.value++;
  try {
    availableModels.value = await readNodeModels<ResolvedAiModel>("language", signal);
    lastSuccessfulModelRequest = Math.max(lastSuccessfulModelRequest, requestId);
    modelLoadFailed.value = false;
  } catch (error) {
    if (!signal?.aborted && requestId > lastSuccessfulModelRequest) modelLoadFailed.value = true;
    throw error;
  } finally {
    modelRequests.value--;
  }
}

subscribeNodeModels(type => {
  if (type !== "language" || !settingsReady) return;
  void refreshModelChoices().catch(error => { ElMessage.error(error instanceof Error ? error.message : "读取模型推理等级失败"); });
});

async function readSettings(signal?: AbortSignal) {
  const { data, headers } = await axios.get("/api/settings/get", { signal, headers: { "Cache-Control": "no-cache", "x-toonflow-workspace": "1" } });
  if (data.code !== 200 || !isSettingsRecord(data.data)) throw new Error("读取设置失败");
  const revision = headers["x-toonflow-settings-revision"];
  return { latest: data.data, revision: revision === undefined ? undefined : Number(revision) };
}

export async function loadSettings() {
  if (settingsReady) return;
  const { latest, revision } = await readSettings();
  if (settingsReady) return;
  settings.value = latest;
  settingsRevision = revision;
  syncedText = stableText(latest);
  syncedUnsure = false;
  // 等初始化引发的监听执行完，再允许自动保存。
  await nextTick();
  settingsReady = true;
  // 并排显示的单机窗口不一定重新获得焦点。只通知对方重读，不广播名称或账号配置。
  if (!publicWeb.value && typeof BroadcastChannel !== "undefined") {
    collabNameChannel = new BroadcastChannel("toonflow.collabName");
    collabNameChannel.onmessage = syncSettings;
  }
  // 模型选择器显示读取进度和失败状态，首页只需等待用户设置。
  void refreshModelChoices().catch(() => {});
  void refreshToonflowProvider();
}

// 把 local 相对 synced 改过（含删掉）的键盖到 latest 上，其余键用 latest 的值。
function overlayChanges(latest: Record<string, unknown>, local: Record<string, unknown>, synced: Record<string, unknown>) {
  const merged = { ...latest };
  for (const key of new Set([...Object.keys(local), ...Object.keys(synced)])) {
    if (stableText(local[key]) === stableText(synced[key])) continue;
    if (Object.hasOwn(local, key)) merged[key] = local[key];
    else delete merged[key];
  }
  return merged;
}

// 本窗口和别处都改过同一个 store 时按内容合并的规则（参数依次是最新值、本窗口的值、上次同步的值），由各 store 登记。
const storeMerges = new Map<string, (latest: unknown, local: unknown, synced: unknown) => unknown>();
export function registerStoreMerge(key: string, merge: (latest: unknown, local: unknown, synced: unknown) => unknown) {
  storeMerges.set(key, merge);
}

function notifyProviderChanges(previous: Record<string, unknown>, accountProviderInstalled = false) {
  const current = settings.value;
  // 首次保存时服务端补齐的空列表、空配置和 null 不算供应商变更。
  const changed = (field: string, empty: unknown = null) => previous[field] !== current[field]
    && stableText(previous[field] ?? empty) !== stableText(current[field] ?? empty);
  if (accountProviderInstalled || changed("toonflowProvider") || changed("toonflowAccount") || changed("mediaProviderConfigs", {})) {
    // 共享模型目录已监听此事件，同时刷新文本和媒体模型。
    window.dispatchEvent(new Event("toonflow:provider-config-changed"));
    return;
  }
  const switchChanged = changed("disabledProviders", {});
  if (switchChanged || changed("customProviders", [])) invalidateNodeModels("language");
  if (switchChanged) invalidateNodeModels("media");
}

// 只覆盖本窗口改过的项。外观、通用设置按字段合并，stores 按每个 store 的键合并，其余按顶层项合并。
// 两边都改过的 store 登记了合并规则就按内容合并（最近项目列表），套用后发 toonflow:settings-synced，内存里另有一份的 store 据此同步。
// ACT: 没登记合并规则的 store 两边都改过时仍以本窗口为准（整份覆盖），会盖掉对方的改动。
function applyLatest(latest: Record<string, unknown>, revision: number | undefined) {
  const synced = JSON.parse(syncedText) as Record<string, unknown>;
  const local = settings.value;
  const merged = overlayChanges(latest, local, synced);
  const fields = (value: unknown) => isSettingsRecord(value) ? value : {};
  for (const group of ["ui", "general", "stores"]) {
    if (!isSettingsRecord(merged[group])) continue;
    const [remote, current, base] = [fields(latest[group]), fields(local[group]), fields(synced[group])];
    const result = overlayChanges(remote, current, base);
    merged[group] = result;
    if (group !== "stores") continue;
    for (const [key, merge] of storeMerges) {
      const previous = stableText(base[key]);
      if (stableText(current[key]) !== previous && stableText(remote[key]) !== previous) result[key] = merge(remote[key], current[key], base[key]);
    }
  }
  settingsRevision = revision;
  syncedText = stableText(latest);
  syncedUnsure = false;
  applyingSettings = true;
  try { settings.value = merged; }
  finally { applyingSettings = false; }
  notifyProviderChanges(local);
  window.dispatchEvent(new Event("toonflow:settings-synced"));
}

async function rebaseSettings(signal?: AbortSignal) {
  const { latest, revision } = await readSettings(signal);
  signal?.throwIfAborted();
  applyLatest(latest, revision);
}

// 多租户下各标签页共用登录 cookie：别的标签页换了账号时，读回的是另一个账号的设置，不能套用，整页刷新换成当前账号（和 http.ts 换账号时一样）。
// 会话为空（失效或别的标签页退出）时不在这里刷新：紧接着的设置请求收到 401，由 http.ts 按同一规则决定是否提示登录失效。
// ACT: 只在切回窗口和收到 409 时核对账号；期间的后台自动保存，以及核对之后、读写之前的那一两个请求，仍可能写到别的标签页新登录的账号。要消除需由设置接口带回账号编号、保存时由服务端一并核对。
async function sameAccount(signal?: AbortSignal) {
  if (!currentUser.value) return true;
  const session = await http<{ user: { id: string } | null }>({ method: "GET", url: "/api/multiTenant/session", signal });
  if (!session.user || session.user.id === currentUser.value.id) return true;
  window.location.reload();
  return false;
}

// 同一账号的别的窗口（或连同一服务的另一个客户端）保存过设置时，窗口重新获得焦点或重新可见就读回最新设置，有变化才套用。
// ACT: 获得焦点后、读回之前就改了同一个 store，仍按上面 applyLatest 的上限处理。
let syncingSettings = false;
function syncSettings(event: Event) {
  if (!settingsReady || syncingSettings || document.visibilityState !== "visible") return;
  syncingSettings = true;
  const sync = saveQueue.then(async () => {
    if (!await sameAccount()) return;
    const { latest, revision } = await readSettings();
    if (stableText(latest) !== syncedText) applyLatest(latest, revision);
  });
  saveQueue = sync.then(() => {}, () => {});
  // 读不到时下次切回再试，不打扰用户。
  void sync.catch(() => {}).finally(() => {
    syncingSettings = false;
    // 先由配置变更取消旧请求，切回窗口时再补刷空闲目录，避免同一次切换拉取两遍。
    if (event.type !== "message" && document.visibilityState === "visible") refreshIdleNodeModels();
  });
}
window.addEventListener("focus", syncSettings);
document.addEventListener("visibilitychange", syncSettings);

export function saveSettings(update?: (current: Record<string, unknown>) => Record<string, unknown> | undefined, signal?: AbortSignal) {
  // ACT: 队列内读取最新配置再计算变更，确认成功后发布；仅协调当前页面的保存。
  const put = async () => {
    signal?.throwIfAborted();
    const patch = update?.(settings.value);
    if (update && !patch) return false;
    const requestedSettings = { ...settings.value, ...patch };
    const requestedText = stableText(requestedSettings);
    // 自动保存的内容和上次同步的相同时不发请求：打开项目等操作会连着写入几次相同的内容。
    if (!update && !syncedUnsure && requestedText === syncedText) return false;
    const providerFields = ["customProviders", "mediaProviderConfigs", "toonflowProvider"] as const;
    const requestedProviders = providerFields.map(field => JSON.stringify(requestedSettings[field]));
    const requestedNodeMenu = JSON.stringify(((patch?.general ?? settings.value.general) as { nodeMenu?: unknown } | undefined)?.nodeMenu);
    const { data, headers } = await axios.put<{ code: number; data: { customProviders?: CustomProvider[]; mediaProviderConfigs?: Record<string, unknown>; toonflowProvider?: CustomProvider | null; nodeMenu?: StoredNodeMenuItem[] | null; aiModels?: ResolvedAiModel[] } | null }>(
      "/api/settings/save", { settings: requestedSettings, ...(settingsRevision === undefined ? {} : { expectedRevision: settingsRevision }) }, { signal, headers: { "x-toonflow-workspace": "1" } },
    ).catch((error: unknown) => {
      // 409 表示没有写入；其余失败（断网、超时、服务端出错）不确定服务端有没有写入。
      if (!axios.isAxiosError(error) || error.response?.status !== 409) syncedUnsure = true;
      throw error;
    });
    signal?.throwIfAborted();
    if (data.code !== 200) throw new Error("保存设置失败");
    if (headers["x-toonflow-settings-revision"] !== undefined) settingsRevision = Number(headers["x-toonflow-settings-revision"]);
    if (collabNameChannel && JSON.parse(syncedText).general?.collabName !== (requestedSettings.general as { collabName?: string } | undefined)?.collabName) {
      collabNameChannel.postMessage(null);
    }
    syncedText = requestedText;
    syncedUnsure = false;
    const savedPatch = { ...patch };
    providerFields.forEach((field, index) => {
      const value = data.data?.[field];
      const current = JSON.stringify(settings.value[field]);
      const changed = Object.hasOwn(savedPatch, field);
      if (value !== undefined && (changed || current === requestedProviders[index])
        && JSON.stringify(changed ? savedPatch[field] : settings.value[field]) !== JSON.stringify(value)) savedPatch[field] = value;
    });
    const previous = settings.value;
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
    // 官方安装会替换媒体脚本，返回的文本配置可能没变。只看主动提交的字段，忽略普通保存时服务端回填的配置。
    notifyProviderChanges(previous, !!patch?.toonflowProvider);
    return true;
  };
  const saving = saveQueue.then(async () => {
    try { return await put(); }
    catch (error) {
      if (!axios.isAxiosError(error) || error.response?.status !== 409) throw error;
      // 换了账号时页面正在刷新，不再提示保存冲突。
      if (!await sameAccount(signal)) return false;
      // 同一账号的别的窗口先保存过：重读最新设置与修订号，把本窗口的改动盖上去再保存一次；仍冲突就交给调用处提示，不循环重试。
      // 重放的是本窗口自上次同步后的改动，不是旧快照。
      await rebaseSettings(signal);
      return put();
    }
  });
  saveQueue = saving.then(() => {}, () => {});
  return saving;
}

watch(settings, () => {
  if (!settingsReady || applyingSettings) return;
  void saveSettings().catch(error => {
    // 连续几次自动保存都失败时合成一条提示，不叠出多条。
    ElMessage.error({ message: axios.isAxiosError(error) && error.response?.status === 409
      ? "设置已更新，请重新读取后保存" : "设置保存失败，请稍后重试", grouping: true });
  });
}, { deep: true, flush: "sync" });

watch(savedAccountToken, () => { expiredToken.value = ""; }, { flush: "sync" });
watch(toonflowAccountToken, () => {
  if (settingsReady) void refreshToonflowProvider();
}, { flush: "sync" });
