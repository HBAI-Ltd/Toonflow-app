import { z } from "zod";
import type { AvailableModel, ModelAdapter, ModelAttempt, ModelType, UpstreamPrice } from "../types";
import type { ModelRouteTarget } from "../config";
import { mediaUpstreamSchema, textUpstreamSchema } from "@toonflow/multi-tenant-scaffold/host/utils/ai/platformModels";
import type { MediaUpstream, TextUpstream } from "@toonflow/multi-tenant-scaffold/host/utils/ai/platformModels";
import { getDeclaredModelLimits, getModelLimits, getModelReasoning, providerSchema } from "@toonflow/multi-tenant-scaffold/host/utils/ai/provider";
import { getChannel, type ModelPriceData } from "@toonflow/multi-tenant-scaffold/host/utils/channel";
import { mediaModelsSchema, parseAccountProviderSources, validateMediaProviderSource } from "@toonflow/multi-tenant-scaffold/host/utils/media/provider";
import { imageRatioSchema } from "@toonflow/multi-tenant-scaffold/host/utils/media/schemas";
import { readMediaMetadata } from "./providerAdapters";
import { supplementEstimates } from "./mediaEstimates";

const mediaTypeSchema = z.enum(["image", "video", "audio"]);
const cloudLanguageSchema = providerSchema.extend({ token: z.string().trim().min(1).max(16384).optional() })
  .transform(value => ({ ...value, apiKey: value.token ?? value.apiKey }))
  .pipe(providerSchema.refine(value => !!value.apiKey.trim()));
const cloudDataSchema = z.object({
  accountToken: z.string().trim().min(1).max(16384),
  language: cloudLanguageSchema,
  mediaSource: z.string().min(1).max(2 * 1024 * 1024),
  mediaModels: mediaModelsSchema,
  mediaToken: z.string().trim().min(1).max(16384).optional(),
});
// 官方报价只属于当前 Web 账号的本次询价，不读取或写入站点的模型配置。
export const cloudSchema = cloudDataSchema.transform(cloud => {
  for (const model of cloud.language.models) delete model.upstreamPrice;
  for (const model of cloud.mediaModels) delete model.upstreamPrice;
  return cloud;
});
export type Cloud = z.infer<typeof cloudSchema>;

// 上游的形状（调用一个上游模型要用的内容）由宿主的生成代码定义，见 utils/ai/platformModels.ts。
const requestSchema = z.object({
  other: z.unknown().optional(), duration: z.number().finite().positive().optional(), resolution: z.string().optional(), ratio: z.string().optional(),
  size: z.string().optional(), mode: z.unknown().optional(), generateAudio: z.boolean().optional(), voice: z.string().optional(),
});
const secretField = /^keys?$|^host(?:name)?$|^port$|^protocol$|^proxy$|^model(?:Id)?$|^provider(?:Id)?$|api.?key|token|secret|password|auth|bearer|headers|cookie|credential|private.?key|access.?key|signature|url|endpoint|source|config/i;

function fail(message: string, status = 400): never { throw Object.assign(new Error(message), { status }); }

function quoteCurrency(item: ModelPriceData) {
  const key = item.currency.trim().toUpperCase();
  const currency = ["人民币", "人民币元", "RMB"].includes(key) ? "CNY" : key;
  const unit = item.priceUnit.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency) || !unit) return;
  if (currency === "CNY" && !["CNY", "RMB", "人民币", "人民币元", "元", "¥", "￥"].includes(unit)) return;
  return currency;
}

function cloudPrice(item: ModelPriceData, currency: string, syncedAt: number): UpstreamPrice | undefined {
  const { type, tokenUnit, inputPrice, outputPrice, cacheRead, cacheWrite, fixedPrice } = item.billing;
  const decimal = (value: number) => value.toLocaleString("en-US", { useGrouping: false, maximumSignificantDigits: 21 });
  if ((type === 1 || type === 4) && fixedPrice !== undefined && item.type !== "text") {
    return { currency, syncedAt, mode: "perRequest", amount: decimal(fixedPrice) };
  }
  if (type === 2 && fixedPrice !== undefined && item.type === "video") {
    return { currency, syncedAt, mode: "perSecond", amount: decimal(fixedPrice) };
  }
  if (type === 0 && tokenUnit === 1000000 && item.type === "text" && inputPrice !== undefined && outputPrice !== undefined) {
    return { currency, syncedAt, mode: "perMillionTokens", input: decimal(inputPrice), output: decimal(outputPrice),
      ...(cacheRead !== undefined ? { cacheRead: decimal(cacheRead) } : {}),
      ...(cacheWrite !== undefined ? { cacheWrite: decimal(cacheWrite) } : {}) };
  }
}

