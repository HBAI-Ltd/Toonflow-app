import type { Request } from "express";
import { hasActiveAgentRuns } from "@toonflow/multi-tenant-scaffold/host/agent/runtime/sessions";
import { getChannel } from "@toonflow/multi-tenant-scaffold/host/utils/channel";
import type { LoginParams } from "@toonflow/multi-tenant-scaffold/host/utils/channel";
import { hasActiveTasks } from "@toonflow/multi-tenant-scaffold/host/utils/media/tasks";
import { getPublicModelId, getTargetKey } from "../config";
import type { ModelProvider, ModelRoute } from "../config";
import type { PlatformModels } from "@toonflow/multi-tenant-scaffold/host/utils/ai/platformModels";
import { requireAdmin } from "@toonflow/multi-tenant-scaffold/host/control";
import type { HostModule } from "@toonflow/multi-tenant-scaffold/host/control";
import { modelGateway } from "./gateway";
import { withMediaMetadata } from "./providerAdapters";

// 只向宿主公开可定价的目录，不含供应商或密钥。旧数据只用于迁移。
export async function listProducts() {
  return (await modelGateway.read()).routes.map(route => ({
    id: route.id, publicId: getPublicModelId(route), label: route.label, type: route.type, enabled: route.enabled,
  }));
}
export const legacyPrices = modelGateway.legacyPrices;

export async function getModelRouting(req: Request) {
  requireAdmin(req);
  return withMediaMetadata(async () => modelGateway.adminRouting(await modelGateway.read()));
}

export async function getAvailableModels(req: Request, purpose?: "providerAssistant" | "providerManagement") {
  requireAdmin(req);
  return withMediaMetadata(() => modelGateway.available(purpose));
}

export async function getPricingCatalog(req: Request, expectedRevision: number, refreshCloud: boolean, signal: AbortSignal) {
  requireAdmin(req);
  return withMediaMetadata(() => modelGateway.pricingCatalog(expectedRevision, refreshCloud, signal), true);
}

// 各转发目标的熔断状态（所有实例共用），后台在路由卡片和图谱上显示。
export async function getModelCircuits(req: Request) {
  requireAdmin(req);
  return modelGateway.circuits();
}

export async function saveModelRouting(req: Request, input: ModelRoute[], expectedRevision: number) {
  requireAdmin(req);
  return withMediaMetadata(async () => modelGateway.adminRouting(await modelGateway.save(input, expectedRevision)));
}

async function loginCloud(credentials: LoginParams, signal: AbortSignal) {
  try {
    const { token } = await getChannel().loginWeb(credentials, { signal });
    return token;
  } catch (cause) {
    if (signal.aborted) throw Object.assign(new Error("请求已取消"), { status: 499 });
    const status = (cause as { status?: number })?.status;
    // 上游账号登录失败不能触发管理后台的会话退出。
    if (status === 429) throw Object.assign(new Error("Toonflow 登录过于频繁，请稍后重试"), { status });
    if (status && status >= 400 && status < 500) {
      throw Object.assign(new Error("Toonflow 登录失败，请检查账号、密码和图形验证码"), { status: 400 });
    }
    throw Object.assign(new Error("暂时无法登录 Toonflow，请稍后重试"), { status: 502 });
  }
}

export async function configureModelCloud(req: Request, credentials: LoginParams | undefined, expectedRevision: number, signal: AbortSignal) {
  requireAdmin(req);
  return modelGateway.configureCloud(credentials && (() => loginCloud(credentials, signal)), expectedRevision, signal);
}

export async function getModelProviders(req: Request, savedOnly = false) {
  requireAdmin(req);
  return modelGateway.getProviders(savedOnly);
}

export async function saveModelProviders(req: Request, providers: ModelProvider[], expectedRevision: number) {
  requireAdmin(req);
  return modelGateway.saveProviders(providers, expectedRevision);
}

export async function inspectModelProvider(req: Request, kind: ModelProvider["kind"], source: string, config: ModelProvider["config"], models?: unknown) {
  requireAdmin(req);
  return modelGateway.inspectProvider(kind, source, config, models);
}

// 文本与媒体生成、对话共用同一网关。宿主从当前版本的导出中读取，不写跨版本单例。
export const platformModelService = {
  targetKey: getTargetKey,
  resolveProviderAssistant: modelGateway.resolveProviderAssistant,
  resolve: modelGateway.resolve, currentTerms: modelGateway.currentTerms,
  textCatalog: onEmpty => modelGateway.catalog(["text"], onEmpty),
  mediaCatalog: onEmpty => withMediaMetadata(() => modelGateway.catalog(["image", "video", "audio"], onEmpty)),
  quote: modelGateway.quote, quoteRequest: modelGateway.quoteRequest,
  capture: modelGateway.capture, reserveSnapshot: modelGateway.reserveSnapshot, finalize: modelGateway.finalize, getCharge: modelGateway.getCharge,
  claimSubmission: modelGateway.claimSubmission,
  run: modelGateway.run, orderAttempts: execution => modelGateway.orderAttempts<"image">(execution), beginAttempt: modelGateway.beginAttempt,
  succeedAttempt: modelGateway.succeedAttempt, failAttempt: modelGateway.failAttempt,
} satisfies PlatformModels<ModelRoute>;

// 对话、接口文档和手动试跑可能包含敏感信息，不写进后台操作日志。正式保存仍沿用供应商管理接口。
const assistantRequests = [
  ...["create", "run", "control", "answer", "toolResult"].map(name => `POST /api/singleAgent/${name}`),
  "POST /api/browser/input", "POST /api/providers/media/validate", "POST /api/providers/debug/run",
];

export default {
  emits: ["model.request", "model.finalized"],
  memberFeatures: ["models.catalog"],
  name: modelGateway.name, access: modelGateway.access, prepare: () => modelGateway.prepare(),
  async beforeUnload() {
    if (hasActiveTasks() || hasActiveAgentRuns()) {
      throw Object.assign(new Error("还有进行中的媒体任务或对话，请完成后再切换模型服务"), { status: 409 });
    }
    await modelGateway.beforeUnload();
  },
  hostAccess: {
    admin: ["GET /api/singleAgent/providerTools", "GET /api/browser/stream", "POST /api/providers/models", ...assistantRequests],
    unaudited: ["POST /api/providers/models", ...assistantRequests],
    // 平台模型目录：页面外壳启动要读，管理员与成员都能读。
    shared: ["GET /api/ai/models", "GET /api/ai/media/models"],
    // 成员的模型调用：文本生成、媒体报价与生成、本人任务的状态与取消。
    user: ["generate", "media/price", "media/generate", "media/tasks/status", "media/tasks/cancel"].map(name => `POST /api/ai/${name}`),
  },
} satisfies HostModule;
