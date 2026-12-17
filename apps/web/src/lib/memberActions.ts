import { translate } from "@toonflow/i18n/vue";
import { currentUser } from "@/stores/multiTenant";
import { beforeTenantAction } from "@/pages/multiTenant/tenantUi";

// 多租户的目录参数是项目编号。绝对路径、文件名、用户输入和请求对象均不交给页面模块。
export async function beforeMemberAction(name: Parameters<typeof beforeTenantAction>[0], kind: string, directory?: unknown, signal?: AbortSignal) {
  const member = currentUser.value;
  if (member?.role !== "user") return;
  const projectId = typeof directory === "string" && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(directory) ? directory : undefined;
  signal?.throwIfAborted();
  await beforeTenantAction(name, { kind, projectId }, signal);
  signal?.throwIfAborted();
  if (currentUser.value?.id !== member.id || currentUser.value.role !== "user") throw new Error(translate("登录状态已变化，请重新登录"));
}

// 兼容已发布的节点 UMD。仅识别宿主的两个生成入口，报价、轮询、取消以及外部地址不参与。
export function beforeModelFetch(input: RequestInfo | URL, init?: RequestInit) {
  const request = input instanceof Request ? input : undefined;
  if ((init?.method ?? request?.method)?.toUpperCase() !== "POST") return;
  const target = new URL(request ? request.url : String(input), window.location.href);
  if (target.origin !== window.location.origin) return;
  const media = target.pathname === "/api/ai/media/generate";
  if (!media && target.pathname !== "/api/ai/generate") return;
  // 节点封装传入的是已序列化字符串。其他调用方的 Request 和流式请求体不读取、不克隆。
  let data: { directory?: unknown; mediaType?: unknown } | undefined;
  if (typeof init?.body === "string") {
    try { data = JSON.parse(init.body); } catch { /* 无效请求交由原接口校验。 */ }
  }
  const type = data?.mediaType;
  const kind = !media ? "text" : type === "image" || type === "video" || type === "audio" ? type : "media";
  const signal = init?.signal ?? request?.signal;
  // 用户取消只阻止尚未提交的任务。正式提交仍使用独立的超时信号，避免断线后丢失任务状态。
  const waiting = media && init ? Reflect.get(init, Symbol.for("toonflow.mediaWaitingSignal")) : undefined;
  const guardSignal = waiting instanceof AbortSignal ? signal ? AbortSignal.any([waiting, signal]) : waiting : signal;
  return beforeMemberAction("model.generate", kind, data?.directory, guardSignal).catch(error => {
    if (!media || guardSignal?.aborted) throw error;
    // 页面已明确拒绝且未发单，节点无需轮询一个不存在的任务。
    throw Object.assign(new Error(error instanceof Error ? error.message : translate("生成请求被拒绝")), { mediaTaskRejected: true });
  });
}