function applyCloudPrices(cloud: Cloud, catalog: ModelPriceData[]) {
  const syncedAt = Date.now();
  const prices = new Map<string, ModelPriceData | undefined>();
  const billingTypes = new Map<string, number>();
  const officialQuotes = new Map<string, ModelPriceData["billing"]>();
  const secrets = [cloud.accountToken, cloud.language.apiKey, cloud.mediaToken ?? "", ...Object.values(cloud.language.headers ?? {})];
  // 只按模型分类与上游 ID 精确对应官方 codeName。重复记录、显示名称或路由别名都不作匹配依据。
  for (const item of catalog) {
    const key = `${item.type}:${item.name}`;
    prices.set(key, prices.has(key) ? undefined : item);
  }
  function apply(model: TextUpstream["model"] | MediaUpstream["model"], type: ModelType) {
    const key = `${type}:${model.id}`;
    const item = prices.get(key);
    if (!item?.available) return;
    const { billing } = item;
    billingTypes.set(key, billing.type);
    if (item.icon && !containsSecret(item.icon, secrets)) model.icon = item.icon;
    const currency = quoteCurrency(item);
    if (!currency) return;
    model.upstreamPrice = cloudPrice(item, currency, syncedAt);
    // 仅当次管理员询价使用。模型未声明时长等情况也要保留官方单价，不能把它当作可直接开通的售价。
    if (currency === "CNY" && !containsSecret(billing, secrets)) officialQuotes.set(key, billing);
  }
  for (const model of cloud.language.models) apply(model, "text");
  for (const model of cloud.mediaModels) apply(model, model.type);
  return { billingTypes, officialQuotes, syncedAt };
}

// 只用平台账号的 Web 登录凭据。上游 401 不能使管理后台退出登录。
export async function refreshCloudPrices(cloud: Cloud, signal: AbortSignal) {
  let catalog: ModelPriceData[];
  try {
    catalog = await getChannel().getModelPrice({ type: "all" }, { token: cloud.accountToken, signal });
  } catch (cause) {
    if (signal.aborted) fail("请求已取消", 499);
    const status = (cause as { status?: number })?.status;
    return { cloud, status: status === 401 ? "loginRequired" as const : "failed" as const };
  }
  if (signal.aborted) fail("请求已取消", 499);
  const prices = applyCloudPrices(cloud, catalog);
  if (cloud.mediaToken) await supplementEstimates(cloud.mediaModels, prices.officialQuotes, cloud.mediaToken, signal);
  if (signal.aborted) fail("请求已取消", 499);
  return { cloud: cloudDataSchema.parse(cloud), status: "success" as const, ...prices };
}

export async function loadModelCloud(token: string, signal?: AbortSignal): Promise<Cloud> {
  let parsed: ReturnType<typeof parseAccountProviderSources>;
  try {
    const sources = await getChannel().getProviderSource({ token, signal });
    signal?.throwIfAborted();
    parsed = parseAccountProviderSources(sources);
  } catch (cause) {
    if (signal?.aborted) fail("请求已取消", 499);
    const status = (cause as { status?: number })?.status;
    if (status === 401 || status === 403) fail("Toonflow 账号授权无效，请重新登录");
    fail("同步 Toonflow 模型失败，请稍后重试", 502);
  }
  const payload = cloudSchema.safeParse({ accountToken: token, ...parsed });
  if (!payload.success) fail("平台 Toonflow 云端配置无效", 502);
  return JSON.parse(JSON.stringify(payload.data));
}

function textCapabilities({ target, upstream: { provider, model } }: Pick<ModelAttempt<TextUpstream>, "target" | "upstream">) {
  const limits = getModelLimits(target.providerId, model);
  return {
    protocol: provider.protocol, contextWindow: limits.contextWindow, maxOutputTokens: limits.maxTokens,
    reasoningLevels: getModelReasoning(target.providerId, model, provider).reasoningLevels,
  };
}
export type TextCapabilities = ReturnType<typeof textCapabilities>;

function supportsText(protocol: TextCapabilities["protocol"], maxTokens: number) {
  return protocol !== "openai-responses" || maxTokens >= 16;
}

