import { defaultThinkingLevels, thinkingLevels, type ThinkingLevel } from "@toonflow/contracts/modelReasoning";
import { imageRatioSchema } from "@toonflow/server/mediaSchemas";
import { Toonflow } from "@toonflow/server/toonflow";
import type { Express, Request } from "express";
import { z } from "zod";
import type { BrowserRequest } from "./expressHook/request";
import {
  compareIndex, currentFile, deleteMediaProvider, disabled, getSource, listMediaProviders,
  mediaFile, providerRequest, record, refreshMediaModels, saveMediaProvider,
} from "./mediaProviders";
import { accountProvider, connection, httpUrl, invalid, mediaModels, parseProvider, providerId, replaceModels, textProvider } from "./providerSource";
import { accessSettings, getAccountToken } from "./settings";
import { revision, success } from "./workspace";

export { getMediaProvider } from "./mediaProviders";

type Provider = z.infer<typeof textProvider>;
const sourceField = z.string().min(1).max(2 * 1024 * 1024);
const vendorFields = z.strictObject({ kind: z.enum(["language", "media"]) });

function requireApp(req: Request) {
  if (req.get("x-toonflow-workspace") !== "1") invalid("只允许 Toonflow 页面访问供应商配置", 403);
}

function requestSignal(req: Request) {
  return AbortSignal.any([(req as unknown as BrowserRequest).source.signal, AbortSignal.timeout(30000)]);
}

function baseUrl({ apiUrl, protocol }: z.infer<typeof connection>) {
  const url = new URL(apiUrl);
  url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  if (protocol === "anthropic-messages") url.pathname = url.pathname.replace(/\/v1$/, "") || "/";
  else if (url.pathname === "/") url.pathname = "/v1";
  return url.href.replace(/\/+$/, "");
}

async function textProviders() {
  const { settings } = await accessSettings();
  const providers: Provider[] = [];
  const token = record(settings.toonflowAccount).token;
  const official = accountProvider.safeParse(settings.toonflowProvider);
  if (typeof token === "string" && token.trim() && official.success) {
    providers.push({ ...official.data, apiKey: official.data.token });
  }
  if (Array.isArray(settings.customProviders)) {
    for (const item of settings.customProviders) {
      const provider = textProvider.safeParse(item);
      if (provider.success && provider.data.id.toLowerCase() !== "toonflow") providers.push(provider.data);
    }
  }
  return { settings, providers };
}

function modelOptions(provider: Provider, model: Provider["models"][number]) {
  // ACT: 浏览器不加载服务端的全量模型目录，优先用供应商声明的能力，未声明时沿用单机的默认值。
  const efforts = model.reasoningEfforts;
  const reasoningLevels: ThinkingLevel[] = efforts === false ? [] : efforts
    ? thinkingLevels.filter(level => Object.hasOwn(efforts, level)) : [...defaultThinkingLevels];
  const thinkingLevelMap: Partial<Record<ThinkingLevel, string | null>> = {};
  for (const level of thinkingLevels) {
    if (!reasoningLevels.includes(level)) thinkingLevelMap[level] = null;
    else if (!efforts) thinkingLevelMap[level] = level;
    else if (efforts[level] != null) thinkingLevelMap[level] = efforts[level];
  }
  const compat = provider.protocol === "anthropic-messages" && efforts
    ? { forceAdaptiveThinking: true, supportsMidConvoEffort: false } : undefined;
  return {
    ...model, reasoningLevels, reasoning: !!reasoningLevels.length, thinkingLevelMap, compat,
    contextWindow: model.contextWindow ?? 262144, maxOutputTokens: model.maxOutputTokens ?? 32768,
  };
}

export async function getConfiguredModel(providerId: string, modelId: string) {
  const { settings, providers } = await textProviders();
  if (disabled(settings, "text", providerId)) invalid("该供应商已停用，请在「文本模型」设置中启用");
  const provider = providers.find(item => item.id === providerId);
  if (!provider) {
    if (providerId.toLowerCase() === "toonflow") invalid("请先登录 Toonflow 账号并刷新供应商", 401);
    invalid("请先在设置中配置模型供应商");
  }
  const model = provider.models.find(item => item.id === modelId);
  if (!model) invalid("所选模型不存在，请重新选择");
  return { provider, model: modelOptions(provider, model), baseUrl: baseUrl(provider) };
}

