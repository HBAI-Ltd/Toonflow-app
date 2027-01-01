import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import type { AssistantMessage, Context, Model, Tool } from "@earendil-works/pi-ai";
import { z } from "zod";
import { readReference } from "@/utils/media/generation";
import { createFileTransport, getUnsupportedFileText, type FileProvider } from "@/utils/ai/files";
import { getRequestFiles } from "@/utils/ai/requestFiles";
import { dirname, resolve } from "node:path";
import { mkdir, readFile, stat } from "@toonflow/file";
import { withWorkspaceWrite } from "@/utils/workspace";
import { lockWorkspaceFiles, resolveWorkspacePath, writeWorkspaceFile } from "@/utils/workspace/files";
import { getReadableFileMimeType } from "@/lib/documentFormats";
import type { ThinkingLevel } from "@/lib/modelReasoning";
import { readDocument } from "@/utils/documents";
import { compareModelIndex, getConfiguredProviders, getModelLimits, getModelReasoning, getProviderBaseUrl, isProviderDisabled, localProviderSchema, providerSchema } from "@/utils/ai/provider";
import { streamCli } from "@/utils/ai/cli";
import { platformModels, requireDirectModelAccess, resolveProviderAssistant } from "@/utils/ai/platformModels";
import type { EmptyModelReporter, PlatformAttempt, PlatformExecution, TextUpstream } from "@/utils/ai/platformModels";
import { isEnabled } from "@/utils/multiTenant/mode";
import { createBillingUsageTracker } from "@/utils/ai/billingUsage";

export { platformModels, requireDirectModelAccess } from "@/utils/ai/platformModels";
export { fetchProviderModels } from "@/utils/ai/models";
export { cliAdapters } from "@/utils/ai/cli/adapters";
export { listCliModels } from "@/utils/ai/cli";
export { accountProviderSchema, getAccountProvider, getAccountToken, getConfiguredProviders, getModelLimits, getModelReasoning, localProviderSchema, providerSchema, reasoningEffortsSchema, withOfficialBalanceHint } from "@/utils/ai/provider";

export async function getConfiguredModel(providerId: string, modelId: string, purpose?: "providerAssistant") {
  const execution = purpose === "providerAssistant" ? await resolveProviderAssistant(providerId, modelId)
    : isEnabled() ? await platformModels().resolve("text", providerId, modelId) : undefined;
  // 多租户下先按权重最高的目标组装，创作端看到的能力与它一致；真正发请求时用 configureAttempt 按每次尝试的目标重新组装。
  const primary = execution && [...execution.targets].sort((left, right) => left.target.weight - right.target.weight)[0];
  if (isEnabled() && !primary?.upstream) throw Object.assign(new Error("平台模型上游不存在"), { status: 503 });
  return buildConfiguredModel(providerId, modelId, execution, primary && { route: execution.route, revision: execution.revision, ...primary });
}

type TextExecution = PlatformExecution<TextUpstream>;
type TextAttempt = PlatformAttempt<TextUpstream>;

function buildConfiguredModel(providerId: string, modelId: string, execution?: TextExecution, attempt?: TextAttempt) {
  const resolved = attempt?.upstream;
  if (!execution && isProviderDisabled("text", providerId)) throw Object.assign(new Error("该供应商已停用，请在「文本模型」设置中启用"), { status: 400 });
  // 多租户路由只接受 HTTP 供应商；cli 协议仅来自本机自定义供应商。
  const parsed = resolved ? providerSchema.safeParse(resolved.provider) : localProviderSchema.safeParse(getConfiguredProviders().find(item => item?.id === providerId));
  if (!parsed.success) {
    const official = providerId.toLowerCase() === "toonflow";
    throw Object.assign(new Error(official ? "请先登录 Toonflow 账号并刷新供应商" : "请先在设置中配置模型供应商"), { status: official ? 401 : 400 });
  }
  const provider = parsed.data;
  const model = resolved?.model ?? provider.models.find(item => item.id === modelId);
  if (!model) throw Object.assign(new Error("所选模型不存在，请重新选择"), { status: 400 });
  // cli 协议不经 HTTP；SDK 注册模型时要求非空地址，这里写入适配器 ID，供 streamCli 选择命令行工具。
  const baseUrl = provider.protocol === "cli" ? `cli://${provider.cli}` : getProviderBaseUrl(provider.apiUrl, provider.protocol);
  const upstreamProviderId = attempt?.target.providerId ?? providerId;
  const limits = getModelLimits(upstreamProviderId, model);
  return {
    provider,
    model: { ...model, label: execution?.route.label ?? model.label, ...getModelReasoning(upstreamProviderId, model, provider), contextWindow: limits.contextWindow, maxOutputTokens: limits.maxTokens },
    baseUrl, execution, route: execution?.route, revision: execution?.revision, publicProviderId: providerId, publicModelId: modelId,
  };
}

