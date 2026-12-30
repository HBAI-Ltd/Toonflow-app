import { translate } from "@toonflow/i18n/vue";
import type { AdminRequest, SetupCatalog, SetupProduct } from "@toonflow/multi-tenant-scaffold/admin/types";
import { defaultModelCircuit, getPublicModelId, getTargetKey, modelRoutesSchema, type AdminModelRouting, type ModelRoute, type ModelRouteTarget } from "../config";
import type { AvailableModel, PricingCatalog } from "../types";

export function targetKey(target: ModelRouteTarget | AvailableModel) {
  return getTargetKey("modelId" in target ? { ...target, upstreamModelId: target.modelId } : target);
}
export function catalogKey(type: ModelRoute["type"], target: ModelRouteTarget | AvailableModel) {
  return `${type}:${targetKey(target)}`;
}
export function defaultPublicId(modelId: string) {
  return modelId.replace(/[^a-zA-Z0-9._:-]+/g, "-").replace(/^[^a-zA-Z0-9]+/, "").slice(0, 128);
}
export function routeId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // 局域网 HTTP 管理页没有安全上下文的 randomUUID。
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 15) | 64;
  bytes[8] = (bytes[8]! & 63) | 128;
  return Array.from(bytes, (n, i) => ([4, 6, 8, 10].includes(i) ? "-" : "") + n.toString(16).padStart(2, "0")).join("");
}
export function defaultRoute(item: AvailableModel): ModelRoute {
  return {
    id: "", publicId: defaultPublicId(item.modelId), label: item.label, type: item.type, enabled: true,
    targets: [{ target: item.target, providerId: item.providerId, upstreamModelId: item.modelId, weight: 0 }],
    circuit: { ...defaultModelCircuit },
  };
}
export function writeRoutes(request: AdminRequest, routes: ModelRoute[], expectedRevision: number, signal: AbortSignal) {
  const checked = modelRoutesSchema.safeParse(routes);
  if (!checked.success) throw new Error(checked.error.issues.map(issue => translate(issue.message)).join("；"));
  return request<AdminModelRouting>({ method: "PUT", url: "/api/multiTenant/models/save", data: { routes: checked.data, expectedRevision }, signal });
}

function pricePriority({ upstreamPrice: price }: AvailableModel) {
  if (price?.currency !== "CNY") return 0;
  if (price.mode === "perMillionTokens" && (price.cacheRead === undefined || price.cacheWrite === undefined)) return 1;
  return 2;
}

export function defaultModels<T extends AvailableModel>(models: T[]) {
  const first = new Map<string, T>();
  for (const model of models) {
    const key = JSON.stringify([model.target, model.providerId, model.type]);
    const previous = first.get(key);
    if (!previous || pricePriority(model) > pricePriority(previous)) first.set(key, model);
  }
  return [...first.values()];
}

