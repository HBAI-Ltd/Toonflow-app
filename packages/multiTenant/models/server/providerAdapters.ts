import { AsyncLocalStorage } from "node:async_hooks";
import { modelProviderSchema, modelProvidersSchema } from "../config";
import type { ManagedModelProvider, ModelProvider } from "../config";
import { translateMessage, validationOptions } from "@toonflow/multi-tenant-scaffold/host/lib/i18n";
import conf from "@toonflow/multi-tenant-scaffold/host/utils/conf";
import { getConfiguredProviders, providerSchema } from "@toonflow/multi-tenant-scaffold/host/utils/ai/provider";
import { getMediaProvider, listMediaProviders, mediaModelsSchema, replaceMediaProviderModels, validateMediaProviderSource, validateTextProviderSource } from "@toonflow/multi-tenant-scaffold/host/utils/media/provider";

// 仅在一次目录读取或路由保存中复用同一份源码的解析结果。保存供应商时的严格校验仍单独执行。
const mediaMetadata = new AsyncLocalStorage<{ cache: Map<string, ReturnType<typeof validateMediaProviderSource>>; pricing: boolean }>();
export function withMediaMetadata<T>(read: () => Promise<T>, pricing = false) {
  return mediaMetadata.run({ cache: new Map(), pricing }, read);
}

export function readMediaMetadata(source: string) {
  const context = mediaMetadata.getStore();
  const cached = context?.cache.get(source);
  if (cached) return cached;
  const metadata = validateMediaProviderSource(source, false, context?.pricing);
  context?.cache.set(source, metadata);
  return metadata;
}

function invalid(message: string): never { throw Object.assign(new Error(message), { status: 400 }); }

function jsonConfig(value: unknown): ModelProvider["config"] {
  return JSON.parse(JSON.stringify(value));
}

function normalizeProvider(input: ModelProvider): ModelProvider {
  const provider = modelProviderSchema.parse(input);
  if (provider.id.toLowerCase() === "toonflow") invalid("平台模型不能使用个人云端凭据");
  if (provider.kind === "media") {
    if (!provider.source) invalid("供应商源码不能为空");
    const metadata = readMediaMetadata(provider.source);
    if (metadata.id !== provider.id) invalid("供应商 ID 与代码不一致");
    return { ...provider, label: metadata.label };
  }
  const metadata = provider.source ? validateTextProviderSource(provider.source) : undefined;
  if (metadata && metadata.id !== provider.id) invalid("供应商 ID 与代码不一致");
  const defaults = metadata ? {
    ...metadata.configuration,
    ...Object.fromEntries(metadata.rules.flatMap(rule => typeof rule.field === "string" && rule.value !== undefined ? [[rule.field, rule.value]] : [])),
  } : {};
  const parsed = providerSchema.safeParse({ ...defaults, ...provider.config });
  if (!parsed.success) invalid("文本供应商配置无效");
  const models = mediaModelsSchema.safeParse(parsed.data.models.map(model => ({ ...model, type: "text" })), validationOptions());
  if (!models.success) invalid(models.error.issues.map(issue => translateMessage(issue.message)).join("; "));
  return { ...provider, label: metadata?.label ?? provider.label, config: jsonConfig({ ...provider.config, ...parsed.data }) };
}

function normalize(providers: ModelProvider[]): ModelProvider[] {
  return modelProvidersSchema.parse(providers).map(normalizeProvider);
}

function describe(providers: ModelProvider[]): ManagedModelProvider[] {
  return normalize(providers).map(provider => {
    if (provider.kind === "media") {
      const metadata = validateMediaProviderSource(provider.source!);
      return { ...provider, models: metadata.models, rules: metadata.rules,
        icon: metadata.icon, version: metadata.version, readme: metadata.readme, modelsUrl: metadata.modelsUrl };
    }
    const metadata = provider.source ? validateTextProviderSource(provider.source) : undefined;
    const configuration = providerSchema.parse(provider.config);
    return {
      ...provider, models: configuration.models.map(model => ({ ...model, type: "text" as const })), rules: metadata?.rules ?? [],
      icon: metadata?.icon ?? (typeof provider.config.icon === "string" ? provider.config.icon : undefined),
      version: metadata?.version ?? (typeof provider.config.version === "string" ? provider.config.version : undefined),
      readme: metadata?.readme ?? (typeof provider.config.readme === "string" ? provider.config.readme : undefined),
    };
  });
}

async function legacy(): Promise<ModelProvider[]> {
  const providers: ModelProvider[] = [];
  for (const value of getConfiguredProviders()) {
    if (typeof value?.id !== "string" || value.id.toLowerCase() === "toonflow" || !providerSchema.safeParse(value).success) continue;
    providers.push({ kind: "text", id: value.id, label: typeof value.label === "string" ? value.label : value.id, config: jsonConfig(value) });
  }
  const configurations = conf.get("settings", {}).mediaProviderConfigs as Record<string, unknown> | undefined;
  for (const metadata of await listMediaProviders()) {
    if (metadata.id.toLowerCase() === "toonflow" || metadata.loadError) continue;
    const provider = await getMediaProvider(metadata.id);
    const config = configurations?.[provider.id] ?? {};
    providers.push({ kind: "media", id: provider.id, label: provider.label, source: provider.source,
      config: modelProviderSchema.shape.config.parse(config) });
  }
  return normalize(providers);
}

function inspect(kind: ModelProvider["kind"], source: string, config: ModelProvider["config"], models?: unknown): ManagedModelProvider {
  // replaceMediaProviderModels 自己校验 models，不合格时给出具体原因。
  if (kind === "media" && models !== undefined) source = replaceMediaProviderModels(source, models as Parameters<typeof replaceMediaProviderModels>[1]);
  const metadata = kind === "media" ? validateMediaProviderSource(source, true) : validateTextProviderSource(source);
  const configuration = kind === "text" && models !== undefined ? { ...config, models } : config;
  return describe([{ kind, id: metadata.id, label: metadata.label, source, config: modelProviderSchema.shape.config.parse(configuration) }])[0]!;
}

export const providerAdapters = { legacy, normalize, describe, inspect };
