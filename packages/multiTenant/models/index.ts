// 模型服务：供应商、显式模型路由（多个转发目标、权重与熔断）、平台云端凭据，以及统一的模型网关（分派、报价、计费编排）。
// 表、查询和迁移在 tables.ts；页面可用的纯契约在 config.ts；网关的类型在 types.ts。
// 定制时整包替换：保持 createModelGateway 的参数与返回对象不变即可。
export { createModelGateway } from "./gateway";
export type * from "./types";
export { defaultModelCircuit, getTargetKey, getPublicModelId, modelRouteSchema, modelRoutesSchema, modelRoutingRevisionSchema, modelUsageSchema, publicModelIdSchema, modelProviderSchema, modelProvidersSchema } from "./config";
export type { ManagedModelProvider, ModelCircuit, ModelProvider, ModelRoute, ModelRouteTarget, ModelRoutingSnapshot, ModelUsage, ProviderConfigurationSnapshot } from "./config";