async function listTextModels() {
  const { settings, providers } = await textProviders();
  return providers.filter(provider => !disabled(settings, "text", provider.id)).flatMap(provider =>
    provider.models.toSorted(compareIndex).map(model => {
      const { contextWindow, maxOutputTokens, reasoningLevels } = modelOptions(provider, model);
      return {
        providerId: provider.id, providerLabel: provider.label, protocol: provider.protocol,
        modelId: model.id, label: model.label, tags: model.tags, icon: model.icon, contextWindow, maxOutputTokens, reasoningLevels,
      };
    }));
}

async function listMediaModels() {
  const { settings } = await accessSettings();
  const providers = await listMediaProviders(settings);
  return providers.filter(provider => !disabled(settings, "media", provider.id)).flatMap(provider =>
    provider.models.filter(model => model.type !== "text").toSorted(compareIndex).map(model => ({
      providerId: provider.id, providerLabel: provider.label, modelId: model.id, label: model.label,
      type: model.type, tags: model.tags, icon: model.icon, supportsPrice: provider.supportsPrice,
      rules: model.rules, mode: model.mode, durationResolutionMap: model.durationResolutionMap, audio: model.audio,
      ...(model.type === "audio" ? { voices: model.voices } : {}),
      ...(model.type === "image" ? {
        imageSizes: model.imageSizes?.filter(value => value.trim() === value && /^[^\u0000-\u001f\u007f]{1,64}$/.test(value)),
        imageRatios: model.imageRatios?.filter(value => imageRatioSchema.safeParse(value).success),
      } : {}),
    })));
}

async function fetchTextModels(input: z.infer<typeof connection>, signal: AbortSignal) {
  const anthropic = input.protocol === "anthropic-messages";
  const url = new URL(baseUrl(input) + (anthropic ? "/v1/models" : "/models"));
  const headers = new Headers({ Accept: "application/json" });
  if (anthropic) {
    headers.set("anthropic-version", "2023-06-01");
    headers.set("anthropic-dangerous-direct-browser-access", "true");
    headers.set("x-api-key", input.apiKey);
    url.searchParams.set("limit", "1000");
  } else if (input.apiKey) headers.set("Authorization", `Bearer ${input.apiKey}`);
  for (const [name, value] of Object.entries(input.headers ?? {})) headers.set(name, value);
  const page = z.object({
    data: z.array(z.object({
      id: z.string().trim().min(1), display_name: z.string().optional(), displayName: z.string().optional(),
      inputTokenLimit: z.number().int().positive().optional(), outputTokenLimit: z.number().int().positive().optional(),
    })),
    has_more: z.boolean().optional(), last_id: z.string().nullable().optional(),
  });
  const models = new Map<string, Provider["models"][number]>();
  const cursors = new Set<string>();
  while (true) {
    const response = await providerRequest(url, signal, headers);
    const result = page.safeParse(await response.json());
    if (!result.success) invalid("供应商返回的模型列表格式不正确", 502);
    for (const item of result.data.data) {
      models.set(item.id, {
        id: item.id, label: item.display_name || item.displayName || item.id,
        contextWindow: item.inputTokenLimit, maxOutputTokens: item.outputTokenLimit,
      });
    }
    if (!anthropic || !result.data.has_more) break;
    const cursor = result.data.last_id;
    if (!cursor || cursors.has(cursor)) invalid("模型列表分页游标无效，已停止获取后续模型", 502);
    cursors.add(cursor);
    url.searchParams.set("after_id", cursor);
  }
  return [...models.values()];
}

function readTextProvider(source: string, account = false) {
  const { metadata, value } = parseProvider(source, account);
  if (metadata.models.some(model => model.type !== "text")) invalid("文本供应商只能包含文本模型");
  const result = (account ? accountProvider : textProvider).safeParse({
    ...metadata, apiUrl: value("apiUrl"), protocol: value("protocol"), apiKey: "", headers: value("headers"),
    maxRequestImageBytes: value("maxRequestImageBytes"), maxRequestBytes: value("maxRequestBytes"),
    token: account ? value("token") : undefined,
  });
  if (!result.success) invalid(account ? "账号文本供应商配置或 token 无效，请刷新重试" : "文本供应商配置无效");
  return account ? result.data : { ...result.data, rules: metadata.rules, readme: metadata.readme };
}