function validateText({ target, upstream: { provider, model } }: Pick<ModelAttempt<TextUpstream>, "target" | "upstream">) {
  if (!supportsText(provider.protocol, getModelLimits(target.providerId, model).maxTokens)) {
    fail("Responses 模型的输出上限不能低于 16 Token");
  }
}

function textModels(provider: TextUpstream["provider"], providerId: string, providerLabel: string, target: ModelRouteTarget["target"], purpose?: "providerAssistant") {
  return provider.models.flatMap<AvailableModel>(model => {
    const entry = { target, providerId, providerLabel, modelId: model.id, label: model.label, type: "text" as const };
    if (!purpose) {
      const limits = target === "toonflowCloud" ? getDeclaredModelLimits(model) : undefined;
      return [{ ...entry, ...(model.icon ? { icon: model.icon } : {}),
        ...(limits ? { contextWindow: limits.contextWindow, maxOutputTokens: limits.maxTokens } : {}),
        ...(model.upstreamPrice?.mode === "perMillionTokens" ? { upstreamPrice: model.upstreamPrice } : {}) }];
    }
    const capabilities = textCapabilities({ target: { target, providerId, upstreamModelId: model.id, weight: 0 }, upstream: { provider, model } });
    return supportsText(provider.protocol, capabilities.maxOutputTokens) ? [{ ...entry, ...capabilities }] : [];
  });
}

function textUpstream(value: unknown, target: ModelRouteTarget): TextUpstream {
  const parsed = providerSchema.safeParse(value);
  if (!parsed.success) fail("平台模型上游配置无效", 503);
  const model = parsed.data.models.find(item => item.id === target.upstreamModelId);
  if (!model) fail("平台模型上游不存在", 503);
  const upstream = { provider: parsed.data, model };
  validateText({ target, upstream });
  return upstream;
}

const textAdapter: ModelAdapter<TextUpstream, TextCapabilities, Cloud> = {
  sources: {
    backend: {
      async available(type, { providers, purpose }) {
        if (type !== "text") return [];
        return providers.flatMap(value => {
          if (value.kind !== "text" || value.id.toLowerCase() === "toonflow") return [];
          const parsed = providerSchema.safeParse(value.config);
          if (!parsed.success) return [];
          return textModels(parsed.data, value.id, value.label, "backend", purpose);
        });
      },
      async resolve(_type, target, resources) {
        if (target.providerId.toLowerCase() === "toonflow") fail("平台模型不能使用个人云端凭据", 503);
        const providers = await resources.providers();
        return textUpstream(providers.find(item => item.kind === "text" && item.id === target.providerId)?.config, target);
      },
    },
    toonflowCloud: {
      async available(type, { cloud, purpose }) {
        return type === "text" && cloud ? textModels(cloud.language, "toonflow", "Toonflow", "toonflowCloud", purpose) : [];
      },
      async resolve(_type, target, resources) {
        if (target.providerId.toLowerCase() !== "toonflow") fail("平台模型上游配置无效", 503);
        return textUpstream((await resources.cloud()).language, target);
      },
    },
  },
  restore(value, _type, target) {
    const parsed = textUpstreamSchema.safeParse(value);
    if (!parsed.success || parsed.data.model.id !== target.upstreamModelId
      || !parsed.data.provider.models.some(item => item.id === target.upstreamModelId)) fail("平台模型上游配置无效", 503);
    validateText({ target, upstream: parsed.data });
    return parsed.data;
  },
  publicModel: textCapabilities,
  validate: validateText,
  maximumUsage(execution) {
    validateText(execution);
    const { contextWindow, maxOutputTokens } = textCapabilities(execution);
    // ACT: 沿用上下文、输出及缓存上限的保守预占；实际用量由协议适配层证明后交给网关结算。
    return { input: contextWindow, output: maxOutputTokens, cacheRead: contextWindow, cacheWrite: contextWindow };
  },
};

function secretsFrom(config: Record<string, unknown>, rules?: unknown) {
  const values: string[] = [];
  const visit = (value: unknown, sensitive = false) => {
    if (typeof value === "string") { if (sensitive && value.length) values.push(value); return; }
    if (value && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) visit(item, sensitive || secretField.test(key));
    }
  };
  visit(config);
  if (Array.isArray(rules)) {
    for (const rule of rules) if (typeof rule?.field === "string" && secretField.test(rule.field)) visit(rule.value, true);
  }
  return values;
}

