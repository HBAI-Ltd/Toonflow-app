import { createHash } from "node:crypto";
import { z } from "zod";
import { defaultModelCircuit, getPublicModelId, getTargetKey, modelRouteSchema, modelRouteTargetSchema, modelRoutesSchema, modelRoutingRevisionSchema, modelUsageSchema, publicModelIdSchema, modelProviderSchema, modelProvidersSchema, providerActionSchema, providerDisabled, type ProviderAction } from "./config";
import type { AdminModelRouting, ManagedModelProvider, ModelProvider, ModelRoute, ModelRouteTarget, ModelRoutingSnapshot, ModelUsage, ProviderConfigurationSnapshot, RouteAvailability } from "./config";
import { createModelRouting } from "./routing";
import type { AvailableModel, ModelAttempt, ModelCircuitState, ModelExecution, ModelFinalization, ModelGatewayOptions, ModelMap, ModelOutcome, ModelRequestContext, ModelRunFailure, ModelRunInput, ModelTargetUpstream, ModelType, PublicModel } from "./types";

// 统一模型网关：对外模型解析成转发目标、公开目录与报价、按权重尝试与熔断，以及每次请求的预占、结算与释放。
// 只有账务挂载时才调用它提供的计价、调用前拦截与完成处理。
type ModelRouting = ReturnType<typeof createModelRouting>;

// 本模块接口的访问规则（路径相对于模块的接口前缀）：全部只有管理员能调用；下载和解析源码不改数据，不记录链接或代码。
// 成员用到的模型目录、报价与生成走宿主的创作接口，由宿主的规则放行。
const accessRules = { public: [], shared: [], user: [], unaudited: ["/providers/inspect", "/providers/download", "/providers/fetchModels"] };

const modelTypes = ["text", "image", "video", "audio"] as const;
const modelTargets = ["backend", "toonflowCloud"] as const;
const revisionSchema = z.number().int().min(1).max(2147483647);
const providerConfigurationSchema = z.strictObject({ providers: modelProvidersSchema });
const managedProviderSchema = modelProviderSchema.extend({
  modelsUrl: z.string().optional(),
  models: z.array(z.looseObject({ id: z.string().min(1), label: z.string().min(1), type: z.enum(modelTypes) })),
  rules: z.array(z.record(z.string(), z.unknown())).optional(),
  version: z.string().optional(), icon: z.string().optional(), readme: z.string().optional(),
});
const executionSchema = z.strictObject({
  kind: z.literal("multiTenantModelExecution"), route: modelRouteSchema.extend({ salePrice: z.unknown().optional() }), revision: revisionSchema, terms: z.unknown().optional(),
  targets: z.array(z.strictObject({ target: modelRouteTargetSchema, upstream: z.unknown() })).min(1).max(10),
});
const contextSchema = z.strictObject({
  actor: z.object({ id: z.string().min(1).max(64), role: z.enum(["user", "admin"]) }).nullable(),
  requestId: z.uuid(), payload: z.unknown(), scope: z.string().min(1).max(4096).optional(), projectId: z.uuid().optional(), recoverExisting: z.boolean().optional(),
});
const outcomeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("usage"), usage: modelUsageSchema }),
  z.strictObject({ kind: z.literal("notSubmitted") }),
  z.strictObject({ kind: z.enum(["rejected", "failed", "cancelled"]), delivered: z.boolean() }),
  z.strictObject({ kind: z.literal("unknown") }),
]);

function fail(message: string, status = 400): never { throw Object.assign(new Error(message), { status }); }

function matchesPublicModel(route: ModelRoute, modelId: string) {
  return getPublicModelId(route) === modelId || route.id === modelId;
}

async function access<T>(operation: () => Promise<T> | T, message: string) {
  try { return await operation(); }
  catch (cause) {
    if (cause instanceof z.ZodError) throw cause;
    const status = (cause as { status?: number } | null)?.status;
    if (status && status >= 400 && status <= 599) throw cause;
    fail(message, 503);
  }
}

function hashRequest(value: unknown) {
  const json = JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => left.localeCompare(right))) : item);
  return createHash("sha256").update(json).digest("hex");
}

// 熔断状态存在数据库里（multiTenantModelCircuit），多实例共用：键为“路由 + 目标”的哈希。
const circuitKey = (attempt: Pick<ModelAttempt, "route" | "target">) => createHash("sha256").update(`${attempt.route.id}\n${getTargetKey(attempt.target)}`).digest("hex");

function attemptOf<T>(execution: Pick<ModelExecution<T>, "route" | "revision">, item: ModelTargetUpstream<T>): ModelAttempt<T> {
  return { route: execution.route, revision: execution.revision, target: item.target, upstream: item.upstream };
}

