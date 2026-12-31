import { z } from "zod";
import type { MediaModel } from "@toonflow/tools-scaffold/runtime";
import { providerSchema } from "@/utils/ai/provider";
import type { getModelReasoning } from "@/utils/ai/provider";
import { mediaModelsSchema } from "@/utils/media/provider";
import { currentIdentity, moduleMissing } from "@/utils/multiTenant/context";
import { getCapability } from "@/utils/multiTenant/registry";
import { isEnabled } from "@/utils/multiTenant/mode";

// 接入点：多租户下的平台模型服务。文本与媒体生成、对话这些创作功能的代码只认这里声明的形状，不引用模型服务模块；
// 对外模型解析成哪些转发目标、怎么报价、怎么预占与结算、怎么熔断，由当前请求绑定的模块版本提供。
// 单机模式不经过这里，直接用本机配置的供应商。

export type ModelKind = "text" | "image" | "video" | "audio";
export type EmptyModelReporter = (type: ModelKind, reason: "unconfigured" | "disabled" | "unpriced" | "unavailable" | "mixed") => void;
type TextProvider = z.infer<typeof providerSchema>;
/** 调用一个上游文本模型要用的内容：供应商连接配置与模型定义。 */
export const textUpstreamSchema = z.strictObject({ provider: providerSchema, model: providerSchema.shape.models.element });
export type TextUpstream = z.infer<typeof textUpstreamSchema>;
/** 调用一个上游媒体模型要用的内容：供应商源码、配置与模型定义；secretValues 是不能回显的值。 */
export const mediaUpstreamSchema = z.object({
  source: z.string().min(1).max(2 * 1024 * 1024),
  config: z.record(z.string(), z.json()),
  upstreamModelId: z.string().min(1).max(256),
  cloud: z.boolean(),
  secretValues: z.array(z.string().min(1)).default([]),
});
export type MediaUpstream = z.infer<typeof mediaUpstreamSchema> & { model: z.infer<typeof mediaModelsSchema>[number] };
export type PlatformUpstreams = { text: TextUpstream; image: MediaUpstream; video: MediaUpstream; audio: MediaUpstream };

/** 对外模型的一条路由：宿主只读名称。路由对宿主是不透明的，从接入点拿到什么就原样交还什么，不自己拼。 */
export type PlatformRoute = { id: string; label: string; type: ModelKind };
/** 一个转发目标：来源是本机后端的供应商或 Toonflow 云端；weight 数字小的先用。 */
export type PlatformTarget = { target: "backend" | "toonflowCloud"; providerId: string; upstreamModelId: string; weight: number };
/** 一次请求解析出的路由与它全部可用的转发目标；每次尝试只用其中一个目标。 */
export type PlatformExecution<Upstream = unknown, Route = PlatformRoute> = {
  route: Route; revision: number; targets: { target: PlatformTarget; upstream: Upstream }[]; terms?: unknown;
};
export type PlatformAttempt<Upstream = unknown, Route = PlatformRoute> = { route: Route; revision: number; target: PlatformTarget; upstream: Upstream };
/** 一次请求的用量：文本按 Token，媒体按次，音视频另可按秒。 */
export type PlatformUsage = { input?: number; output?: number; cacheRead?: number; cacheWrite?: number; requests?: number; seconds?: number };
/** 一次请求的结果证据：有可信用量才结算；明确没提交、或失败且没交付才释放；说不清的保留预占。 */
export type PlatformOutcome =
  | { kind: "usage"; usage: PlatformUsage }
  | { kind: "notSubmitted" }
  | { kind: "rejected" | "failed" | "cancelled"; delivered: boolean }
  | { kind: "unknown" };
export type PlatformSettlement = { amount: string; capped: boolean; status: "settled" | "released" } | { status: "held" };
export type PlatformRunFailure = Error & { billing?: PlatformSettlement; status?: number; code?: string };
export type PlatformRequestContext = {
  actor: { id: string; role: "user" | "admin" } | null;
  requestId: string;
  payload: unknown;
  scope?: string;
  projectId?: string;
  recoverExisting?: boolean;
};
/** 创作端目录里的一个平台模型：modelId 是对外名称，routeId 是不变的内部编号。 */
type PublicModel = { providerId: string; providerLabel: string; routeId: string; modelId: string; label: string; salePrice?: unknown; priceLabel?: string };
export type PlatformTextModel = PublicModel & {
  protocol: TextProvider["protocol"]; contextWindow: number; maxOutputTokens: number;
  reasoningLevels: ReturnType<typeof getModelReasoning>["reasoningLevels"];
};

