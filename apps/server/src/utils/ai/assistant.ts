import { raceWithAbortSignal } from "@earendil-works/pi-ai/utils/abort";
import type { AssistantMessage, Context } from "@earendil-works/pi-ai";
import { configureAttempt, getConfiguredModel, platformModels, streamAi } from "@/utils/ai";
import type { TextUpstream } from "@/utils/ai/platformModels";
import { currentIdentity } from "@/utils/multiTenant/context";

// 后台只接收纯文本。每轮从登录身份解析临时路由，站点承担上游费用，不接入项目、文件或工具。
export async function askAdminModel(providerId: string, modelId: string, systemPrompt: string, prompt: string, signal: AbortSignal, maxOutputTokens: 4096 | 16384 = 4096): Promise<string> {
  const actor = currentIdentity();
  if (actor?.role !== "admin") throw Object.assign(new Error("仅管理员可以使用后台助手"), { status: 403 });
  signal.throwIfAborted();
  const gateway = platformModels();
  const configured = await getConfiguredModel(providerId, modelId, "providerAssistant");
  if (!configured.execution) throw Object.assign(new Error("所选文本模型不可用，请重新选择"), { status: 503 });
  const context: Context = { systemPrompt, messages: [{ role: "user", content: prompt, timestamp: Date.now() }] };
  let stream: ReturnType<typeof streamAi> | undefined;
  try {
    signal.throwIfAborted();
    const { value } = await gateway.run<TextUpstream, AssistantMessage>({
      execution: configured.execution,
      context: { actor, requestId: crypto.randomUUID(), payload: { providerId, modelId, context } },
      signal,
      async execute(_chargeId, attempt) {
        signal.throwIfAborted();
        const current = configureAttempt(configured, attempt);
        current.model.maxOutputTokens = Math.min(current.model.maxOutputTokens, maxOutputTokens);
        stream = streamAi(current, context, signal, [], undefined, "providerAssistant");
        const message = await raceWithAbortSignal(stream.result(), signal);
        if (message.stopReason === "error" || message.stopReason === "aborted") throw new Error("文本模型请求失败");
        const usage = await raceWithAbortSignal(stream.billingUsage(), signal);
        return { value: message, outcome: usage ? { kind: "usage", usage } : { kind: "unknown" } };
      },
      delivered: () => false,
      failure: () => !stream?.upstreamSubmitted() ? { kind: "notSubmitted" }
        : stream.upstreamRejected() ? { kind: "rejected", delivered: false } : { kind: "unknown" },
    });
    signal.throwIfAborted();
    if (value.stopReason === "stop" && !value.content.some(part => part.type === "toolCall")) {
      const text = value.content.filter(part => part.type === "text").map(part => part.text).join("").trim();
      if (text && text.length <= maxOutputTokens * 6) return text;
    }
  } catch {
    // 不向管理页转发供应商的原始错误、请求地址或鉴权信息。
    signal.throwIfAborted();
    throw Object.assign(new Error("AI 请求失败，请检查文本模型的连接配置后重试。"), { status: 502 });
  }
  throw Object.assign(new Error("AI 未返回完整的文本回复，请缩小范围后重试。"), { status: 502 });
}
