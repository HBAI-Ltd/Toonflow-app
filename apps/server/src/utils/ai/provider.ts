import { getBuiltinModels, getBuiltinProviders } from "@earendil-works/pi-ai/providers/all";
import { getSupportedThinkingLevels, type KnownApi, type Model, type ThinkingLevelMap } from "@earendil-works/pi-ai";
import { defaultThinkingLevels, thinkingLevels, type ThinkingLevel } from "@/lib/modelReasoning";
import type { ProviderModelPrice } from "@toonflow/providers/model";
import conf from "@/utils/conf";
import { findModelContextLimits } from "@/utils/ai/modelContextLimits";
import { modelIconSchema } from "@/utils/ai/modelIcon";
import { cliAdapterIds, type CliAdapterId } from "@/utils/ai/cli/adapters";
import { validateHeaderName, validateHeaderValue } from "node:http";
import { z } from "zod";

export const providerHeadersSchema = z.record(
  z.string().refine(name => {
    try { validateHeaderName(name); return true; } catch { return false; }
  }, "请求头名称无效"),
  z.string().refine(value => {
    try { validateHeaderValue("header", value); return true; } catch { return false; }
  }, "请求头值包含无效字符"),
).refine(headers => new Set(Object.keys(headers).map(name => name.toLowerCase())).size === Object.keys(headers).length,
  "请求头名称不能重复（不区分大小写）");

export function getProviderBaseUrl(apiUrl: string, protocol: string) {
  const url = new URL(apiUrl);
  url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  // Anthropic SDK 自带 /v1/messages；兼容旧配置中的 /v1，同时保留网关路径前缀。
  if (protocol === "anthropic-messages") url.pathname = url.pathname.replace(/\/v1$/, "") || "/";
  else if (url.pathname === "/") url.pathname = "/v1";
  return url.href.replace(/\/+$/, "");
}

export const reasoningEffortsSchema = z.union([
  z.literal(false),
  z.partialRecord(z.enum(thinkingLevels), z.string().min(1).refine(value => value.trim() === value, "接口值不能包含首尾空白").nullable())
    .refine(value => Object.entries(value).every(([level, wire]) => level === "off" || typeof wire === "string"), "仅关闭档位可省略接口值")
    .refine(value => Object.keys(value).some(level => level !== "off"), "请至少声明一个推理档位"),
]);

// 模型名后面显示的标签；style 是 CSS 文本，留空时用默认的灰色标签。
export const modelTagsSchema = z.array(z.object({ text: z.string().trim().min(1).max(40), style: z.string().max(500) })).max(10);
// 只接受带币种、计价方式和来源时间的模型报价。无效的扩展字段不能影响正常接入。
const unitAmount = z.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,12})?$/);
const priceSpec = z.string().min(1).max(128).refine(value => value.trim() === value);
const quoteFields = { currency: z.string().regex(/^[A-Z]{3}$/), syncedAt: z.number().int().positive().max(8640000000000000) };
const modelPrice = z.discriminatedUnion("mode", [
  z.strictObject({ ...quoteFields, mode: z.enum(["perRequest", "perSecond"]), amount: unitAmount }),
  z.strictObject({ ...quoteFields, mode: z.literal("byResolution"), unit: z.enum(["perRequest", "perSecond"]),
    rates: z.array(z.strictObject({ resolution: priceSpec, amount: unitAmount }))
      .min(1).max(30).refine(rows => new Set(rows.map(row => row.resolution)).size === rows.length) }),
  z.strictObject({ ...quoteFields, mode: z.literal("bySize"), unit: z.literal("perRequest"), referenceImageCost: unitAmount.optional(),
    rates: z.array(z.strictObject({ size: priceSpec, amount: unitAmount }))
      .min(1).max(30).refine(rows => new Set(rows.map(row => row.size)).size === rows.length) }),
  z.strictObject({ ...quoteFields, mode: z.literal("perMillionTokens"), input: unitAmount, output: unitAmount,
    cacheRead: unitAmount.optional(), cacheWrite: unitAmount.optional() }),
]) satisfies z.ZodType<ProviderModelPrice>;
export const modelUpstreamPriceSchema = modelPrice.optional().catch(undefined);