// 尝试顺序：权重数字小的先试，同一权重随机打乱以分流；熔断中的目标跳过，冷却到期的放行一次试探。
// 排序时看到熔断过的目标记在 probes 里，开始尝试时要先抢到试探。
const probes = new WeakSet<ModelAttempt>();
async function orderAttempts<T>(routing: ModelRouting, execution: ModelExecution<T>) {
  const groups = new Map<number, ModelTargetUpstream<T>[]>();
  for (const item of execution.targets) groups.set(item.target.weight, [...groups.get(item.target.weight) ?? [], item]);
  const ordered = [...groups.entries()].sort(([left], [right]) => left - right).flatMap(([, items]) => {
    const shuffled = [...items];
    for (let index = shuffled.length - 1; index > 0; index--) {
      const other = Math.floor(Math.random() * (index + 1));
      [shuffled[index], shuffled[other]] = [shuffled[other]!, shuffled[index]!];
    }
    return shuffled;
  }).map(item => attemptOf(execution, item));
  const states = new Map((await circuitAccess(() => routing.listCircuits(execution.route.id), [])).map(state => [state.circuitKey, state]));
  const now = Date.now();
  const usable = ordered.filter(attempt => {
    const state = states.get(circuitKey(attempt));
    if (state?.openUntil) probes.add(attempt);
    return !state || now >= state.openUntil && now >= state.probeUntil;
  });
  if (!usable.length) fail("模型暂时不可用，请稍后重试", 503);
  return usable;
}

// ACT: 熔断只是分流的参考：读写状态出错时只在服务端输出，照常尝试，不影响本次请求的结果与结算。
async function circuitAccess<T>(access: () => Promise<T>, fallback: T) {
  try { return await access(); }
  catch (cause) {
    console.error("[模型熔断] 状态读写失败", cause);
    return fallback;
  }
}

// 冷却到期的目标只放行一次试探：用条件更新抢占，别的实例已经在试探时返回 false，调用方换下一个目标。
function beginAttempt(routing: ModelRouting, attempt: ModelAttempt) {
  if (!probes.has(attempt)) return Promise.resolve(true);
  const now = Date.now();
  return circuitAccess(() => routing.claimCircuitProbe(circuitKey(attempt), now, now + attempt.route.circuit.cooldownSeconds * 1000), true);
}

function succeedAttempt(routing: ModelRouting, attempt: ModelAttempt) {
  return circuitAccess(() => routing.resetCircuit(circuitKey(attempt), Date.now()), undefined);
}

// 连续失败达到次数，或冷却后的试探又失败，就熔断一个冷却时长。
function failAttempt(routing: ModelRouting, attempt: ModelAttempt) {
  const now = Date.now();
  return circuitAccess(() => routing.recordCircuitFailure({ circuitKey: circuitKey(attempt), routeId: attempt.route.id, target: attempt.target,
    threshold: attempt.route.circuit.failures, openUntil: now + attempt.route.circuit.cooldownSeconds * 1000, at: now }), undefined);
}

function runFailure(cause: unknown, settlement: ModelFinalization | undefined): ModelRunFailure {
  const failure = cause as { status?: unknown; code?: unknown } | null;
  const status = cause instanceof z.ZodError ? 400 : failure?.status;
  const code = failure?.code;
  return Object.assign(new Error(cause instanceof Error ? cause.message : "模型请求失败", { cause }), {
    ...(typeof status === "number" && status >= 400 && status <= 599 ? { status } : {}),
    ...(typeof code === "string" && /^[a-zA-Z0-9_]{1,64}$/.test(code) ? { code } : {}),
    ...(settlement ? { billing: settlement } : {}),
  });
}

