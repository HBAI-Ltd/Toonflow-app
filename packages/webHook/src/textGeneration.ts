import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import type { Context, Message, Model } from "@earendil-works/pi-ai";
import { decodeTextFile, getTextMimeType } from "@toonflow/contracts/documentFormats";
import { thinkingLevels } from "@toonflow/contracts/modelReasoning";
import { withFileAccess } from "@toonflow/file";
import { getBrowserFile } from "./fileHook";
import { getMediaMimeType } from "@toonflow/node-shared/mediaTypes";
import { Buffer } from "buffer/";
import type { Express } from "express";
import { z } from "zod";
import { getConfiguredModel } from "./models";
import { invalid } from "./providerSource";
import { pathField, workspaceDirectory } from "./workspace";

const aiApis = {
  "openai-completions": openAICompletionsApi(),
  "openai-responses": openAIResponsesApi(),
  "anthropic-messages": anthropicMessagesApi(),
};
const budgetError = "模型请求超过附件或请求体字节预算，请减少附件或上下文后重试";

const textPart = z.object({ type: z.literal("text"), text: z.string(), textSignature: z.string().optional() });
const imagePart = z.object({ type: z.literal("image"), data: z.string(), mimeType: z.string().startsWith("image/") });
const messageSchema: z.ZodType<Message> = z.discriminatedUnion("role", [
  z.object({
    role: z.literal("user"), content: z.union([z.string(), z.array(z.union([textPart, imagePart])).max(1000)]),
    timestamp: z.number().nonnegative(),
  }),
  z.looseObject({
    role: z.literal("assistant"),
    content: z.array(z.discriminatedUnion("type", [
      textPart,
      z.object({ type: z.literal("thinking"), thinking: z.string(), thinkingSignature: z.string().optional(), redacted: z.boolean().optional() }),
      z.object({
        type: z.literal("toolCall"), id: z.string().min(1), name: z.string().min(1), arguments: z.record(z.string(), z.json()),
        thoughtSignature: z.string().optional(), namespace: z.string().optional(),
      }),
    ])).max(1000),
    api: z.string().min(1), provider: z.string().min(1), model: z.string().min(1), timestamp: z.number().nonnegative(),
    stopReason: z.enum(["pending", "stop", "length", "toolUse", "error", "aborted", "deferred"]),
    usage: z.looseObject({
      input: z.number().nonnegative(), output: z.number().nonnegative(), cacheRead: z.number().nonnegative(), cacheWrite: z.number().nonnegative(),
      totalTokens: z.number().nonnegative(),
      cost: z.object({ input: z.number(), output: z.number(), cacheRead: z.number(), cacheWrite: z.number(), total: z.number() }),
    }),
  }),
  z.looseObject({
    role: z.literal("toolResult"), toolCallId: z.string().min(1), toolName: z.string().min(1),
    content: z.array(z.union([textPart, imagePart])).max(1000), isError: z.boolean(), timestamp: z.number().nonnegative(),
  }),
]);

const contextSchema: z.ZodType<Context> = z.object({
  systemPrompt: z.string().max(100000).optional(),
  messages: z.array(messageSchema).min(1).max(2000),
  tools: z.array(z.object({
    name: z.string().regex(/^[a-z][a-zA-Z0-9]{0,63}$/),
    description: z.string().min(1).max(10000),
    parameters: z.record(z.string(), z.json()).refine(value => value.type === "object" && JSON.stringify(value).length <= 100000, "工具参数必须是 JSON 对象结构，且不超过 100 KB"),
    constrainedSampling: z.union([
      z.literal(false),
      z.object({ type: z.literal("json_schema"), strict: z.enum(["prefer", "require"]) }),
      z.object({ type: z.literal("grammar"), variants: z.object({ openai_lark: z.string().optional(), openai_regex: z.string().optional() }) }),
    ]).optional(),
  })).max(32).refine(tools => new Set(tools.map(tool => tool.name)).size === tools.length, "工具名称不能重复").optional(),
}).refine(context => Buffer.byteLength(JSON.stringify(context)) <= 8000000, "模型上下文不能超过 8 MB");

const referenceSchema = z.discriminatedUnion("dataType", [
  z.object({ dataType: z.literal("STRING"), value: z.string().max(1000000) }),
  z.object({ dataType: z.literal("IMAGE"), value: z.object({ url: pathField, mimeType: z.string().startsWith("image/") }) }),
  z.object({ dataType: z.literal("VIDEO"), value: z.object({ url: pathField, mimeType: z.string().startsWith("video/") }) }),
  z.object({ dataType: z.literal("FILE"), value: z.object({ url: pathField, mimeType: z.string().min(1).max(128) }) }),
]);

const inputSchema = z.object({
  providerId: z.string().min(1), modelId: z.string().min(1),
  thinkingLevel: z.enum(thinkingLevels).optional(),
  requestId: z.uuid().optional(),
  context: contextSchema,
  directory: z.string().min(1).max(4096).optional(),
  references: z.array(referenceSchema).max(32).optional(),
});