// 失败转移时按这次尝试的转发目标重新组装上游地址、协议、密钥与模型能力。
export function configureAttempt(configured: ConfiguredModel, attempt: TextAttempt) {
  return buildConfiguredModel(configured.publicProviderId, configured.publicModelId, configured.execution, attempt);
}

export type ConfiguredModel = Awaited<ReturnType<typeof getConfiguredModel>>;

export async function saveTextResult(target: { directory: string; project: string; userId: string; file: string }, message: AssistantMessage) {
  const text = message.content.filter(part => part.type === "text").map(part => part.text).join("");
  if (message.stopReason !== "stop" || !text.trim()) throw new Error("文本生成未返回完整正文");
  const { directory, project, userId, file } = target;
  const path = resolve(directory, file);
  const release = lockWorkspaceFiles([path]);
  try {
    await withWorkspaceWrite({ directory, project, target: path, bytes: Buffer.byteLength(text) }, async () => {
      const current = await resolveWorkspacePath(directory, file, true);
      if (current.path !== path) throw Object.assign(new Error("文本节点的结果目录已变化"), { status: 409 });
      await mkdir(dirname(path), { recursive: true });
      await writeWorkspaceFile(path, text, true);
    }, userId);
  } finally { release(); }
}

export function getLocalModelAuth({ provider, execution, baseUrl }: ConfiguredModel, purpose?: "providerAssistant") {
  if (provider.apiKey || provider.protocol === "cli") return;
  if (!purpose && (execution || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(baseUrl).hostname))) return;
  // 本机和后台助手的无密钥请求不借用宿主环境凭据。仅满足 SDK 校验，取消自动鉴权头，保留显式配置的头。
  return { apiKey: "unused", headers: { authorization: null, "x-api-key": null, ...provider.headers } };
}

export async function listAiModels(onEmpty?: EmptyModelReporter) {
  if (isEnabled()) return platformModels().textCatalog(onEmpty);
  return getConfiguredProviders().flatMap(item => {
    const parsed = localProviderSchema.and(z.object({ id: z.string().min(1), label: z.string() })).safeParse(item);
    if (!parsed.success || isProviderDisabled("text", parsed.data.id)) return [];
    const provider = parsed.data;
    return provider.models.filter(model => model.id.trim()).sort(compareModelIndex).map(model => {
      const limits = getModelLimits(provider.id, model);
      return {
        providerId: provider.id, providerLabel: provider.label, protocol: provider.protocol, modelId: model.id, label: model.label, tags: model.tags, icon: model.icon,
        contextWindow: limits.contextWindow, maxOutputTokens: limits.maxTokens,
        reasoningLevels: getModelReasoning(provider.id, model, provider).reasoningLevels,
      };
    });
  });
}