export function createModelGateway<Upstreams extends ModelMap, Catalogs extends ModelMap, Cloud extends Record<string, unknown>>(
  dataDirectory: string,
  options: ModelGatewayOptions<Upstreams, Catalogs, Cloud>,
) {
  const routing = createModelRouting(dataDirectory);
  // 已开始的计费任务必须完成原来的账务流程。任何缺失均不能将它转成平台承担。
  const requireBilling = () => options.billing() ?? fail("当前任务的账务服务不可用，请联系管理员", 503);
  const routeAccess = <T>(operation: () => Promise<T> | T) => access(operation, "模型路由配置访问失败");
  const billingAccess = <T>(operation: () => Promise<T> | T) => access(operation, "模型账务处理失败，请联系管理员");
  const read = () => routeAccess(() => routing.read());

  function requirePublicModel(type: ModelType, providerId: string, modelId: string) {
    z.enum(modelTypes).parse(type);
    if (!options.enabled()) fail("多租户模型路由尚未开启", 403);
    const parsed = publicModelIdSchema.safeParse(modelId);
    if (providerId !== "multiTenant" || !parsed.success) fail("请选择已发布的平台模型");
    return parsed.data;
  }

  async function readCloud(revision: number): Promise<Cloud> {
    const raw = await routeAccess(() => routing.readCloud(revision));
    if (!raw) fail("请先配置平台 Toonflow 云端凭据", 503);
    try { return options.cloud.parse(raw); }
    catch { fail("平台 Toonflow 云端配置无效", 503); }
  }

  // 解析与保存时把宿主给出的具体原因（源码语法、供应商 ID、配置校验等）原样交给页面；
  // 意料之外的错误和读取已保存配置时的错误才换成通用提示，原因输出到服务端。
  async function providerAccess<T>(operation: () => Promise<T> | T, status: 400 | 503 = 503) {
    try { return await operation(); }
    catch (cause) {
      const causeStatus = (cause as { status?: number } | null)?.status;
      if (status === 400 && causeStatus && causeStatus >= 400 && causeStatus < 500) throw cause;
      console.error("[供应商] 配置处理失败", cause);
      fail(status === 400 ? "供应商配置无效，请检查后重试" : "平台供应商配置读取失败，请联系管理员", status);
    }
  }

  async function readProviders(revision: number, purpose?: "providerAssistant" | "savedOnly") {
    const raw = await routeAccess(() => routing.readProviders(revision));
    if (raw === null && purpose === "savedOnly") fail("请先在后台保存已有供应商配置，再执行此操作", 409);
    if (raw === null && purpose === "providerAssistant") return [];
    return providerAccess(async () => {
      const providers = raw === null ? modelProvidersSchema.parse(await options.providers.legacy())
        : providerConfigurationSchema.parse(raw).providers;
      const selected = purpose === "providerAssistant" ? providers.filter(item => item.kind === "text") : providers;
      return modelProvidersSchema.parse(await options.providers.normalize(selected));
    });
  }

  async function describeProviders(providers: ModelProvider[], status: 400 | 503 = 503) {
    return providerAccess(async () => {
      const described = z.array(managedProviderSchema).parse(await options.providers.describe(providers));
      const identities = new Set(providers.map(provider => JSON.stringify([provider.kind, provider.id])));
      if (described.length !== identities.size || described.some(provider => !identities.delete(JSON.stringify([provider.kind, provider.id])))) {
        throw new Error("供应商配置无效，请检查后重试");
      }
      return described;
    }, status);
  }

  function executionResources({ revision, disabledProviders }: ModelRoutingSnapshot, purpose?: "providerAssistant") {
    let cloud: Promise<Cloud> | undefined;
    let providers: Promise<ModelProvider[]> | undefined;
    return { disabledProviders, cloud: () => cloud ??= readCloud(revision), providers: () => providers ??= readProviders(revision, purpose) };
  }

  async function availableCatalog(purpose?: "providerAssistant" | "providerManagement",
    pricing?: { expectedRevision: number; refreshCloud: boolean; signal: AbortSignal }) {
    const snapshot = await read();
    if (pricing && snapshot.revision !== pricing.expectedRevision) fail("供应商或路由已变更，请重新加载后再定价", 409);
    const assistant = purpose === "providerAssistant" ? purpose : undefined;
    const providers = await readProviders(snapshot.revision, assistant);
    const savedCloud = snapshot.cloudConfigured ? await readCloud(snapshot.revision) : null;
    const prices = pricing?.refreshCloud && savedCloud ? await options.cloud.refreshPrices(savedCloud, pricing.signal) : undefined;
    // 询价期间其他管理员可能更换了上游账号，不能将原账号的价格用于新配置。
    if (prices && (await read()).revision !== snapshot.revision) fail("供应商或路由已变更，请重新加载后再定价", 409);
    const cloud = prices?.cloud ?? savedCloud;
    const models: AvailableModel[] = [];
    const seen = new Set<string>();
    for (const type of modelTypes) {
      if (assistant && type !== "text") continue;
      for (const target of modelTargets) {
        for (const model of await routeAccess(() => options.adapters[type].sources[target].available(type, { cloud, providers, purpose: assistant }))) {
          if (model.type !== type || model.target !== target) continue;
          if (purpose !== "providerManagement" && providerDisabled(snapshot.disabledProviders, type === "text" ? "text" : "media", model.providerId)) continue;
          const key = JSON.stringify([model.type, model.target, model.providerId, model.modelId]);
          if (seen.has(key)) continue;
          seen.add(key);
          if (target === "toonflowCloud" && prices?.billingTypes) {
            const priceKey = model.type + ":" + model.modelId;
            model.officialBillingType = prices.billingTypes.get(priceKey);
            if (!model.upstreamPrice) model.officialQuote = prices.officialQuotes?.get(priceKey);
          }
          models.push(model);
        }
      }
    }
    const priceLoginRequired = prices?.status === "loginRequired";
    const priceSyncedAt = prices?.status === "success" ? prices.syncedAt : undefined;
    return { models, priceSyncFailed: priceLoginRequired || prices?.status === "failed", priceLoginRequired, priceSyncedAt };
  }

  async function available(purpose?: "providerAssistant" | "providerManagement") {
    return (await availableCatalog(purpose)).models;
  }

  function readUpstream<K extends ModelType>(type: K, target: ModelRouteTarget, resources: ReturnType<typeof executionResources>) {
    // 仅新请求和可用目录走这里。已封存的任务按原执行快照恢复。
    const providerId = target.target === "toonflowCloud" ? "toonflow" : target.providerId;
    if (providerDisabled(resources.disabledProviders, type === "text" ? "text" : "media", providerId)) fail("模型供应商已禁用，请重新选择模型", 409);
    return routeAccess(() => options.adapters[type].sources[target.target].resolve(type, target, resources));
  }

  // 只有这里签发的临时路由可由站点承担费用。按对象身份绑定管理员，不接受请求中的免计费标记。
  const assistantOwners = new WeakMap<ModelRoute, string>();
  async function resolveProviderAssistant(providerId: string, modelId: string, actor: NonNullable<ModelRequestContext["actor"]>) {
    if (!options.enabled() || actor.role !== "admin") fail("仅管理员可以使用供应商助手", 403);
    const current = await read();
    const target = modelRouteTargetSchema.parse({
      target: providerId === "toonflow" ? "toonflowCloud" : "backend", providerId, upstreamModelId: modelId, weight: 0,
    });
    const upstream = await readUpstream("text", target, executionResources(current, "providerAssistant"));
    const route: ModelRoute = {
      id: crypto.randomUUID(), type: "text", label: modelId.slice(0, 128), enabled: true, targets: [target], circuit: defaultModelCircuit,
    };
    assistantOwners.set(route, actor.id);
    return { route, revision: current.revision, targets: [{ target, upstream }] };
  }

  async function currentTerms(route: ModelRoute) {
    if (assistantOwners.has(route)) return undefined;
    const { id, type } = route;
    const billing = options.billing();
    if (!billing) return undefined;
    const plans = await billingAccess(() => billing.terms([{ id, type }], "request"));
    const terms = plans.get(id)?.value;
    if (terms === undefined) fail("该模型尚未设置售价，请联系管理员", 409);
    return terms;
  }

  // 解析全部转发目标；已删掉或失效的目标跳过，传入请求时再去掉不支持这次参数的目标，一个都不剩才报错。
  async function resolve<K extends ModelType>(type: K, providerId: string, modelId: string, snapshot?: string, request?: unknown): Promise<ModelExecution<Upstreams[K]>> {
    const publicModelId = requirePublicModel(type, providerId, modelId);
    const adapter = options.adapters[type];
    let route: ModelRoute;
    let terms: unknown;
    let revision: number;
    let targets: ModelTargetUpstream<Upstreams[K]>[] = [];
    let firstError: unknown;
    if (snapshot !== undefined) {
      const parsed = executionSchema.safeParse(await routeAccess(() => routing.openExecution(snapshot)));
      if (!parsed.success) fail("媒体任务路由快照无效", 409);
      const { salePrice, ...savedRoute } = parsed.data.route;
      route = savedRoute;
      revision = parsed.data.revision;
      // 旧任务的内嵌价格只用于恢复当时的快照，不能去读今天的报价。
      terms = parsed.data.terms ?? salePrice;
      if (!matchesPublicModel(route, publicModelId) || route.type !== type || !route.enabled) fail("媒体任务路由快照无效", 409);
      for (const item of parsed.data.targets) targets.push({ target: item.target, upstream: await routeAccess(() => adapter.restore(item.upstream, type, item.target)) });
    } else {
      const current = await read();
      const found = current.routes.find(item => matchesPublicModel(item, publicModelId) && item.type === type && item.enabled);
      if (!found) fail("平台模型不存在或已停用", 404);
      terms = await currentTerms(found);
      route = found;
      revision = current.revision;
      const resources = executionResources(current);
      for (const target of route.targets) {
        try { targets.push({ target, upstream: await readUpstream(type, target, resources) }); }
        catch (cause) { firstError ??= cause; }
      }
    }
    if (request !== undefined) {
      targets = targets.filter(item => {
        try { adapter.validate(attemptOf({ route, revision }, item), request); return true; }
        catch (cause) { firstError ??= cause; return false; }
      });
    }
    if (!targets.length) {
      if (firstError !== undefined) await routeAccess(() => { throw firstError; });
      fail("平台模型上游不存在", 503);
    }
    return { route, revision, targets, terms };
  }

  // 预占按全部目标里最大的用量估算，换到任何一个目标都不会超出预占。
  function maximumUsage<K extends ModelType>(execution: ModelExecution<Upstreams[K]>, request: unknown) {
    const adapter = options.adapters[execution.route.type as K];
    const limits = execution.targets.map(item => adapter.maximumUsage(attemptOf(execution, item), request));
    const usage: ModelUsage = {};
    // 一个目标缺少用量上界，就不能借其他目标的数值为它预占。
    for (const key of Object.keys(limits[0] ?? {}) as (keyof ModelUsage)[]) {
      const values = limits.map(limit => limit[key]);
      if (values.every(value => value !== undefined)) usage[key] = Math.max(...values);
    }
    return usage;
  }

  function quote(execution: ModelExecution, usage: ModelUsage, request?: unknown, phase: "reserve" | "settle" = "settle") {
    if (execution.terms === undefined) return null;
    const price = requireBilling().quote(execution.terms, usage, request, phase);
    return price ? { ...price, revision: execution.revision } : null;
  }

  // 按成品时长收费的音频在生成前只知道预占额，报价和任务都从本次计费快照取得标记。
  async function audioMetering(execution: ModelExecution) {
    if (execution.route.type !== "audio" || execution.terms === undefined) return {};
    const needsDuration = await billingAccess(() => requireBilling().needsDuration(execution.terms));
    return needsDuration ? { needsDuration } : {};
  }

  // 只包住准入和预占，不包住上游执行或结算。公开的事件数据不含模型参数、提示词和上游配置。
  function admit<T>(route: ModelRoute, context: ModelRequestContext, platformFunded: boolean, action: () => Promise<T>) {
    if (!context.actor) fail("请先登录 Toonflow", 401);
    if (!options.runEvent) return action();
    return options.runEvent("model.request", {
      requestId: context.requestId, userId: context.actor.id, projectId: context.projectId,
      routeId: route.id, modelType: route.type, platformFunded,
    }, action);
  }

  async function reserve<K extends ModelType>(execution: ModelExecution<Upstreams[K]>, context: ModelRequestContext, billing: ReturnType<typeof options.billing>) {
    if (!options.enabled()) fail("多租户模型路由尚未开启", 403);
    const input = contextSchema.parse(context);
    if (!input.actor) fail("请先登录 Toonflow", 401);
    const route = modelRouteSchema.parse(execution.route);
    const revision = revisionSchema.parse(execution.revision);
    const adapter = options.adapters[route.type as K];
    const checked: ModelExecution<Upstreams[K]> = { route, revision, targets: await Promise.all(execution.targets.map(async item => ({
      target: modelRouteTargetSchema.parse(item.target), upstream: await routeAccess(() => adapter.restore(item.upstream, route.type, item.target)),
    }))) };
    for (const item of checked.targets) await routeAccess(() => adapter.validate(attemptOf(checked, item), input.payload));
    if (!route.enabled) fail("模型路由已停用", 403);
    if (!billing) return admit(route, input, true, async () => undefined);
    const usage = await routeAccess(() => maximumUsage(checked, input.payload));
    if (execution.terms === undefined) fail("当前请求缺少计费快照，请联系管理员", 503);
    // 工作区核对项目访问权限，账务在预占事务里按调用账号确定付款人。
    const payer = input.projectId ? await options.payer?.(input.actor.id, input.projectId) : undefined;
    if (input.projectId && !payer) fail("无法核对项目归属，请刷新后再试", 503);
    const authorize = async () => {
      const requestHash = hashRequest({ owner: input.actor!.id, routeId: route.id, revision, payload: input.payload, scope: input.scope });
      const result = await billingAccess(() => billing.before({
        userId: input.actor!.id, requestId: input.requestId, requestHash, recoverExisting: input.recoverExisting,
        verifyPayer: payer?.verifyPayer,
        route: { id: route.id, label: route.label, type: route.type }, revision, terms: execution.terms, payload: input.payload, usage,
      }));
      if (result.id !== input.requestId) fail("模型计费记录编号不一致，请联系管理员", 503);
      return result.id;
    };
    // 恢复已有预占时由账务核对原流水，不重复触发新请求的准入规则。
    if (input.recoverExisting) {
      try {
        await billingAccess(() => billing.getCharge(input.requestId, input.actor!.id));
      } catch (cause) {
        if ((cause as { status?: number } | null)?.status === 404) return admit(route, input, false, authorize);
        throw cause;
      }
      return authorize();
    }
    return admit(route, input, false, authorize);
  }

  async function notifyResult(requestId: string, userId: string | undefined, outcome: ModelOutcome, settlement?: ModelFinalization) {
    try {
      await options.notifyEvent?.("model.finalized", {
        requestId, userId, outcome: outcome.kind, status: settlement?.status ?? "platform", platformFunded: !settlement,
      });
    } catch { console.warn("[模型] 处理结果事件观察失败"); }
  }

  async function finalize(chargeId: string | undefined, userId: string | undefined, outcome: ModelOutcome,
    finalizationOptions?: { missingOkay?: boolean; submissionId?: string }, boundBilling?: ReturnType<typeof options.billing>): Promise<ModelFinalization | undefined> {
    if (!chargeId) return undefined;
    const billing = boundBilling ?? requireBilling();
    if (!userId) fail("计费记录归属不一致，请联系管理员", 503);
    const evidence = outcomeSchema.parse(outcome);
    const settlement = await billingAccess(() => billing.after(chargeId, userId, evidence, finalizationOptions?.missingOkay, finalizationOptions?.submissionId));
    if (!settlement && !finalizationOptions?.missingOkay) fail("账务服务未返回处理结果", 503);
    if (settlement) await notifyResult(chargeId, userId, evidence, settlement);
    return settlement;
  }

  // 后台开放状态与成员目录共用同一次判定。成员接口只报告分类为空的原因，不公开内部路由。
  async function buildCatalog<K extends ModelType>(current: ModelRoutingSnapshot, types: readonly K[]) {
    const resources = executionResources(current);
    const catalog: (Catalogs[K] & PublicModel)[] = [];
    const availability: Record<string, RouteAvailability> = {};
    const billing = options.billing();
    const visible = current.routes.filter(route => route.enabled && types.includes(route.type as K));
    const plans = billing ? await billingAccess(() => billing.terms(visible.map(({ id, type }) => ({ id, type })))) : undefined;
    for (const route of visible) {
      const plan = plans?.get(route.id);
      if (billing && !plan) {
        availability[route.id] = "unpriced";
        continue;
      }
      availability[route.id] = "unavailable";
      const adapter = options.adapters[route.type as K];
      // 公开能力取权重数字最小、能解析出来的目标。单个失效目标不影响备用目标。
      let primary: ModelTargetUpstream<Upstreams[K]> | undefined;
      for (const target of [...route.targets].sort((left, right) => left.weight - right.weight)) {
        try { primary = { target, upstream: await readUpstream(route.type as K, target, resources) }; break; }
        catch { /* 这个目标已失效，看下一个 */ }
      }
      if (!primary) continue;
      let attributes: Catalogs[K];
      try {
        attributes = adapter.publicModel(attemptOf({ route, revision: current.revision }, primary));
        if (!attributes || typeof attributes !== "object" || Array.isArray(attributes)) throw new Error("平台模型能力配置无效");
      } catch (cause) {
        console.error("[模型目录] 路由能力配置无效，已跳过", route.id, cause);
        continue;
      }
      availability[route.id] = "available";
      catalog.push({ ...attributes, providerId: "multiTenant", providerLabel: "Toonflow", routeId: route.id, modelId: getPublicModelId(route),
        label: route.label, ...(plan ? { salePrice: plan.value, priceLabel: plan.label } : { supportsPrice: false }) });
    }
    return { catalog, availability };
  }

  return {
    name: "models",
    async adminRouting(snapshot: ModelRoutingSnapshot): Promise<AdminModelRouting> {
      try {
        const { availability } = await buildCatalog(snapshot, modelTypes);
        return { ...snapshot, availability };
      } catch (cause) {
        // 保存可能已经提交，状态读取失败不能让管理员重复提交或误报已开放。
        console.error("[模型路由] 无法读取开放状态", cause);
        return { ...snapshot, availability: null };
      }
    },
    async beforeUnload() { await options.billing()?.assertNoReservations(); },
    access: accessRules,
    /** 启动时调用：把本模块的表升级到最新；还没有数据源时什么都不做。 */
    prepare: () => routing.prepare(),
    enabled: options.enabled,
    read,
    legacyPrices: routing.legacyPrices,
    available,
    pricingCatalog: (expectedRevision: number, refreshCloud: boolean, signal: AbortSignal) =>
      availableCatalog(undefined, { expectedRevision, refreshCloud, signal }),
    async save(input: ModelRoute[], expectedRevision: number) {
      const routes = modelRoutesSchema.parse(input);
      const revision = modelRoutingRevisionSchema.parse(expectedRevision);
      const current = await read();
      if (current.revision !== revision) fail("模型路由已被更新，请重新加载后再保存", 409);
      // 新建、新启用或改了类型的路由检查全部目标，其余只检查新加的目标；已有目标失效时仍可改权重、改价或停用。
      const bindings = routes.flatMap(route => {
        if (!route.enabled) return [];
        const previous = current.routes.find(item => item.id === route.id);
        if (!previous?.enabled || route.type !== previous.type) return route.targets.map(target => ({ type: route.type, target }));
        const known = new Set(previous.targets.map(getTargetKey));
        return route.targets.filter(target => !known.has(getTargetKey(target))).map(target => ({ type: route.type, target }));
      });
      if (bindings.length) {
        const models = await available();
        if (bindings.some(({ type, target }) => !models.some(model => model.type === type && model.target === target.target
          && model.providerId === target.providerId && model.modelId === target.upstreamModelId))) {
          fail("启用的模型路由必须绑定可用的上游模型");
        }
      }
      // 停用期间可先定价，重新上架时再核对整份计价计划。既有绑定的改名和停用不受影响。
      const activated = routes.filter(route => route.enabled && route.type === "video" &&
        !current.routes.some(previous => previous.id === route.id && previous.enabled && previous.type === route.type));
      if (activated.length) {
        const billing = options.billing();
        if (billing) await billingAccess(() => billing.terms(activated.map(({ id, type }) => ({ id, type })), "enable"));
      }
      return routeAccess(() => routing.save(routes, revision));
    },
    async getProviders(savedOnly = false): Promise<ProviderConfigurationSnapshot> {
      const current = await read();
      return { providers: await describeProviders(await readProviders(current.revision, savedOnly ? "savedOnly" : undefined)), disabledProviders: current.disabledProviders,
        revision: current.revision, cloudConfigured: current.cloudConfigured };
    },
    async manageProvider(input: ProviderAction): Promise<ProviderConfigurationSnapshot> {
      const { kind, id, action, expectedRevision } = providerActionSchema.parse(input);
      const current = await read();
      if (current.revision !== expectedRevision) fail("供应商配置已被更新，请刷新后重试", 409);
      const official = id === "toonflow";
      if (official && action === "remove") fail("不能删除 Toonflow 官方供应商");
      const previous = await readProviders(expectedRevision, action === "remove" ? "savedOnly" : undefined);
      const matches = (item: Pick<ModelProvider, "kind" | "id">) => item.kind === kind && item.id === id;
      if (official ? !current.cloudConfigured : !previous.some(matches)) fail("供应商不存在，请刷新后重试", 404);
      const disabledProviders = current.disabledProviders.filter(item => !matches(item));
      if (action === "disable") disabledProviders.push({ kind, id });
      let providers: ModelProvider[] | undefined;
      if (action === "remove") {
        // 只允许显式移除已保存的指定项。整表保存不能靠漏传供应商绕过此检查。
        const bound = current.routes.filter(route => route.enabled && (route.type === "text" ? "text" : "media") === kind
          && route.targets.some(target => target.target === "backend" && target.providerId === id));
        if (bound.length) fail(`请先在「模型路由」停用或改绑引用此供应商的路由：${bound.map(route => route.label).join("、")}`, 409);
        providers = previous.filter(item => !matches(item));
      }
      const described = await describeProviders(providers ?? previous);
      const saved = await routeAccess(() => routing.saveProviders({ providers, disabledProviders }, expectedRevision));
      return { providers: described, disabledProviders: saved.disabledProviders, revision: saved.revision, cloudConfigured: saved.cloudConfigured };
    },
    async saveProviders(input: ModelProvider[], expectedRevision: number): Promise<ProviderConfigurationSnapshot> {
      const values = modelProvidersSchema.parse(input);
      const revision = modelRoutingRevisionSchema.parse(expectedRevision);
      const current = await read();
      if (current.revision !== revision) fail("模型路由已被更新，请重新加载后再保存", 409);
      const previous = await readProviders(revision);
      const providers = await providerAccess(async () => modelProvidersSchema.parse(await options.providers.normalize(values)), 400);
      const submitted = new Set(values.map(provider => JSON.stringify([provider.kind, provider.id])));
      if (providers.length !== submitted.size || providers.some(provider => !submitted.delete(JSON.stringify([provider.kind, provider.id])))) {
        fail("供应商配置无效，请检查后重试");
      }
      const retained = new Set(providers.map(provider => JSON.stringify([provider.kind, provider.id])));
      if (previous.some(provider => !retained.has(JSON.stringify([provider.kind, provider.id])))) fail("不能移除已有供应商，请保留供应商 ID");
      // 新加或改了代码的供应商再按“解析供应商”的规则检查一遍（例如不能导入模块）；没改代码的旧供应商不因此挡住保存。
      for (const provider of providers) {
        if (!provider.source || previous.some(item => item.kind === provider.kind && item.id === provider.id && item.source === provider.source)) continue;
        await providerAccess(() => options.providers.inspect(provider.kind, provider.source!, provider.config), 400);
      }
      const described = await describeProviders(providers, 400);
      const previousModels = await describeProviders(previous);
      const hasBinding = (available: ManagedModelProvider[], route: ModelRoute, target: ModelRouteTarget) => available.some(provider =>
        provider.id === target.providerId && provider.kind === (route.type === "text" ? "text" : "media")
          && provider.models.some(model => model.id === target.upstreamModelId && model.type === route.type));
      if (current.routes.some(route => route.enabled && route.targets.some(target => target.target === "backend"
        && hasBinding(previousModels, route, target) && !hasBinding(described, route, target)))) {
        fail("启用的模型路由必须绑定可用的上游模型");
      }
      const saved = await routeAccess(() => routing.saveProviders({ providers }, revision));
      return { providers: described, disabledProviders: saved.disabledProviders, revision: saved.revision, cloudConfigured: saved.cloudConfigured };
    },
    inspectProvider(kind: ModelProvider["kind"], source: string, config: ModelProvider["config"], models?: unknown): Promise<ManagedModelProvider> {
      const input = z.strictObject({ kind: z.enum(["text", "media"]), source: z.string().min(1).max(2 * 1024 * 1024),
        config: z.record(z.string(), z.json()) }).parse({ kind, source, config });
      return providerAccess(async () => managedProviderSchema.parse(await options.providers.inspect(input.kind, input.source, input.config, models)), 400);
    },
    async configureCloud(login: (() => Promise<string>) | undefined, expectedRevision: number, signal?: AbortSignal) {
      const revision = modelRoutingRevisionSchema.parse(expectedRevision);
      const current = await read();
      if (current.revision !== revision) fail("模型路由已被更新，请重新加载后再保存", 409);
      if (!login && !current.cloudConfigured) fail("请先登录 Toonflow 账号");
      signal?.throwIfAborted();
      const token = login ? await login() : (await readCloud(revision)).accountToken;
      const accountToken = z.string().trim().min(1).max(16384).parse(token);
      signal?.throwIfAborted();
      let cloud = await access(() => options.cloud.load(accountToken, signal), "平台 Toonflow 云端配置获取失败");
      try { cloud = options.cloud.parse(cloud); }
      catch { fail("平台 Toonflow 云端配置无效", 502); }
      signal?.throwIfAborted();
      const saved = await routeAccess(() => routing.saveCloud(JSON.parse(JSON.stringify(cloud)), revision));
      return { revision: saved.revision, cloudConfigured: saved.cloudConfigured };
    },
    resolve,
    resolveProviderAssistant,
    currentTerms,
    async capture<K extends ModelType>(type: K, providerId: string, modelId: string, request: unknown, context?: ModelRequestContext) {
      const platformFunded = !options.billing();
      const execution = await resolve(type, providerId, modelId, undefined, request);
      const seal = () => routeAccess(() => routing.sealExecution(JSON.parse(JSON.stringify({ kind: "multiTenantModelExecution", ...execution }))));
      // 平台承担的媒体任务不会预占，在封存快照时准入一次。收费任务留到 reserveSnapshot 时执行。
      const modelRouteCipher = platformFunded && options.runEvent ? await admit(execution.route, contextSchema.parse(context), true, seal) : await seal();
      return { modelRouteCipher, platformFunded, ...await audioMetering(execution) };
    },
    async catalog<K extends ModelType>(types: readonly K[], onEmpty?: (type: K, reason: "unconfigured" | "disabled" | "unpriced" | "unavailable" | "mixed") => void) {
      if (!options.enabled()) fail("多租户模型路由尚未开启", 403);
      const current = await read();
      const { catalog, availability } = await buildCatalog(current, types);
      if (onEmpty) for (const type of types) {
        const routes = current.routes.filter(route => route.type === type);
        const states = new Set(routes.filter(route => route.enabled).map(route => availability[route.id]));
        if (states.has("available")) continue;
        if (!routes.length) onEmpty(type, "unconfigured");
        else if (!states.size) onEmpty(type, "disabled");
        else if (states.size > 1) onEmpty(type, "mixed");
        else onEmpty(type, states.has("unpriced") ? "unpriced" : "unavailable");
      }
      return catalog;
    },
    quote,
    async quoteRequest<K extends ModelType>(type: K, providerId: string, modelId: string, request: unknown) {
      const execution = await resolve(type, providerId, modelId, undefined, request);
      if (!options.billing()) return null;
      const result = await routeAccess(() => quote(execution, maximumUsage(execution, request), request, "reserve"));
      if (!result) fail("当前模型暂时无法报价");
      return { ...result, ...await audioMetering(execution) };
    },
    async reserveSnapshot<K extends ModelType>(type: K, providerId: string, modelId: string, snapshot: string, request: unknown, context: ModelRequestContext) {
      const billing = requireBilling();
      const id = await reserve(await resolve(type, providerId, modelId, snapshot, request), context, billing);
      return id ?? fail("媒体任务预占失败，请联系管理员", 503);
    },
    finalize,
    claimSubmission(chargeId: string, userId: string, previous?: string) {
      return billingAccess(() => requireBilling().claimSubmission(chargeId, userId, previous));
    },
    async getCharge(chargeId: string, userId: string) {
      const { status, amount, submissionId } = await billingAccess(() => requireBilling().getCharge(chargeId, userId));
      return { status, amount, ...(submissionId ? { submissionId } : {}) };
    },
    async run<Upstream extends Upstreams[ModelType], Value>(input: ModelRunInput<Upstream, Value>) {
      // 在第一次尝试前选定一次。失败转移和流式响应结束沿用同一实例，不会随模块切换重复预占。
      const owner = assistantOwners.get(input.execution.route);
      if (owner && (input.context.actor?.role !== "admin" || input.context.actor.id !== owner || input.context.projectId)) fail("供应商助手身份无效", 403);
      const billing = owner ? undefined : options.billing();
      const chargeId = await reserve(input.execution as ModelExecution<Upstreams[ModelType]>, input.context, billing);
      const complete = async (outcome: ModelOutcome) => {
        if (input.delivered() && outcome.kind !== "usage") outcome = { kind: "unknown" };
        if (chargeId) return finalize(chargeId, input.context.actor?.id, outcome, undefined, billing);
        await notifyResult(input.context.requestId, input.context.actor?.id, outcome);
        return undefined;
      };
      const settleFailure = async (cause: unknown, outcome: ModelOutcome): Promise<never> => {
        let settlement: ModelFinalization | undefined;
        try { settlement = await complete(outcome); }
        catch (error) { throw runFailure(error, { status: "held" }); }
        throw runFailure(cause, settlement);
      };
      let attempts: ModelAttempt<Upstream>[];
      // 临时路由仅有一个指定上游，不读写成员路由的熔断表。
      try { attempts = owner ? input.execution.targets.map(item => attemptOf(input.execution, item)) : await orderAttempts(routing, input.execution); }
      catch (cause) { return settleFailure(cause, { kind: "notSubmitted" }); }
      let lastCause: unknown;
      let lastOutcome: ModelOutcome = { kind: "notSubmitted" };
      // 前面有一次尝试结果未知（上游可能已经执行）时，整个请求都按未知保留预占，不因后面的目标明确失败而退还。
      let uncertain = false;
      for (const attempt of attempts) {
        // 别的实例正在试探这个目标，换下一个。
        if (!await beginAttempt(routing, attempt)) continue;
        let result: { value: Value; outcome: ModelOutcome };
        try { result = await input.execute(chargeId, attempt); }
        catch (cause) {
          const aborted = input.signal?.aborted ?? false;
          const outcome = input.failure();
          // 熔断只统计已经发到上游的失败，本地参数或文件问题不算目标故障。
          if (!owner && !aborted && outcome.kind !== "notSubmitted") await failAttempt(routing, attempt);
          uncertain ||= outcome.kind === "unknown";
          lastOutcome = uncertain ? { kind: "unknown" } : outcome;
          // 还没向调用方交付内容、调用方也没取消，就换下一个目标；同一预占继续用于下一次尝试。
          if (aborted || input.delivered()) return settleFailure(cause, lastOutcome);
          lastCause = cause;
          continue;
        }
        if (!owner) await succeedAttempt(routing, attempt);
        // ACT: 结算失败只能保留预占，不能回到 execute 的失败分支将已交付内容退款。
        let settlement: ModelFinalization | undefined;
        try { settlement = await complete(result.outcome); }
        catch (cause) { throw runFailure(cause, { status: "held" }); }
        return { value: result.value, billing: settlement, attempt };
      }
      // 所有目标都失败或都在试探中：一个都没发出去时按未提交退还。
      return lastCause === undefined ? settleFailure(Object.assign(new Error("模型暂时不可用，请稍后重试"), { status: 503 }), { kind: "notSubmitted" })
        : settleFailure(lastCause, lastOutcome);
    },
    // 媒体任务自己管理尝试顺序（结果要落盘、能断点续传），用这几个方法与 run 共用同一套排序和熔断。
    orderAttempts<K extends ModelType>(execution: ModelExecution<Upstreams[K]>) { return orderAttempts(routing, execution); },
    beginAttempt: (attempt: ModelAttempt) => beginAttempt(routing, attempt),
    succeedAttempt: (attempt: ModelAttempt) => succeedAttempt(routing, attempt),
    failAttempt: (attempt: ModelAttempt) => failAttempt(routing, attempt),
    // 后台显示的熔断状态（所有实例共用，只含有失败记录或熔断过的目标）。
    async circuits(): Promise<ModelCircuitState[]> {
      return (await routeAccess(() => routing.listCircuits())).flatMap(state => {
        const target = modelRouteTargetSchema.safeParse(state.target);
        return target.success ? [{ routeId: state.routeId, target: target.data, failures: state.failures, openUntil: state.openUntil }] : [];
      });
    },
  };
}