export type ProviderSelection = { models: AvailableModel[]; selectedKeys: string[]; refreshCloud: boolean };
export async function prepareCatalog(request: AdminRequest, selection: ProviderSelection, ids: Map<string, string>, signal: AbortSignal): Promise<SetupCatalog> {
  const read = () => request<AdminModelRouting>({ method: "GET", url: "/api/multiTenant/models/get", signal });
  let snapshot = await read();
  // 供应商配置的修订号不代表报价版本。每次点击都让本站请求使用新的地址，官方接口仍只传 type。
  const { models, priceSyncFailed, priceLoginRequired, priceSyncedAt } = await request<PricingCatalog>({
    method: "GET", url: "/api/multiTenant/models/available", signal, timeout: 30000,
    headers: selection.refreshCloud ? { "Cache-Control": "no-cache, no-store", Pragma: "no-cache" } : undefined,
    params: {
      purpose: "pricing", expectedRevision: snapshot.revision,
      ...(selection.refreshCloud ? { refreshCloud: "1", requestedAt: Date.now() } : { refreshCloud: "0" }),
    },
  });
  // 按当前修订重新核对模型，并用本次报价选择默认项。失败或缺价均不回填之前缓存的报价。
  const current = new Map(models.map(model => [catalogKey(model.type, model), model]));
  const selected = selection.models.map(model => {
    const found = current.get(catalogKey(model.type, model));
    if (!found) throw new Error(translate("供应商或模型已变更，请刷新后重新选择。"));
    return found;
  });
  const taken = new Set(snapshot.routes.flatMap(route => [getPublicModelId(route), route.id]));
  const candidates: (AvailableModel & { product: SetupProduct })[] = [];
  const selectable = (route: ModelRoute) => route.enabled && snapshot.availability?.[route.id] !== "unavailable";
  const drafts = new Map<string, ModelRoute>();
  const products: SetupProduct[] = [];
  for (const model of selected) {
    const key = catalogKey(model.type, model);
    const matches = snapshot.routes.filter(route => route.targets.some(target => catalogKey(route.type, target) === key));
    const existing = matches.find(r => selectable(r) && r.targets.length === 1) ?? matches.find(selectable) ?? matches.find(r => r.enabled) ?? matches[0];
    const route = existing ?? defaultRoute(model);
    if (!existing) {
      route.id = ids.get(key) ?? routeId();
      ids.set(key, route.id);
      const base = route.publicId || "model";
      let suffix = 1;
      while (!route.publicId || taken.has(route.publicId)) route.publicId = base.slice(0, 120) + "-" + suffix++;
      taken.add(route.publicId);
      route.label = (route.label.trim() || route.publicId).slice(0, 128);
    }
    if (drafts.has(route.id)) continue;
    drafts.set(route.id, route);
    const multiple = route.targets.length > 1;
    const product: SetupProduct = {
      id: route.id, label: route.label, type: route.type, provider: model.providerLabel, existing: !!existing,
      enabled: route.enabled, multiple, selected: false,
      modelId: multiple ? getPublicModelId(route) : model.modelId,
      icon: multiple ? undefined : model.icon,
      imageSizes: multiple ? undefined : model.imageSizes,
      videoResolutions: multiple ? undefined : model.videoResolutions,
      videoSpecs: multiple ? undefined : model.videoSpecs,
      upstreamPrice: multiple ? undefined : model.upstreamPrice,
      officialBillingType: multiple ? undefined : model.officialBillingType,
      officialQuote: multiple ? undefined : model.officialQuote,
      contextWindow: multiple ? undefined : model.contextWindow,
      maxOutputTokens: multiple ? undefined : model.maxOutputTokens,
    };
    products.push(product);
    if (selectable(route)) candidates.push({ ...model, upstreamPrice: product.upstreamPrice, product });
  }
  for (const { product } of defaultModels(candidates)) product.selected = true;
  return {
    products, priceSyncFailed, priceLoginRequired, priceSyncedAt,
    assistantModels(signal) {
      return request<AvailableModel[]>({ method: "GET", url: "/api/multiTenant/models/available", params: { purpose: "providerAssistant" }, signal });
    },
    async activate(items) {
      const additions: ModelRoute[] = [];
      for (const item of items) {
        if (snapshot.routes.some(route => route.id === item.id)) continue;
        const draft = drafts.get(item.id);
        if (!draft) throw new Error(translate("模型列表已变更，请重新选择供应商。"));
        const route = { ...draft, label: item.label, targets: [...draft.targets] };
        if (item.backupId) {
          const backup = drafts.get(item.backupId);
          if (!backup?.enabled || backup.id === item.id || backup.type !== draft.type || backup.targets.length !== 1) throw new Error(translate("请重新选择可用的备用模型。"));
          route.targets = [{ ...draft.targets[0]!, weight: item.weight ?? 0 }, { ...backup.targets[0]!, weight: 100 }];
          route.circuit = { failures: item.failures ?? defaultModelCircuit.failures, cooldownSeconds: item.cooldownSeconds ?? defaultModelCircuit.cooldownSeconds };
        }
        additions.push(route);
      }
      // 新路由未定价时网关不会开放。若第二步写价失败，重试只补价格，不重复创建路由。
      if (items.some(item => snapshot.availability?.[item.id] === "unavailable")) throw new Error(translate("部分模型暂时不可用，请返回重新选择供应商。"));
      if (additions.length) snapshot = await writeRoutes(request, [...snapshot.routes, ...additions], snapshot.revision, signal);
      else if ((await read()).revision !== snapshot.revision) throw new Error(translate("路由已变更，请返回重新选择供应商。"));
    },
    async verify(ids) {
      // 写入售价后，按成员目录的实际规则重新检查可用性。状态缺失时不能提示开通成功。
      const current = await read();
      if (current.revision !== snapshot.revision) throw new Error(translate("路由已变更，请返回重新选择供应商。"));
      if (!current.availability) throw new Error(translate("暂时无法确认成员能否使用，请稍后重试。"));
      const unavailable = current.routes.filter(row => ids.includes(row.id) && current.availability?.[row.id] !== "available");
      if (unavailable.length) throw new Error(translate("请检查供应商和模型配置") + " · " + unavailable.map(row => row.label).join("、"));
      if (ids.some(id => current.availability?.[id] !== "available")) throw new Error(translate("模型列表已变更，请重新选择供应商。"));
    },
  };
}