// Route 是模型服务自己的路由类型：接上来的实现按它完整检查，宿主这边只当作 PlatformRoute 用。
export type PlatformModels<Route extends PlatformRoute = PlatformRoute> = {
  /** 转发目标的标识，用来记下一个任务已经试过哪些目标。 */
  targetKey(target: PlatformTarget): string;
  /** 把对外模型解析成转发目标；传入快照时按建任务时封存的内容恢复，传入请求时去掉不支持这次参数的目标。 */
  resolve<K extends ModelKind>(type: K, providerId: string, modelId: string, snapshot?: string, request?: unknown): Promise<PlatformExecution<PlatformUpstreams[K], Route>>;
  /** 供应商助手只解析管理员已保存的上游文本模型。 */
  resolveProviderAssistant?(providerId: string, modelId: string, actor: NonNullable<PlatformRequestContext["actor"]>): Promise<PlatformExecution<TextUpstream, Route>>;
  /** 复用已解析的路由，为本轮请求取得当前计费快照。 */
  currentTerms(route: Route): Promise<unknown>;
  /** 创作端可选的平台文本模型、媒体模型。 */
  textCatalog(onEmpty?: EmptyModelReporter): Promise<PlatformTextModel[]>;
  mediaCatalog(onEmpty?: EmptyModelReporter): Promise<MediaModel[]>;
  quote(execution: PlatformExecution<unknown, Route>, usage: PlatformUsage, request?: unknown): { amount: string; unit: string; revision: number } | null;
  quoteRequest(type: ModelKind, providerId: string, modelId: string, request: unknown): Promise<{ amount: string; unit: string; revision: number; needsDuration?: boolean } | null>;
  /** 把这次请求可用的路由与目标封存成密文，随任务保存，之后只按它恢复。 */
  capture(type: ModelKind, providerId: string, modelId: string, request: unknown, context?: PlatformRequestContext): Promise<{ modelRouteCipher: string; platformFunded: boolean; needsDuration?: boolean }>;
  /** 按封存的快照预占费用，返回计费记录的编号。 */
  reserveSnapshot(type: ModelKind, providerId: string, modelId: string, snapshot: string, request: unknown, context: PlatformRequestContext): Promise<string>;
  /** 按结果证据结算、释放或保留预占；没有计费记录时返回 undefined。 */
  finalize(chargeId: string | undefined, userId: string | undefined, outcome: PlatformOutcome, options?: { missingOkay?: boolean; submissionId?: string }): Promise<PlatformSettlement | undefined>;
  /** 每次新提交都要取得新的凭据。不同实例使用同一旧凭据时只有一个能取得提交权。 */
  claimSubmission(chargeId: string, userId: string, previous?: string): Promise<string | null>;
  getCharge(chargeId: string, userId: string): Promise<{ status: "reserved" | "settled" | "released"; amount: string; submissionId?: string }>;
  /** 预占、按权重依次尝试转发目标、结算一气呵成：本次尝试失败、还没交付内容、调用方也没取消时换下一个目标。 */
  run<Upstream extends PlatformUpstreams[ModelKind], Value>(input: {
    execution: PlatformExecution<Upstream, Route>;
    context: PlatformRequestContext;
    signal?: AbortSignal;
    execute(chargeId: string | undefined, attempt: PlatformAttempt<Upstream, Route>): Promise<{ value: Value; outcome: PlatformOutcome }>;
    failure(): PlatformOutcome;
    delivered(): boolean;
  }): Promise<{ value: Value; billing: PlatformSettlement | undefined; attempt: PlatformAttempt<Upstream, Route> }>;
  // 媒体任务自己管理尝试顺序（结果要落盘、能断点续传），用这几个方法与 run 共用同一套排序和熔断。
  orderAttempts(execution: PlatformExecution<MediaUpstream, Route>): Promise<PlatformAttempt<MediaUpstream, Route>[]>;
  /** 冷却到期的目标只放行一次试探；别的实例正在试探时返回 false，调用方换下一个目标。 */
  beginAttempt(attempt: PlatformAttempt<unknown, Route>): Promise<boolean>;
  succeedAttempt(attempt: PlatformAttempt<unknown, Route>): Promise<void>;
  failAttempt(attempt: PlatformAttempt<unknown, Route>): Promise<void>;
};

// 不缓存上次加载的实现。服务卸载后拒绝调用，不能回退到本机供应商。
export function platformModels() {
  return getCapability<{ platformModelService: PlatformModels }>("models.catalog")?.platformModelService ?? moduleMissing();
}

export function resolveProviderAssistant(providerId: string, modelId: string) {
  const actor = currentIdentity();
  if (!isEnabled() || actor?.role !== "admin") throw Object.assign(new Error("仅管理员可以使用供应商助手"), { status: 403 });
  return platformModels().resolveProviderAssistant?.(providerId, modelId, actor) ?? moduleMissing();
}

/** 直接使用供应商凭据的调用（供应商调试、本地模型、插件里的模型上下文等）在多租户下不允许：只能使用已发布的平台模型。 */
export function requireDirectModelAccess() {
  if (isEnabled()) throw Object.assign(new Error("多租户模式下只能使用已发布的平台模型"), { status: 403 });
}