async function downloadSource(link: string, signal: AbortSignal) {
  const response = await providerRequest(new URL(link), signal);
  const reader = response.body?.getReader();
  if (!reader) invalid("供应商文件为空");
  const bytes = new Uint8Array(1024 * 1024);
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > bytes.length) invalid("供应商文件不能超过 1 MB");
      bytes.set(value, size);
      size += value.length;
    }
  } finally { await reader.cancel(); }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size));
}

export function registerModels(app: Express) {
  const channel = new Toonflow();
  app.use("/api/providers", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.get("/api/ai/models", async (_req, res) => {
    res.set("Cache-Control", "no-store").json(success(await listTextModels()));
  });
  app.get("/api/ai/media/models", async (_req, res) => {
    res.set("Cache-Control", "no-store").json(success(await listMediaModels()));
  });
  app.post("/api/providers/models", async (req, res) => {
    res.json(success(await fetchTextModels(connection.parse(req.body), requestSignal(req))));
  });
  app.get("/api/providers/builtin/list", async (req, res) => {
    requireApp(req);
    const { kind } = vendorFields.parse(req.query);
    res.json(success(await channel.getVendors(kind, { signal: requestSignal(req) })));
  });
  app.get("/api/providers/builtin/source", async (req, res) => {
    requireApp(req);
    const { kind, id } = vendorFields.extend({ id: providerId }).parse(req.query);
    const { source } = await channel.getVendorSource(id, kind, { signal: requestSignal(req) });
    const provider = kind === "language" ? readTextProvider(source) : {
      ...parseProvider(source).metadata, revision: await revision(new TextEncoder().encode(source)),
    };
    if (provider.id !== id || id.toLowerCase() === "toonflow") invalid("供应商源码 ID 与所选供应商不一致或使用了账号保留 ID", 502);
    res.json(success({ source, provider }));
  });
  app.post("/api/providers/account/install", async (req, res) => {
    requireApp(req);
    const { sources, token } = z.object({
      sources: z.strictObject({ language: sourceField, media: sourceField }), token: z.string().trim().min(1).max(16384),
    }).parse(req.body);
    if (req.get("authorization") !== `Bearer ${token}` || token !== await getAccountToken()) invalid("账号已变更，请重新登录后刷新", 401);
    const { customProviders } = (await accessSettings()).settings;
    if (Array.isArray(customProviders) && customProviders.some(item => String(record(item).id).toLowerCase() === "toonflow")) {
      invalid("已有自定义文本供应商使用 toonflow ID，请先修改该 ID", 409);
    }
    const provider = readTextProvider(sources.language, true);
    requestSignal(req).throwIfAborted();
    await saveMediaProvider(sources.media, undefined, token);
    res.json(success({ provider }));
  });
  app.get("/api/providers/media/list", async (_req, res) => {
    res.json(success(await listMediaProviders((await accessSettings()).settings)));
  });
  app.get("/api/providers/media/source", async (req, res) => {
    requireApp(req);
    const { fileName } = z.object({ fileName: mediaFile }).parse(req.query);
    const { source, revision } = await getSource(fileName);
    res.json(success({ source, revision }));
  });
  app.post("/api/providers/media/add", async (req, res) => {
    const { source, url } = z.object({ source: sourceField.optional(), url: httpUrl.max(16384).optional() }).parse(req.body);
    if ((source === undefined) === (url === undefined)) invalid("请提供供应商代码或文件链接，不能同时提供");
    res.json(success(await saveMediaProvider(source ?? await downloadSource(url!, requestSignal(req)))));
  });
  app.put("/api/providers/media/save", async (req, res) => {
    const input = currentFile.extend({ source: sourceField.optional(), models: mediaModels.optional() }).parse(req.body);
    if ((input.source === undefined) === (input.models === undefined)) invalid("请提供供应商代码或模型配置，不能同时提供");
    if (input.source) requireApp(req);
    const source = input.source ?? replaceModels((await getSource(input.fileName, input.revision)).source, input.models!);
    res.json(success(await saveMediaProvider(source, input)));
  });
  app.post("/api/providers/media/models", async (req, res) => {
    res.json(success(await refreshMediaModels(currentFile.parse(req.body), requestSignal(req))));
  });
  app.delete("/api/providers/media/delete", async (req, res) => {
    await deleteMediaProvider(currentFile.parse(req.body));
    res.json(success());
  });
}
