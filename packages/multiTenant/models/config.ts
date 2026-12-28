import type { ProviderModelFields } from "@toonflow/providers/model";
import { z } from "zod";

// 模型服务只配置路由、转发目标、用量和供应商。
const publicModelIdMessage = "对外模型 ID 须为 1 到 128 个字符，以字母或数字开头，仅支持字母、数字、点、下划线、冒号和短横线";
export const publicModelIdSchema = z.string().trim().min(1, publicModelIdMessage).max(128, publicModelIdMessage)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/, publicModelIdMessage);

// 转发目标：权重从 0 开始，数字越小越先用；同一权重的目标随机分流，失败或熔断后按权重依次往下转。
export const modelRouteTargetSchema = z.strictObject({
  target: z.enum(["backend", "toonflowCloud"]),
  providerId: z.string().trim().min(1).max(96),
  upstreamModelId: z.string().trim().min(1).max(256),
  weight: z.number().int().min(0).max(100),
});
// 熔断：某个目标连续失败 failures 次后暂停 cooldownSeconds 秒，到时放行一次试探，成功即恢复。
export const modelCircuitSchema = z.strictObject({
  failures: z.number().int().min(1).max(100),
  cooldownSeconds: z.number().int().min(5).max(86400),
});
export const defaultModelCircuit = { failures: 5, cooldownSeconds: 60 } as const;

export function getTargetKey(target: Pick<ModelRouteTarget, "target" | "providerId" | "upstreamModelId">) {
  return JSON.stringify([target.target, target.providerId, target.upstreamModelId]);
}

export const modelRouteSchema = z.strictObject({
  id: z.uuid(),
  publicId: publicModelIdSchema.optional(),
  label: z.string().trim().min(1).max(128),
  type: z.enum(["text", "image", "video", "audio"]),
  enabled: z.boolean(),
  targets: z.array(modelRouteTargetSchema).min(1).max(10)
    .refine(targets => new Set(targets.map(getTargetKey)).size === targets.length, "转发目标不能重复"),
  circuit: modelCircuitSchema,
});

export const modelRoutesSchema = z.array(modelRouteSchema).max(500)
  .refine(routes => new Set(routes.map(route => route.id)).size === routes.length, "模型路由 ID 不能重复")
  .refine(routes => {
    const identifiers = new Map<string, string>();
    return routes.every(route => [route.id, getPublicModelId(route)].every(identifier => {
      const owner = identifiers.get(identifier);
      if (owner !== undefined && owner !== route.id) return false;
      identifiers.set(identifier, route.id);
      return true;
    }));
  }, "对外模型 ID 不能重复，也不能与其他路由的内部 ID 相同");
export const modelRoutingRevisionSchema = z.number().int().min(0).max(2147483646);
// 一次请求的用量：文本按 Token（输入、输出、缓存读取、缓存写入），图片与音频按次，视频另可按秒。
const usageCount = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const modelUsageSchema = z.strictObject({
  input: usageCount.optional(),
  output: usageCount.optional(),
  cacheRead: usageCount.optional(),
  cacheWrite: usageCount.optional(),
  requests: usageCount.optional(),
  seconds: z.number().finite().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
});
export type ModelUsage = z.infer<typeof modelUsageSchema>;
export type ModelRoute = z.infer<typeof modelRouteSchema>;
export type ModelRouteTarget = z.infer<typeof modelRouteTargetSchema>;
export type ModelCircuit = z.infer<typeof modelCircuitSchema>;
export type ModelRoutingSnapshot = { routes: ModelRoute[]; revision: number; cloudConfigured: boolean; disabledProviders: ProviderIdentity[] };
export type RouteAvailability = "available" | "unpriced" | "unavailable";
export type AdminModelRouting = ModelRoutingSnapshot & { availability: Record<string, RouteAvailability> | null };

export function getPublicModelId(route: Pick<ModelRoute, "id" | "publicId">) {
  return route.publicId ?? route.id;
}

export const providerIdentitySchema = z.strictObject({
  kind: z.enum(["text", "media"]),
  id: z.string().trim().min(1).max(96).regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,95}$/),
});
export type ProviderIdentity = z.infer<typeof providerIdentitySchema>;
export const providerActionSchema = providerIdentitySchema.extend({
  action: z.enum(["enable", "disable", "remove"]),
  expectedRevision: modelRoutingRevisionSchema,
});
export type ProviderAction = z.infer<typeof providerActionSchema>;

export function providerDisabled(disabled: ProviderIdentity[], kind: ProviderIdentity["kind"], id: string) {
  return disabled.some(item => item.kind === kind && item.id === id);
}

export const modelProviderSchema = providerIdentitySchema.extend({
  label: z.string().trim().min(1).max(128),
  source: z.string().min(1).max(2 * 1024 * 1024).optional(),
  config: z.record(z.string(), z.json()),
});
export const modelProvidersSchema = z.array(modelProviderSchema).max(100)
  .refine(providers => new Set(providers.map(provider => JSON.stringify([provider.kind, provider.id]))).size === providers.length,
    "供应商 ID 不能重复");
export type ModelProvider = z.infer<typeof modelProviderSchema>;
export type ManagedModelProvider = ModelProvider & {
  models: (ProviderModelFields & Record<string, unknown>)[];
  modelsUrl?: string;
  rules?: Record<string, unknown>[];
  version?: string;
  icon?: string;
  readme?: string;
};
export type ProviderConfigurationSnapshot = Omit<ModelRoutingSnapshot, "routes"> & { providers: ManagedModelProvider[] };
