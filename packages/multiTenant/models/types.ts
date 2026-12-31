import type { ManagedModelProvider, ModelProvider, ModelRoute, ModelRouteTarget, ModelUsage } from "./config";
import type { ProviderModelPrice } from "@toonflow/providers/model";
import type { ModelPriceData } from "@toonflow/multi-tenant-scaffold/host/utils/channel";

export type ModelType = ModelRoute["type"];
// 一次请求解析出的路由与它全部可用的转发目标；每次尝试（ModelAttempt）只用其中一个目标。
export type ModelTargetUpstream<T = unknown> = { target: ModelRouteTarget; upstream: T };
export type ModelExecution<T = unknown> = { route: ModelRoute; revision: number; terms?: unknown; targets: ModelTargetUpstream<T>[] };
export type ModelAttempt<T = unknown> = { route: ModelRoute; revision: number; target: ModelRouteTarget; upstream: T };
// 后台显示的熔断状态：openUntil 大于当前时间表示熔断中。
export type ModelCircuitState = { routeId: string; target: ModelRouteTarget; failures: number; openUntil: number };
export type ModelActor = { id: string; role: "user" | "admin" };
export type ModelRequestContext = {
  actor: ModelActor | null;
  requestId: string;
  payload: unknown;
  scope?: string;
  projectId?: string;
  recoverExisting?: boolean;
};
export type UpstreamPrice = ProviderModelPrice;
export type AvailableModel = {
  target: ModelRouteTarget["target"];
  providerId: string;
  providerLabel: string;
  modelId: string;
  label: string;
  icon?: string;
  imageSizes?: string[];
  videoResolutions?: string[];
  videoSpecs?: { duration: number[]; resolution: string[] }[];
  type: ModelType;
  upstreamPrice?: UpstreamPrice;
  officialBillingType?: number;
  officialQuote?: ModelPriceData["billing"];
  contextWindow?: number;
  maxOutputTokens?: number;
};
export type PricingCatalog = { models: AvailableModel[]; priceSyncFailed: boolean; priceLoginRequired?: boolean; priceSyncedAt?: number };
export type PublicModel = {
  providerId: "multiTenant";
  providerLabel: string;
  routeId: string;
  modelId: string;
  label: string;
  salePrice?: unknown;
  priceLabel?: string;
};
export type ModelOutcome =
  | { kind: "usage"; usage: ModelUsage }
  | { kind: "notSubmitted" }
  | { kind: "rejected" | "failed" | "cancelled"; delivered: boolean }
  | { kind: "unknown" };
// 一次按量计费请求在账务里的结果：金额、是否封顶到了预占额、已结算还是已释放。
export type ModelSettlement = { amount: string; capped: boolean; status: "settled" | "released" };
export type ModelFinalization = ModelSettlement | { status: "held" };
// 只由宿主挂载。模型服务传递已验证的请求、用量和交付结果，不解释定价快照或改动钱包。
export type ModelBilling = {
  assertNoReservations(): Promise<void>;
  terms(routes: Pick<ModelRoute, "id" | "type">[], purpose?: "enable" | "request"): Promise<Map<string, { value: unknown; label: string }>>;
  needsDuration(terms: unknown): boolean;
  quote(terms: unknown, usage: ModelUsage, payload: unknown, phase: "reserve" | "settle"): { amount: string; unit: string } | null;
  before(input: { userId: string; requestId: string; requestHash: string; recoverExisting?: boolean;
    verifyPayer?(transaction: unknown): Promise<{ userId: string; projectId: string }>;
    route: Pick<ModelRoute, "id" | "type" | "label">; revision: number; terms: unknown; usage: ModelUsage; payload: unknown }): Promise<{ id: string }>;
  claimSubmission(chargeId: string, userId: string, previous?: string): Promise<string | null>;
  after(chargeId: string, userId: string, outcome: ModelOutcome, missingOkay?: boolean, submissionId?: string): Promise<ModelFinalization | undefined>;
  getCharge(requestId: string, userId: string): Promise<{ status: "reserved" | "settled" | "released"; amount: string; submissionId?: string }>;
};
export type ModelRunFailure = Error & { billing?: ModelFinalization; status?: number; code?: string };
export type ModelMap = { [K in ModelType]: unknown };

export type ModelCatalogResources<Cloud> = { cloud: Cloud | null; providers: ModelProvider[]; purpose?: "providerAssistant" };
export type ModelExecutionResources<Cloud> = { cloud(): Promise<Cloud>; providers(): Promise<ModelProvider[]> };

export interface ModelSource<T, Cloud extends Record<string, unknown>> {
  available(type: ModelType, resources: ModelCatalogResources<Cloud>): Promise<AvailableModel[]>;
  resolve(type: ModelType, target: ModelRouteTarget, resources: ModelExecutionResources<Cloud>): Promise<T>;
}

export interface ModelAdapter<T, Public, Cloud extends Record<string, unknown>> {
  sources: Record<ModelRouteTarget["target"], ModelSource<T, Cloud>>;
  restore(value: unknown, type: ModelType, target: ModelRouteTarget): T;
  publicModel(attempt: ModelAttempt<T>): Public;
  validate(attempt: ModelAttempt<T>, request: unknown): void;
  maximumUsage(attempt: ModelAttempt<T>, request: unknown): ModelUsage;
}

export type ModelGatewayOptions<Upstreams extends ModelMap, Catalogs extends ModelMap, Cloud extends Record<string, unknown>> = {
  enabled(): boolean;
  billing(): ModelBilling | undefined;
  runEvent?<T>(name: string, data: Readonly<Record<string, unknown>>, action: () => Promise<T>): Promise<T>;
  notifyEvent?(name: string, data: Readonly<Record<string, unknown>>): Promise<void>;
  payer?(userId: string, projectId: string): Promise<{ verifyPayer(transaction: unknown): Promise<{ userId: string; projectId: string }> }>;
  adapters: { [K in ModelType]: ModelAdapter<Upstreams[K], Catalogs[K], Cloud> };
  cloud: {
    parse(value: unknown): Cloud;
    load(token: string, signal?: AbortSignal): Promise<Cloud>;
    refreshPrices(cloud: Cloud, signal: AbortSignal): Promise<{
      cloud: Cloud; status: "success" | "failed" | "loginRequired"; billingTypes?: Map<string, number>;
      officialQuotes?: Map<string, ModelPriceData["billing"]>; syncedAt?: number;
    }>;
  };
  providers: {
    legacy(): Promise<ModelProvider[]>;
    normalize(providers: ModelProvider[]): Promise<ModelProvider[]> | ModelProvider[];
    describe(providers: ModelProvider[]): Promise<ManagedModelProvider[]> | ManagedModelProvider[];
    inspect(kind: ModelProvider["kind"], source: string, config: ModelProvider["config"], models?: unknown): Promise<ManagedModelProvider> | ManagedModelProvider;
  };
};

// 按权重依次尝试转发目标：本次尝试失败、还没向调用方交付内容、调用方也没有取消时，换下一个目标重试。
export type ModelRunInput<Upstream, Value> = {
  execution: ModelExecution<Upstream>;
  context: ModelRequestContext;
  signal?: AbortSignal;
  execute(chargeId: string | undefined, attempt: ModelAttempt<Upstream>): Promise<{ value: Value; outcome: ModelOutcome }>;
  failure(): ModelOutcome;
  delivered(): boolean;
};
