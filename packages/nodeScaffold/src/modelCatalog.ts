import { locale, translate } from "@toonflow/i18n/vue";
import { shallowReactive, watch } from "vue";
import { nodeFetch } from "./nodeFetch";

type ModelType = "language" | "media";
export type ModelKind = "text" | "image" | "video" | "audio";
type ModelRequest = { pending: Promise<unknown[]>; controller: AbortController };
type ModelListener = (type: ModelType, reason: "changed" | "invalidated") => void;
type CatalogState = {
  requests: Map<ModelType, ModelRequest>;
  revisions: Map<ModelType, string>;
  listeners: Set<ModelListener>;
  emptyReasons?: Partial<Record<ModelKind, string | null>>;
};

const catalogKey = Symbol.for("toonflow.modelCatalog.v2");
const catalogHost = globalThis as typeof globalThis & { [catalogKey]?: CatalogState };
// ACT: 宿主和独立节点 UMD 只共享进行中的同类请求，不保留模型列表。
const catalog = catalogHost[catalogKey] ??= createCatalog();
const emptyReasons = catalog.emptyReasons ??= shallowReactive<Partial<Record<ModelKind, string | null>>>({});

function createCatalog(): CatalogState {
  const state: CatalogState = { requests: new Map(), revisions: new Map(), listeners: new Set() };
  if (typeof window !== "undefined") {
    const invalidate = () => {
      invalidateNodeModels("language");
      invalidateNodeModels("media");
    };
    window.addEventListener("toonflow:provider-config-changed", invalidate);
    window.addEventListener("toonflow:plugin-installed", event => {
      if ((event as CustomEvent<{ type?: string }>).detail?.type === "provider") invalidate();
    });
    watch(locale, invalidate, { flush: "sync" });
  }
  return state;
}

export function emptyModelHint(kind: ModelKind) {
  switch (emptyReasons[kind]) {
    case "unconfigured": return translate("暂未开放此类模型，请联系管理员配置模型路由");
    case "disabled": return translate("此类模型已全部停用，请联系管理员启用");
    case "unpriced": return translate("模型尚未设置售价，请联系管理员完成定价");
    case "unavailable": return translate("模型服务暂不可用，请联系管理员检查配置");
    case "mixed": return translate("部分模型未定价，其余模型暂不可用，请联系管理员检查配置");
    case "failed": return translate("读取模型失败，请稍后重试");
    default: return translate("暂无可用模型，请联系管理员开通");
  }
}

function announce(type: ModelType, reason: "changed" | "invalidated") {
  for (const listener of catalog.listeners) listener(type, reason);
}

export function subscribeNodeModels(listener: ModelListener) {
  catalog.listeners.add(listener);
  return () => { catalog.listeners.delete(listener); };
}

export function refreshIdleNodeModels() {
  // 切回窗口只复查已用过的目录。内容不变时保留节点当前的模型和报价。
  for (const type of catalog.revisions.keys()) {
    if (!catalog.requests.has(type)) void readNodeModels(type).catch(() => {});
  }
}

export function invalidateNodeModels(type: ModelType) {
  const request = catalog.requests.get(type);
  catalog.requests.delete(type);
  catalog.revisions.delete(type);
  request?.controller.abort();
  announce(type, "invalidated");
}

function requestModels(type: ModelType) {
  const controller = new AbortController();
  const kinds: ModelKind[] = type === "language" ? ["text"] : ["image", "video", "audio"];
  const pending = nodeFetch(type === "language" ? "/api/ai/models" : "/api/ai/media/models", {
    cache: "no-store", headers: { "x-toonflow-workspace": "1" }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
  }).then(async response => {
    const result = await response.json();
    if (!response.ok || result.code !== 200 || !Array.isArray(result.data)) throw new Error(result.message || translate("读取模型失败，请稍后重试"));
    // 只保留内容摘要。代理移除 ETag 时在本地计算，目录本身只在请求期间共享。
    const revision = response.headers.get("ETag") || new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(result.data))),
    ).join(",");
    if (!controller.signal.aborted) {
      for (const kind of kinds) emptyReasons[kind] = response.headers.get(`X-Toonflow-Empty-${kind}`);
      const previous = catalog.revisions.get(type);
      catalog.revisions.set(type, revision);
      // 在请求移出 requests 前通知，其他节点可直接复用这次读取。
      if (previous !== undefined && previous !== revision) announce(type, "changed");
    }
    return result.data as unknown[];
  }).catch(error => {
    if (!controller.signal.aborted) {
      // 首次读取失败的目录也需要在切回窗口时重试，恢复后让消费者更新错误状态。
      catalog.revisions.set(type, "");
      for (const kind of kinds) emptyReasons[kind] = "failed";
    }
    throw error;
  }).finally(() => {
    if (catalog.requests.get(type)?.controller === controller) catalog.requests.delete(type);
  });
  const request = { pending, controller };
  catalog.requests.set(type, request);
  return request;
}

export async function readNodeModels<T>(type: ModelType, signal?: AbortSignal): Promise<T[]> {
  signal?.throwIfAborted();
  const { pending, controller } = catalog.requests.get(type) ?? requestModels(type);
  let abort = () => {};
  try {
    const models = signal ? await Promise.race([pending, new Promise<never>((_resolve, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
    })]) : await pending;
    signal?.throwIfAborted();
    if (!controller.signal.aborted) return models as T[];
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally { signal?.removeEventListener("abort", abort); }
  // 仅目录失效时跟随新请求，调用方自己的取消不影响其他等待者。
  return readNodeModels<T>(type, signal);
}