async function prepareContext(input: z.infer<typeof inputSchema>, maxBytes: number, maxImageBytes: number, signal: AbortSignal) {
  const { context, references = [] } = input;
  for (const message of context.messages) {
    if (typeof message.content === "string") continue;
    for (const part of message.content) {
      if (part.type === "image") maxImageBytes -= Buffer.byteLength(part.data, "base64");
    }
  }
  if (maxImageBytes < 0) invalid(budgetError, 413);
  if (!references.length) return context;
  if (references.some(item => item.dataType === "VIDEO")) invalid("纯前端版暂不支持视频参考，请先截取图片", 415);

  // 工具循环也会带上参考，始终只补到首条用户消息，由 SDK 转成对应协议的多模态内容。
  const user = context.messages.find(message => message.role === "user");
  if (!user) invalid("附带参考时需要用户消息");
  const content = typeof user.content === "string" ? [{ type: "text" as const, text: user.content }] : user.content;
  user.content = content;
  let directory: string | undefined;
  for (const [index, item] of references.entries()) {
    signal.throwIfAborted();
    const label = `{{ref ${index + 1}}}`;
    if (item.dataType === "STRING") {
      maxBytes -= Buffer.byteLength(item.value);
      if (maxBytes < 0) invalid(budgetError, 413);
      content.push({ type: "text", text: `${label}\n${item.value}` });
      continue;
    }
    if (!input.directory) invalid("文件参考需要工作目录");
    directory ??= await workspaceDirectory(input.directory);
    const path = `${directory}/${item.value.url}`;
    await withFileAccess([path], "read", async () => {
      const file = await getBrowserFile(path);
      maxBytes -= file.size;
      if (maxBytes < 0) invalid(budgetError, 413);
      if (item.dataType === "FILE") {
        if (!getTextMimeType(file.name, file.type || item.value.mimeType)) invalid("纯前端版仅支持文本参考文档，请先转换为纯文本", 415);
        const text = decodeTextFile(new Uint8Array(await file.arrayBuffer()));
        content.push({ type: "text", text: `${label}\n参考文档：${item.value.url}\n${text}` });
        return;
      }
      const mimeType = getMediaMimeType(file);
      if (!mimeType.startsWith("image/")) invalid("图片参考格式无效，请选择图片文件", 415);
      maxImageBytes -= file.size;
      if (maxImageBytes < 0) invalid(budgetError, 413);
      content.push({ type: "text", text: label }, { type: "image", mimeType, data: Buffer.from(await file.arrayBuffer()).toString("base64") });
    }, signal);
  }
  return context;
}

export function registerTextGeneration(app: Express) {
  app.post("/api/ai/generate", async (req, res) => {
    const input = inputSchema.parse(req.body);
    const controller = new AbortController();
    const { signal } = controller;
    res.once("close", () => controller.abort());
    if (req.aborted || res.destroyed) return;
    const { provider, model: configured, baseUrl } = await getConfiguredModel(input.providerId, input.modelId);
    const { thinkingLevel } = input;
    if (thinkingLevel !== undefined && !configured.reasoningLevels.includes(thinkingLevel)) {
      invalid("当前文本模型不支持所选思考强度，请重新选择");
    }
    const endpoint = new URL(baseUrl);
    const localWithoutKey = !provider.apiKey && ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
    const maxBytes = provider.maxRequestBytes ?? 32 * 1024 * 1024;
    const context = await prepareContext(input, maxBytes, provider.maxRequestImageBytes ?? 20 * 1024 * 1024, signal);
    signal.throwIfAborted();
    const model: Model<typeof provider.protocol> = {
      id: configured.id, name: configured.label, provider: "toonflow", api: provider.protocol, baseUrl,
      reasoning: thinkingLevel !== undefined && configured.reasoning,
      thinkingLevelMap: configured.thinkingLevelMap,
      compat: thinkingLevel === undefined ? undefined : configured.compat,
      input: ["text", "image"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: configured.contextWindow, maxTokens: configured.maxOutputTokens,
    };
    res.set("Content-Type", "text/event-stream; charset=utf-8");
    res.flushHeaders();
    const send = (event: object) => res.write(`data: ${JSON.stringify(event)}\n\n`);
    // 上游报错可能回显鉴权头，仅将状态码和本地生成的说明发送给节点。
    let failure = "模型请求失败，请检查模型配置、网络连接以及供应商是否允许浏览器跨域请求";
    try {
      const stream = aiApis[provider.protocol].streamSimple(model, context, {
        reasoning: thinkingLevel === "off" ? undefined : thinkingLevel,
        apiKey: localWithoutKey ? "unused" : provider.apiKey,
        headers: localWithoutKey ? { authorization: null, "x-api-key": null, ...provider.headers } : provider.headers,
        signal, maxRetries: 0,
        fetch: (async (target, init) => {
          const url = new URL(target instanceof Request ? target.url : String(target));
          if (url.origin !== endpoint.origin) invalid("模型请求地址与供应商不符");
          const response = await fetch(target, { ...init, mode: "cors", redirect: "error", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
          if (!response.ok) failure = `模型请求失败（HTTP ${response.status}），请检查供应商配置和账号状态`;
          return response;
        }) as typeof fetch,
        onPayload(payload) {
          if (Buffer.byteLength(JSON.stringify(payload)) > maxBytes) {
            failure = budgetError;
            invalid(budgetError, 413);
          }
        },
      });
      for await (const event of stream) {
        if (signal.aborted) return;
        if (event.type === "text_delta" || event.type === "thinking_delta") {
          send({ type: event.type === "text_delta" ? "text" : "reasoning", delta: event.delta });
        }
      }
      const message = await stream.result();
      if (!["stop", "length", "toolUse"].includes(message.stopReason)) send({ type: "error", message: failure });
      else send({ type: "done", message });
    } catch {
      if (!signal.aborted) send({ type: "error", message: failure });
    } finally {
      if (!res.destroyed) res.end();
    }
  });
}
