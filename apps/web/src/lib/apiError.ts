import { readonly, shallowRef } from "vue";
import { runtimeErrorLayers, type Diagnosis, type RuntimeErrorId, type RuntimeErrorLayer } from "@toonflow/contracts";
import type { TextModelCatalogReason } from "@/lib/textModelSelection";

export type ApiError = Error & {
  errorId?: RuntimeErrorId;
  status?: number;
  target?: { host?: string; port?: number };
  /** 服务端若返回结构化诊断，原样透传给界面渲染四段信息 */
  diagnosis?: Diagnosis;
  /** 服务端错误响应 data 中的结构化细节，例如导出错误码、缺失镜头与下一步 */
  details?: unknown;
};

export type LastApiError = Readonly<{
  errorId?: RuntimeErrorId;
  message: string;
  at: number;
  target?: { host?: string; port?: number };
}>;

type ApiErrorContext = {
  source?: "request" | "startup" | "providerInstall";
  serverMessage?: string;
  serverErrorId?: RuntimeErrorId;
  status?: number;
};

type FailureLike = {
  code?: string;
  name?: string;
  message?: string;
  canceled?: boolean;
  __CANCEL__?: boolean;
  response?: { status?: number; data?: { message?: unknown; errorId?: RuntimeErrorId; diagnosis?: Diagnosis; data?: unknown } };
};

const errorMessages: Record<RuntimeErrorId, string> = {
  "runtime.localServerUnavailable": "本地服务暂不可达，请先启动服务端（bun run dev 或 bun run start:server）后重试。",
  "runtime.proxyTargetMismatch": "页面代理目标与本地服务端口不一致，请统一 TOONFLOW_SERVER_PORT 后重启两个进程。",
  "runtime.proxyUnavailable": "无法连接本地服务，请确认服务端已启动，并核对 TOONFLOW_SERVER_PORT 与代理目标。",
  "runtime.pageBuildMissing": "页面构建产物不存在，请先运行 bun run build，再运行 bun run start:server。",
  "runtime.upstreamUnreachable": "名导漫剧创客AI 上游云服务不可达，本地功能仍可用；请检查网络或代理，或改用本地供应商。",
  "runtime.upstreamTimeout": "名导漫剧创客AI 上游云服务响应超时，可重试；本地功能仍可用。",
  "runtime.upstreamTls": "名导漫剧创客AI 上游证书或 TLS 校验失败，请检查系统时间与代理后重试。",
  "runtime.upstreamProxyAuth": "名导漫剧创客AI 上游代理认证失败，请检查网络设置中的代理账号后重试。",
  "runtime.upstreamResponseInvalid": "名导漫剧创客AI 上游响应格式异常，可稍后重试；本地功能仍可用。",
  "runtime.authRequired": "请先登录名导漫剧创客AI 账号后重试。",
  "runtime.authRejected": "登录状态已失效或账号已切换，请重新登录后重试。",
  "runtime.catalogEmptyNotConfigured": "还没有配置文本模型，请前往设置添加模型供应商。",
  "runtime.catalogEmptyNotLoggedIn": "未登录或账号供应商未安装，请登录并刷新供应商。",
  "runtime.catalogEmptyTenantUnpublished": "当前身份暂无已发布的文本模型，请联系管理员发布文本模型。",
  "runtime.catalogFailed": "模型目录读取失败，请刷新目录或检查网络后重试。",
  "runtime.providerUnreachable": "模型供应商不可达，请检查供应商地址与网络后重试。",
  "runtime.providerAuthRejected": "模型供应商拒绝了密钥，请检查供应商配置后重试。",
  "runtime.diagnosticUnavailable": "诊断暂不可用，仅本机页面或管理员可查看。",
};

export function runtimeErrorMessage(errorId: RuntimeErrorId | undefined) {
  return errorId ? errorMessages[errorId] : "";
}

export function runtimeErrorLayer(errorId: RuntimeErrorId | undefined): RuntimeErrorLayer | undefined {
  return errorId ? runtimeErrorLayers[errorId] : undefined;
}

export function catalogReasonToErrorId(reason: TextModelCatalogReason | undefined): RuntimeErrorId {
  if (reason === "notConfigured") return "runtime.catalogEmptyNotConfigured";
  if (reason === "accountUnavailable") return "runtime.catalogEmptyNotLoggedIn";
  if (reason === "tenantUnavailable") return "runtime.catalogEmptyTenantUnpublished";
  return "runtime.catalogFailed";
}

function parseTarget(value: string | undefined) {
  if (!value || typeof URL === "undefined") return undefined;
  try {
    const url = new URL(value);
    return { host: url.hostname, port: url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80 };
  } catch {
    return undefined;
  }
}

function requestTarget() {
  const injected = import.meta.env.toonflowProxyTarget;
  if (injected) return parseTarget(injected);
  if (typeof window !== "undefined") return parseTarget(window.location.origin);
  return undefined;
}

function isCanceled(cause: FailureLike) {
  return cause.canceled === true || cause.__CANCEL__ === true || cause.name === "CanceledError" || cause.name === "AbortError";
}

function isTimeout(cause: FailureLike) {
  return cause.code === "ECONNABORTED" || cause.code === "ETIMEDOUT" || cause.name === "TimeoutError";
}

export function toApiError(cause: unknown, context: ApiErrorContext = {}): ApiError {
  const failure = (cause ?? {}) as FailureLike;
  if (isCanceled(failure)) throw cause;
  const response = failure.response;
  const serverErrorId = context.serverErrorId ?? response?.data?.errorId;
  const serverMessage = context.serverMessage
    ?? (typeof response?.data?.message === "string" && response.data.message ? response.data.message : undefined);
  const status = context.status ?? response?.status;
  if (serverMessage || serverErrorId) {
    const error = new Error(serverMessage || runtimeErrorMessage(serverErrorId) || "请求失败") as ApiError;
    if (serverErrorId) {
      error.errorId = serverErrorId;
      error.target = requestTarget();
    }
    if (typeof status === "number") error.status = status;
    if (response?.data?.diagnosis) error.diagnosis = response.data.diagnosis;
    if (response?.data?.data !== undefined) error.details = response.data.data;
    return error;
  }
  const errorId: RuntimeErrorId = isTimeout(failure)
    ? "runtime.localServerUnavailable"
    : !response
      ? import.meta.env.DEV ? "runtime.proxyUnavailable" : "runtime.localServerUnavailable"
      : typeof status === "number" && status >= 500
        ? import.meta.env.DEV ? "runtime.proxyTargetMismatch" : "runtime.localServerUnavailable"
        : "runtime.localServerUnavailable";
  const error = new Error(runtimeErrorMessage(errorId)) as ApiError;
  error.errorId = errorId;
  error.target = requestTarget();
  if (typeof status === "number") error.status = status;
  return error;
}

const lastApiErrorState = shallowRef<LastApiError>();
export const lastApiError = readonly(lastApiErrorState);

export function recordLastApiError(error: ApiError) {
  if (!error?.message) return;
  const target = error.target;
  lastApiErrorState.value = {
    ...(error.errorId ? { errorId: error.errorId } : {}),
    message: error.message,
    at: Date.now(),
    ...(target ? { target } : {}),
  };
}