// ACT: 少于 8 个字符的值不当作凭据比对：自建服务常填 "1"、"x" 这类占位密钥，按子串比会把 "16:9"、"1K"、"text" 误判成泄露，
// 这么短的值本身也不构成可用的凭据。
function containsSecret(value: unknown, secrets: string[]): boolean {
  if (typeof value === "string") return secrets.some(secret => secret.length >= 8 && value.includes(secret));
  return !!value && typeof value === "object" && Object.values(value).some(item => containsSecret(item, secrets));
}

function publicRules(value: unknown, secrets: string[]) {
  if (!Array.isArray(value)) return [];
  // ACT: 供应商脚本格式由宿主适配；目录只发布简单参数，排除任意事件、HTML、请求及嵌套规则。
  const scalar = z.union([z.string().max(512), z.number().finite(), z.boolean(), z.null()]);
  const schema = z.object({
    type: z.enum(["select", "radio", "checkbox", "switch", "inputNumber", "slider"]),
    field: z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,63}$/), title: z.string().max(200).optional(),
    value: z.union([scalar, z.array(scalar).max(100)]).optional(),
    options: z.array(z.object({ label: z.string().max(200), value: scalar })).max(200).optional(),
    props: z.object({ min: z.number().finite().optional(), max: z.number().finite().optional(), step: z.number().finite().positive().optional(),
      precision: z.number().int().min(0).max(10).optional(), multiple: z.boolean().optional(), clearable: z.boolean().optional() }).optional(),
  });
  return value.flatMap(item => {
    const parsed = schema.safeParse(item);
    if (!parsed.success || secretField.test(parsed.data.field) || ["constructor", "prototype", "__proto__"].includes(parsed.data.field)) return [];
    const text = JSON.stringify(parsed.data);
    if (containsSecret(parsed.data, secrets) || /https?:\/\/|Bearer\s|\bsk-[a-zA-Z0-9_-]{8}/i.test(text)) return [];
    return [parsed.data];
  });
}

function restoreMedia(value: unknown, type: ModelType, target: ModelRouteTarget): MediaUpstream {
  const parsed = mediaUpstreamSchema.safeParse(value);
  if (!parsed.success || parsed.data.upstreamModelId !== target.upstreamModelId
    || parsed.data.cloud !== (target.target === "toonflowCloud")) fail("媒体任务路由快照无效", 409);
  let metadata: ReturnType<typeof validateMediaProviderSource>;
  try { metadata = validateMediaProviderSource(parsed.data.source); }
  catch { fail("媒体任务路由快照无效", 409); }
  if (metadata.id !== (parsed.data.cloud ? "toonflow" : target.providerId)) fail("媒体任务路由快照无效", 409);
  const model = metadata.models.find(item => item.id === target.upstreamModelId && item.type === type);
  if (!model) fail("媒体任务路由快照无效", 409);
  return { ...parsed.data, model,
    secretValues: [...new Set([...parsed.data.secretValues, ...secretsFrom(parsed.data.config, metadata.rules)])] };
}

// 请求的值在模型声明的可选项里；模型没声明可选项、或请求没带这个参数时不限制。
const declared = <T>(options: T[] | undefined, value: T | undefined) => value === undefined || !options?.length || options.includes(value);