export function publicAiMessage(configured: ConfiguredModel, message: AssistantMessage, usageKnown = true) {
  if (!configured.route) return message;
  const priceQuote = usageKnown && configured.execution ? platformModels().quote(configured.execution, message.usage) : undefined;
  return {
    role: message.role, content: message.content, api: message.api,
    provider: configured.publicProviderId, model: configured.publicModelId,
    usage: {
      input: message.usage.input, output: message.usage.output, cacheRead: message.usage.cacheRead,
      cacheWrite: message.usage.cacheWrite, totalTokens: message.usage.totalTokens,
      // ACT: SDK cost 默认按美元解释；平台报价单独携带币种和精确金额，不将它伪装成上游 cost 或结算记录。
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: message.stopReason, timestamp: message.timestamp,
    ...(message.providerThinkingLevel === undefined ? {} : { providerThinkingLevel: message.providerThinkingLevel }),
    usageKnown,
    modelRouteRevision: configured.revision,
    ...(message.errorMessage ? { errorMessage: "模型请求失败，请稍后重试" } : {}),
    ...(priceQuote ? { priceQuote: { ...priceQuote, routeRevision: configured.revision } } : {}),
  };
}

const aiApis = {
  "openai-completions": openAICompletionsApi(),
  "openai-responses": openAIResponsesApi(),
  "anthropic-messages": anthropicMessagesApi(),
  cli: { streamSimple: streamCli },
};

export const aiReferenceSchema = z.discriminatedUnion("dataType", [
  z.object({ dataType: z.literal("STRING"), value: z.string().max(1000000) }),
  z.object({ dataType: z.literal("IMAGE"), value: z.object({ url: z.string().min(1).max(4096), mimeType: z.string().startsWith("image/") }) }),
  z.object({ dataType: z.literal("VIDEO"), value: z.object({ url: z.string().min(1).max(4096), mimeType: z.string().startsWith("video/") }) }),
  z.object({ dataType: z.literal("FILE"), value: z.object({ url: z.string().min(1).max(4096), mimeType: z.string().min(1).max(128) }) }),
]);

export async function readAiReferences(
  directory: string | undefined,
  references: z.infer<typeof aiReferenceSchema>[],
  signal?: AbortSignal,
  provider?: FileProvider,
) {
  return Promise.all(references.map(async (item) => {
    signal?.throwIfAborted();
    if (item.dataType === "STRING") return { dataType: item.dataType, value: item.value };
    if (!directory) throw Object.assign(new Error("文件参考需要工作目录"), { status: 400 });
    if (item.dataType === "FILE") {
      if (!getReadableFileMimeType(item.value.url, item.value.mimeType)) throw Object.assign(new Error("不支持此参考文件格式"), { status: 400 });
      const { path } = await resolveWorkspacePath(directory, item.value.url);
      const info = await stat(path);
      if (!info.isFile() || info.size > 100 * 1024 * 1024) throw Object.assign(new Error("参考文档须为不超过 100 MB 的文件"), { status: 400 });
      const content = await readDocument(item.value.url, await readFile(path, { signal }), item.value.mimeType);
      signal?.throwIfAborted();
      return { dataType: "STRING" as const, value: `参考文档：${item.value.url}\n${content.toString("utf8")}` };
    }
    const unsupported = provider && getUnsupportedFileText(provider, { path: item.value.url, mimeType: item.value.mimeType });
    if (unsupported) return { dataType: "STRING" as const, value: unsupported };
    const media = await readReference(directory, { path: item.value.url, mimeType: item.value.mimeType }, item.dataType.toLowerCase(), signal);
    return { dataType: item.dataType, value: `data:${media.mimeType};base64,${media.data}` };
  }));
}

export function referenceContent(protocol: string, prompt: string, references: Awaited<ReturnType<typeof readAiReferences>>, referenceOffset = 0) {
  const textPart = (text: string) => ({ type: protocol === "openai-responses" ? "input_text" : "text", text });
  const content: object[] = [textPart(prompt)];
  references.forEach((item, index) => {
    content.push(textPart(`{{ref ${referenceOffset + index + 1}}}${item.dataType === "STRING" ? `\n${item.value}` : ""}`));
    if (item.dataType === "STRING") return;
    if (protocol === "openai-completions") {
      content.push(item.dataType === "IMAGE"
        ? { type: "image_url", image_url: { url: item.value } }
        : { type: "video_url", video_url: { url: item.value } });
    } else if (protocol === "openai-responses") {
      const extension = item.value.slice(11, item.value.indexOf(";")).replace("quicktime", "mov");
      content.push(item.dataType === "IMAGE"
        ? { type: "input_image", image_url: item.value, detail: "auto" }
        : { type: "input_file", filename: `reference${referenceOffset + index + 1}.${extension}`, file_data: item.value });
    } else {
      const separator = item.value.indexOf(",");
      content.push({
        type: item.dataType === "IMAGE" ? "image" : "document",
        source: { type: "base64", media_type: item.value.slice(5, item.value.indexOf(";")), data: item.value.slice(separator + 1) },
      });
    }
  });
  return content;
}

const jsonValueSchema = JSON.stringify({ anyOf: [
  { type: "string" }, { type: "number" }, { type: "boolean" }, { type: "null" },
  { type: "array", items: {} }, { type: "object", propertyNames: { type: "string" }, additionalProperties: {} },
] });

function stripRefs(value: unknown, refs: Set<unknown>): unknown {
  if (Array.isArray(value)) return value.map(item => stripRefs(item, refs));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).flatMap(([key, item]) => {
    if (key === "$ref" && refs.has(item)) return [];
    const next = stripRefs(item, refs);
    // draft-07 带说明的引用写成 allOf:[{$ref}]，去掉引用后整项等价于任意值。
    return key === "allOf" && JSON.stringify(next) === "[{}]" ? [] : [[key, next]];
  }));
}

// ACT: z.json() 生成递归 $ref，部分本地引擎（如 LM Studio 的 llama.cpp）按参数拆分 schema 后无法解析根定义。
// 仅把与 z.json() 输出逐字一致的“任意 JSON 值”定义替换为等价的 {}；其他递归结构保持原样，Zod 输出格式变化时不再匹配并原样发送。
export function portableTools(tools?: Tool[]) {
  return tools?.map(tool => {
    const refs = new Set<string>();
    for (const key of ["$defs", "definitions"]) {
      const definitions = (tool.parameters as Record<string, unknown>)[key];
      if (typeof definitions !== "object" || definitions === null) continue;
      for (const [name, definition] of Object.entries(definitions)) {
        const ref = `#/${key}/${name}`;
        if (JSON.stringify(stripRefs(definition, new Set([ref]))) === jsonValueSchema) refs.add(ref);
      }
    }
    if (!refs.size) return tool;
    const parameters = stripRefs(tool.parameters, refs) as Record<string, Record<string, unknown> | undefined>;
    for (const key of ["$defs", "definitions"]) {
      const definitions = parameters[key];
      if (!definitions) continue;
      for (const name of Object.keys(definitions)) if (refs.has(`#/${key}/${name}`)) delete definitions[name];
      if (!Object.keys(definitions).length) delete parameters[key];
    }
    return { ...tool, parameters: parameters as unknown as Tool["parameters"] };
  });
}