// 同一供应商内按 index 从小到大排，没写 index 的排在后面并保持原顺序。
export function compareModelIndex(left: { index?: number }, right: { index?: number }) {
  return (left.index ?? Number.MAX_SAFE_INTEGER) - (right.index ?? Number.MAX_SAFE_INTEGER);
}

export const providerSchema = z.object({
  apiUrl: z.url({ protocol: /^https?$/ }),
  apiKey: z.string(),
  headers: providerHeadersSchema.optional(),
  protocol: z.enum(["openai-completions", "openai-responses", "anthropic-messages"]),
  maxRequestImageBytes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  maxRequestBytes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  models: z.array(z.object({
    id: z.string(), label: z.string(),
    contextWindow: z.number().int().positive().optional(),
    maxOutputTokens: z.number().int().positive().optional(),
    reasoningEfforts: reasoningEffortsSchema.optional(),
    upstreamPrice: modelUpstreamPriceSchema,
    tags: modelTagsSchema.optional(),
    index: z.number().optional(),
    icon: modelIconSchema.optional(),
  })),
});

// cli 协议在本机启动命令行、不经 HTTP，只用于本机自定义供应商；多租户共用的 providerSchema 保持仅 HTTP。
// 命令行工具只能从已注册的适配器中选择，不接受自由填写的命令与参数：安全边界依赖每个适配器的关闭与核查。
export const cliProviderSchema = providerSchema.extend({ apiUrl: z.literal(""), protocol: z.literal("cli"), cli: z.enum(cliAdapterIds) });
export const localProviderSchema = z.discriminatedUnion("protocol", [providerSchema, cliProviderSchema]);

export const accountProviderSchema = providerSchema.extend({
  id: z.enum(["Toonflow", "toonflow"]), label: z.string().min(1), apiKey: z.literal(""),
  token: z.string().trim().min(1).max(16384).optional(),
  icon: z.string().optional(), version: z.string().optional(),
});

export function getAccountToken() {
  const account = conf.get("settings", {}).toonflowAccount as { token?: unknown } | null | undefined;
  return typeof account?.token === "string" ? account.token.trim() : "";
}

export function getAccountProvider() {
  const accountToken = getAccountToken();
  const parsed = accountProviderSchema.safeParse(conf.get("settings", {}).toonflowProvider);
  return accountToken && parsed.success && parsed.data.token ? { ...parsed.data, apiKey: parsed.data.token } : undefined;
}

export function isProviderDisabled(kind: "text" | "media", id: string) {
  const ids = (conf.get("settings", {}).disabledProviders as Record<string, unknown> | undefined)?.[kind];
  return Array.isArray(ids) && ids.includes(id);
}

// ACT: 上游余额报错没有统一错误码，按关键词粗判；误判只会多一段说明，不改原文。拿到 Toonflow 固定错误码后改为按码判断。
const balanceErrorPattern = /余额|额度|欠费|insufficient|quota|balance|credit|HTTP 402/i;

// 各平台独立计费：官方模型余额不足时说明用的是 Toonflow 账号余额，以及在其他平台充值后该选哪里的模型。
export function withOfficialBalanceHint(providerId: string, message: string) {
  if (providerId.toLowerCase() !== "toonflow" || !balanceErrorPattern.test(message)) return message;
  return `${message}\n当前使用的是 Toonflow 官方模型，使用 Toonflow 账号余额，可在「设置 → 账号与余额」充值。各平台独立计费，如果已在其他平台充值，请在模型列表中选择该平台的模型。`;
}

export function getConfiguredProviders() {
  const providers = conf.get("settings", {}).customProviders;
  const account = getAccountProvider();
  return [...(account ? [account] : []), ...(Array.isArray(providers) ? providers.filter(item => typeof item?.id !== "string" || item.id.toLowerCase() !== "toonflow") : [])];
}