function validateMedia({ upstream }: ModelAttempt<MediaUpstream>, request: unknown) {
  const parsed = requestSchema.safeParse(request);
  if (!parsed.success) fail("模型参数不在平台允许的范围内");
  const { other, duration, resolution, ratio, size, mode, generateAudio, voice } = parsed.data;
  const { model } = upstream;
  // 时长、分辨率、比例、尺寸、模式、声音与音色按这个目标的模型声明校验：不支持的目标由网关跳过，
  // 全部不支持就在预占前拒绝，非法参数不会发到上游，也就不会计入共享路由的熔断。
  if (model.type === "video") {
    const rows = model.durationResolutionMap ?? [];
    if (rows.length && !rows.some(row => declared(row.duration, duration) && declared(row.resolution, resolution) && declared(row.ratio, ratio))) {
      fail("所选模型不支持当前的时长、分辨率或比例，请重新选择");
    }
    if (mode !== undefined && Array.isArray(model.mode) && model.mode.length && !model.mode.some(item => JSON.stringify(item) === JSON.stringify(mode))
      || generateAudio !== undefined && model.audio !== "optional" && generateAudio !== (model.audio === true)) {
      fail("所选模型不支持当前的生成模式或声音设置，请重新选择");
    }
  }
  if (model.type === "image" && (!declared(model.imageSizes, size) || !declared(model.imageRatios, ratio))) fail("所选模型不支持当前的图片尺寸或比例，请重新选择");
  if (model.type === "audio" && !declared(model.voices?.map(item => item.voice), voice)) fail("所选模型不支持当前的音色，请重新选择");
  if (other === undefined) return;
  function invalid(): never { fail("模型参数不在平台允许的范围内"); }
  if (!other || typeof other !== "object" || Array.isArray(other)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(other))) invalid();
  const values = Object.entries(other);
  if (!values.length) return;
  const rules = new Map(publicRules(upstream.model.rules, upstream.secretValues).map(rule => [rule.field, rule]));
  for (const [field, value] of values) {
    const rule = rules.get(field);
    if (!rule || secretField.test(field) || containsSecret(value, upstream.secretValues)) invalid();
    if (rule.type === "switch" || rule.type === "checkbox" && !rule.options?.length) {
      if (typeof value !== "boolean") invalid();
    } else if (rule.type === "inputNumber" || rule.type === "slider") {
      if (typeof value !== "number" || !Number.isFinite(value)) invalid();
      const { min, max, precision, step } = rule.props ?? {};
      if (min !== undefined && value < min || max !== undefined && value > max) invalid();
      if (precision !== undefined) {
        const tolerance = Math.min(Math.abs(value) * Number.EPSILON * 8, 10 ** -precision * 1e-8);
        if (Math.abs(value - Number(value.toFixed(precision))) > tolerance) invalid();
      }
      if (step !== undefined) {
        const base = min ?? 0;
        const steps = (value - base) / step;
        const tolerance = Math.min(1e-8, Math.max(Math.abs(value / step), Math.abs(base / step), Math.abs(steps)) * Number.EPSILON * 8);
        if (!Number.isFinite(steps) || Math.abs(steps - Math.round(steps)) > tolerance) invalid();
      }
    } else {
      const options = rule.options ?? [];
      const selected = rule.type === "checkbox" || rule.props?.multiple ? value : [value];
      if (!Array.isArray(selected) || selected.length > 200
        || selected.some(item => !options.some(option => option.value === item))) invalid();
    }
  }
}