export function streamAi(
  configured: ConfiguredModel,
  context: Context,
  signal: AbortSignal,
  references: Awaited<ReturnType<typeof readAiReferences>> = [],
  thinkingLevel?: ThinkingLevel,
  purpose?: "providerAssistant",
) {
  const { provider, model: configuredModel, baseUrl } = configured;
  const model: Model<typeof provider.protocol> = {
    id: configuredModel.id, name: configuredModel.label, provider: "toonflow", api: provider.protocol, baseUrl,
    // SDK 用 reasoning=false 保留供应商默认行为，显式关闭时仍需模型的 off 映射。
    reasoning: thinkingLevel !== undefined && configuredModel.reasoning,
    thinkingLevelMap: configuredModel.thinkingLevelMap,
    compat: thinkingLevel === undefined ? undefined : configuredModel.compat,
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: configuredModel.contextWindow,
    maxTokens: configuredModel.maxOutputTokens,
  };
  const usageTracker = createBillingUsageTracker(provider.protocol);
  const files = createFileTransport({ ...provider, apiUrl: baseUrl }, {
    signal, ...(configured.route ? { fetch: usageTracker.fetch(globalThis.fetch) } : {}),
  });
  const requestContext = configured.route ? {
    ...context,
    messages: context.messages.map(message => message.role === "assistant"
      && message.provider === configured.publicProviderId && message.model === configured.publicModelId
      && (message as AssistantMessage & { modelRouteRevision?: unknown }).modelRouteRevision === configured.revision
      // ACT: 对外只留逻辑身份；同一路由版本进入 SDK 时恢复内部身份，避免工具循环误判跨模型而丢弃推理签名。
      ? { ...message, provider: model.provider, model: model.id } : message),
  } : context;
  const stream = aiApis[provider.protocol].streamSimple(model, { ...requestContext, tools: portableTools(context.tools) }, {
    reasoning: thinkingLevel === "off" ? undefined : thinkingLevel,
    apiKey: provider.apiKey,
    headers: provider.headers,
    ...getLocalModelAuth(configured, purpose),
    signal,
    ...(configured.route ? { maxTokens: configuredModel.maxOutputTokens } : {}),
    // 此入口没有 AgentSession，仅重试尚未交付响应的请求，已输出的流不能直接拼接重放。
    maxRetries: configured.route ? 0 : 3,
    fetch: Object.assign((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      if (!configured.execution) requireDirectModelAccess();
      return files.fetch(input, init);
    }, files.fetch),
    onPayload: async (payload) => {
      let body = payload as Record<string, unknown>;
      if (references.length) {
        const field = provider.protocol === "openai-responses" ? "input" : "messages";
        const messages = body[field] as { role: string; content: unknown }[];
        // ACT: 后续 Anthropic 工具结果也使用 user 角色，附件只补充到最初的输入。
        const firstUser = messages.findIndex(message => message.role === "user");
        const attachmentContent = referenceContent(provider.protocol, "", references).slice(1);
        body = { ...body, [field]: messages.map((message, index) => index === firstUser
          ? { ...message, content: [
            ...(Array.isArray(message.content) ? message.content : referenceContent(provider.protocol, String(message.content ?? ""), [])),
            ...attachmentContent,
          ] }
          : message) };
      }
      await files.prepare(body);
      const imageBytes = getRequestFiles(body).filter(file => file.mimeType.toLowerCase().startsWith("image/")).reduce((sum, file) => sum + file.inlineBytes, 0);
      if (imageBytes > (provider.maxRequestImageBytes ?? 20 * 1024 * 1024)
        || Buffer.byteLength(JSON.stringify(body), "utf8") > (provider.maxRequestBytes ?? 32 * 1024 * 1024)) {
        throw new Error("模型请求超过附件或请求体字节预算，请减少附件或上下文后重试");
      }
      return body;
    },
  });
  return Object.assign(stream, {
    billingUsage: usageTracker.usage,
    upstreamSubmitted: usageTracker.submitted,
    upstreamRejected: usageTracker.rejected,
  });
}