const builtinModels: Model<KnownApi>[] = getBuiltinProviders().flatMap(provider => getBuiltinModels(provider));

export function getModelReasoning(providerId: string, model: z.infer<typeof providerSchema>["models"][number], { protocol, cli }: { protocol: string; cli?: CliAdapterId }) {
  const matches = builtinModels.filter(item => item.id === model.id);
  const base = matches.find(item => item.provider.toLowerCase() === providerId.toLowerCase() && item.api === protocol);
  const candidates = base ? [base] : matches;
  // cli 协议的档位以命令行工具公布的为准，获取模型列表或保存时写入 reasoningEfforts；没有读到时不提供档位。
  const efforts = model.reasoningEfforts ?? (cli ? false : undefined);
  const supported = candidates.map(item => item.reasoning ? getSupportedThinkingLevels(item) : []);
  const wireValue = (item: Model<KnownApi>, level: ThinkingLevel) => item.thinkingLevelMap?.[level] ?? (level === "off" ? undefined : level);
  // ACT: 中转站仅继承同 ID 模型共同支持且接口值一致的档位，不猜别名或取能力全集。
  const inheritedLevels: ThinkingLevel[] = candidates.length
    ? thinkingLevels.filter(level => candidates.every((item, index) => supported[index]!.includes(level)
      && wireValue(item, level) === wireValue(candidates[0]!, level)))
    // ACT: 目录未知不等于禁用，保留旧版低中高；额外档位由模型显式声明。
    : [...defaultThinkingLevels];
  const reasoningLevels = efforts === false ? [] : efforts
    ? thinkingLevels.filter(level => Object.hasOwn(efforts, level))
    : inheritedLevels;
  const reasoning = reasoningLevels.length > 0;
  const thinkingLevelMap: ThinkingLevelMap = {};
  for (const level of thinkingLevels) {
    if (!reasoningLevels.includes(level)) { thinkingLevelMap[level] = null; continue; }
    const wire = efforts ? efforts[level] : candidates[0] ? wireValue(candidates[0], level) : level;
    if (wire != null) thinkingLevelMap[level] = wire;
  }
  // ACT: 显式接口值声明使用 Anthropic effort 协议，避免 SDK 将映射值改为 token 预算。
  const compat = protocol === "anthropic-messages" && efforts
    ? { ...base?.compat, forceAdaptiveThinking: true, supportsMidConvoEffort: false }
    : base?.compat;
  return { reasoning, thinkingLevelMap, reasoningLevels, compat };
}

// 定价要能确认每一档的覆盖范围，不能拿推理时的缺省上限当成模型规格。
export function getDeclaredModelLimits(model: z.infer<typeof providerSchema>["models"][number]) {
  const limits = findModelContextLimits(model.id);
  if (limits) return { contextWindow: limits.contextWindow, maxTokens: limits.maxTokens };
  if (model.contextWindow != null && model.maxOutputTokens != null) {
    return { contextWindow: model.contextWindow, maxTokens: model.maxOutputTokens };
  }
}

export function getModelLimits(providerId: string, model: z.infer<typeof providerSchema>["models"][number]) {
  const declared = getDeclaredModelLimits(model);
  if (declared) return declared;
  const matches = builtinModels.filter(item => item.id === model.id);
  const exact = matches.find(item => item.provider === providerId);
  const candidates = exact ? [exact] : matches;
  // ACT: 只精确匹配 ID；跨供应商同名参数逐项一致才采用，不猜别名。
  const contextWindow = candidates.every(item => item.contextWindow === candidates[0]?.contextWindow) ? candidates[0]?.contextWindow : undefined;
  const maxTokens = candidates.every(item => item.maxTokens === candidates[0]?.maxTokens) ? candidates[0]?.maxTokens : undefined;
  return {
    contextWindow: model.contextWindow ?? contextWindow ?? 262144,
    maxTokens: model.maxOutputTokens ?? maxTokens ?? 32768,
  };
}