function mediaCapabilities({ route, upstream: { model, secretValues } }: ModelAttempt<MediaUpstream>) {
  const safeString = z.string().min(1).max(128).refine(value => !/[\u0000-\u001f\u007f]|https?:\/\//i.test(value));
  const mode = z.enum(["text", "singleImage", "multiReference", "startEndRequired", "endFrameOptional", "startFrameOptional"]);
  const referenceMode = z.string().regex(/^(?:image|video|audio)Reference:(?:[1-9]\d?|1\d{2}|2[0-4]\d|25[0-6])$/);
  const safe = z.object({
    mode: z.array(z.union([mode, z.array(referenceMode).min(1).max(3)])).max(32).optional(),
    durationResolutionMap: z.array(z.object({
      duration: z.array(z.number().positive()).max(100),
      resolution: z.array(safeString).max(100),
      ratio: z.array(safeString).max(100).optional(),
    })).max(100).optional(),
    audio: z.union([z.boolean(), z.literal("optional")]).optional(),
    imageSizes: z.array(safeString).max(100).optional(), imageRatios: z.array(imageRatioSchema).max(100).optional(),
    voices: z.array(z.object({ title: safeString, voice: safeString })).max(1000).optional(),
  }).safeParse(model);
  if (!safe.success || containsSecret(safe.data, secretValues)) fail("平台模型能力配置无效", 503);
  return { type: mediaTypeSchema.parse(route.type), supportsPrice: true, ...safe.data, rules: publicRules(model.rules, secretValues) };
}
export type MediaCapabilities = ReturnType<typeof mediaCapabilities>;

function mediaPricing(model: MediaUpstream["model"]) {
  const price = model.upstreamPrice;
  const videoSpecs = model.type === "video" ? model.durationResolutionMap?.map(({ duration, resolution }) => ({
    duration: duration.filter(seconds => seconds > 0 && seconds <= 3600), resolution: resolution.filter(value => value.trim()),
  })) : undefined;
  const specs = model.type === "image" ? { imageSizes: model.imageSizes }
    : model.type === "video" ? { videoSpecs, videoResolutions: [...new Set(videoSpecs?.flatMap(row => row.resolution))] } : {};
  if (model.type === "image" && price?.mode === "bySize") {
    const rates = price.rates.filter(rate => !model.imageSizes?.length || model.imageSizes.includes(rate.size));
    if (rates.length) return { ...specs, upstreamPrice: { ...price, rates } };
  }
  if (price?.mode === "byResolution" && videoSpecs?.length) {
    const rates = price.rates.filter(rate => videoSpecs.some(row => row.resolution.includes(rate.resolution)
      && (price.unit === "perRequest" || row.duration.length)));
    if (rates.length) return { ...specs, upstreamPrice: { ...price, rates } };
  }
  // 按秒计价需要网关可以核对时长，和 maximumUsage 采用相同的声明。
  if (price?.mode === "perRequest" || (model.type === "video" && price?.mode === "perSecond"
    && model.durationResolutionMap?.some(row => row.duration.some(seconds => seconds > 0)))) return { ...specs, upstreamPrice: price };
  return specs;
}

const mediaAdapter: ModelAdapter<MediaUpstream, MediaCapabilities, Cloud> = {
  sources: {
    backend: {
      async available(type, { providers }) {
        if (type === "text") return [];
        return providers.flatMap(provider => {
          if (provider.kind !== "media" || provider.id.toLowerCase() === "toonflow" || !provider.source) return [];
          const metadata = readMediaMetadata(provider.source);
          return metadata.models.filter(model => model.type === type).map(model => ({ target: "backend" as const,
            providerId: provider.id, providerLabel: provider.label, modelId: model.id, label: model.label, icon: model.icon, type, ...mediaPricing(model) }));
        });
      },
      async resolve(type, target, resources) {
        if (target.providerId.toLowerCase() === "toonflow") fail("平台模型不能使用个人云端凭据", 503);
        const providers = await resources.providers();
        const provider = providers.find(item => item.kind === "media" && item.id === target.providerId);
        if (!provider?.source) fail("平台模型上游配置无效", 503);
        const metadata = readMediaMetadata(provider.source);
        if (metadata.id !== target.providerId) fail("平台模型上游配置无效", 503);
        const model = metadata.models.find(item => item.id === target.upstreamModelId && item.type === type);
        if (!model) fail("平台模型上游不存在", 503);
        return { source: provider.source, config: provider.config, model, upstreamModelId: target.upstreamModelId, cloud: false,
          secretValues: secretsFrom(provider.config, metadata.rules) };
      },
    },
    toonflowCloud: {
      async available(type, { cloud }) {
        if (type === "text") return [];
        return cloud?.mediaModels.filter(model => model.type === type).map(model => ({ target: "toonflowCloud" as const,
          providerId: "toonflow", providerLabel: "Toonflow", modelId: model.id, label: model.label, icon: model.icon, type, ...mediaPricing(model) })) ?? [];
      },
      async resolve(type, target, resources) {
        if (target.providerId.toLowerCase() !== "toonflow") fail("平台模型上游配置无效", 503);
        const cloud = await resources.cloud();
        const model = cloud.mediaModels.find(item => item.id === target.upstreamModelId && item.type === type);
        if (!model) fail("平台模型上游不存在", 503);
        let metadata: ReturnType<typeof validateMediaProviderSource>;
        try { metadata = readMediaMetadata(cloud.mediaSource); }
        catch { fail("平台模型上游配置无效", 503); }
        if (metadata.id !== "toonflow") fail("平台模型上游配置无效", 503);
        return { source: cloud.mediaSource, config: {}, model, upstreamModelId: target.upstreamModelId, cloud: true,
          secretValues: [cloud.accountToken, cloud.language.apiKey, ...(cloud.mediaToken ? [cloud.mediaToken] : []), ...secretsFrom({}, metadata.rules)] };
      },
    },
  },
  restore: restoreMedia,
  publicModel: mediaCapabilities,
  validate: validateMedia,
  maximumUsage(attempt, request) {
    validateMedia(attempt, request);
    const { duration, resolution, ratio } = requestSchema.parse(request);
    // 按秒计费只能采用供应商明确支持的时长组合。没有时长声明的目标仍可按次计费。
    const known = attempt.route.type === "video" && duration !== undefined && attempt.upstream.model.durationResolutionMap?.some(row =>
      row.duration.includes(duration) && declared(row.resolution, resolution) && declared(row.ratio, ratio));
    return { requests: 1, ...(known ? { seconds: duration } : {}) };
  },
};

export type ModelUpstreams = { text: TextUpstream; image: MediaUpstream; video: MediaUpstream; audio: MediaUpstream };
export type ModelCapabilities = { text: TextCapabilities; image: MediaCapabilities; video: MediaCapabilities; audio: MediaCapabilities };
export const modelAdapters = { text: textAdapter, image: mediaAdapter, video: mediaAdapter, audio: mediaAdapter };
