import { t, translateMessage } from "@/lib/i18n";
import { mkdir, readFile, realpath, stat, unlink } from "@toonflow/file";
import { join, relative } from "node:path";
import { createHash } from "node:crypto";
import { aspectRatioPattern, getQuoteTotal, type Provider, type ProviderTaskData } from "@toonflow/providers";
import type { GeneratedMedia, MediaGenerationRequest, MediaModel, MediaReference } from "@toonflow/tools-scaffold/runtime";
import conf from "@/utils/conf";
import { compareModelIndex, getAccountProvider, isProviderDisabled, withOfficialBalanceHint } from "@/utils/ai/provider";
import { getMediaProvider, listMediaProviders, loadMediaProviderSource } from "@/utils/media/provider";
import { lockWorkspaceFiles, resolveWorkspacePath, writeWorkspaceFile } from "@/utils/workspace/files";
import { withWorkspaceWrite } from "@/utils/workspace/projects";
import { beginGeneration, getProviderPrice } from "@/utils/media/billing";
import { detectMimeType, readPriceReference } from "@/utils/media/priceReference";
import { platformModels } from "@/utils/ai/platformModels";
import type { EmptyModelReporter, MediaUpstream, PlatformTarget } from "@/utils/ai/platformModels";
import { isEnabled } from "@/utils/multiTenant/mode";
import type { TaskLog } from "@/utils/media/taskLog";

const maxMediaSize = 100 * 1024 * 1024;
export type MediaGenerationCheckpoint = {
  // 多租户：调用上游前持久化目标，只有明确失败才能清空。未拿到任务号也可能已经接单。
  target?: string;
  attempted?: string[];
  providerData?: ProviderTaskData;
  assets?: Extract<MediaAsset, { type: "url" }>[];
  assetCount?: number;
  files?: (GeneratedMedia & { index: number; hash: string })[];
};

type MediaGenerationTask = {
  taskId: string;
  ownerUserId?: string;
  resume: boolean;
  checkpoint: MediaGenerationCheckpoint;
  modelRouteCipher?: string;
  save: (patch: Partial<MediaGenerationCheckpoint>) => Promise<void>;
  log?: TaskLog;
  /** 每次请求上游之前调用（任务已登记为执行中）：多租户下再核对一次项目还在、没进回收站，抛错就按未提交结束。 */
  beforeSubmit?: () => Promise<unknown>;
};
const notSubmittedFailures = new WeakSet<object>();
// 多租户转发时试过的目标全部明确失败：任务按失败结束并退还预占。只做标记、不改原错误码，
// 本地错误（例如参考文件不存在）照常按错误码换成友好提示，不把服务端路径交给成员。
const exhaustedFailures = new WeakSet<object>();

export function isMediaNotSubmitted(cause: unknown) {
  return !!cause && typeof cause === "object" && notSubmittedFailures.has(cause);
}

/** 上游明确判定任务失败（供应商给出 MEDIA_TASK_FAILED），或多租户转发时试过的目标全部明确失败。 */
export function isMediaTaskFailed(cause: unknown) {
  return !!cause && typeof cause === "object" && (exhaustedFailures.has(cause) || (cause as { code?: unknown }).code === "MEDIA_TASK_FAILED");
}
const mediaExtensions: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif",
  "image/avif": "avif", "image/bmp": "bmp", "image/tiff": "tiff",
  "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "video/ogg": "ogv",
  "audio/mpeg": "mp3", "audio/wav": "wav", "audio/ogg": "ogg", "audio/webm": "webm",
  "audio/flac": "flac", "audio/aac": "aac", "audio/mp4": "m4a", "audio/opus": "opus", "audio/pcm": "pcm",
};

function invalid(message: string): never {
  throw Object.assign(new Error(message), { status: 400 });
}

function requireGenerationMode(task?: MediaGenerationTask) {
  if (isEnabled()) {
    if (!task?.modelRouteCipher) invalid("多租户媒体生成必须通过持久任务提交");
  } else if (task?.modelRouteCipher) {
    throw Object.assign(new Error("多租户模型路由尚未开启"), { status: 403 });
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function imageOptions(value: unknown, pattern: RegExp) {
  return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === "string" && item.length <= 64 && item === item.trim() && pattern.test(item)))] : undefined;
}

export async function listMediaModels(onEmpty?: EmptyModelReporter): Promise<MediaModel[]> {
  if (isEnabled()) return platformModels().mediaCatalog(onEmpty);
  const installedProviders = await listMediaProviders();
  installedProviders.sort((left, right) => Number(right.id === "toonflow") - Number(left.id === "toonflow"));
  // ACT: 模型能力以已安装源码为准，读取目录不请求在线预设；旧源码需更新后才能获得新增能力。
  return installedProviders.filter(provider => (provider.id !== "toonflow" || !!getAccountProvider()) && !isProviderDisabled("media", provider.id)).flatMap(provider => provider.models.toSorted(compareModelIndex).flatMap(model => {
    if (model.type !== "image" && model.type !== "video" && model.type !== "audio") return [];
    return [{
      providerId: provider.id, providerLabel: provider.label, modelId: model.id, label: model.label, type: model.type, tags: model.tags, icon: model.icon,
      supportsPrice: "supportsPrice" in provider && provider.supportsPrice === true,
      rules: model.rules,
      mode: model.mode, durationResolutionMap: model.durationResolutionMap, audio: model.audio,
      ...(model.type === "audio" ? { voices: model.voices } : {}),
      ...(model.type === "image" ? {
        imageSizes: imageOptions(model.imageSizes, /^[^\u0000-\u001f\u007f]+$/),
        imageRatios: imageOptions(model.imageRatios, aspectRatioPattern),
      } : {}),
    } as MediaModel];
  }));
}

export async function readReference(cwd: string, reference: MediaReference, mediaType: string, signal?: AbortSignal): Promise<Extract<MediaInput, { type: "base64" }>> {
  signal?.throwIfAborted();
  const { path } = await resolveWorkspacePath(cwd, reference.path);
  const info = await stat(path);
  if (!info.isFile() || info.size > maxMediaSize) invalid("参考媒体须为不超过 100 MB 的文件");
  const bytes = await readFile(path, { signal });
  if (!bytes.length || bytes.length > maxMediaSize) invalid("参考媒体为空或超过 100 MB");
  const mimeType = detectMimeType(bytes, reference.mimeType);
  if (!mimeType.startsWith(`${mediaType}/`)) invalid(t`参考媒体类型须为 ${mediaType}`);
  return { type: "base64", data: bytes.toString("base64"), mimeType, name: reference.path };
}

async function downloadAsset(url: string, signal?: AbortSignal) {
  if (!/^https?:\/\//i.test(url)) invalid("生成结果必须使用 HTTP 或 HTTPS 地址");
  const response = await fetch(url, { signal });
  if (!response.ok) {
    await response.body?.cancel();
    throw Object.assign(new Error(t`下载生成结果失败（HTTP ${response.status}）`), {
      code: [401, 403, 404, 410].includes(response.status) ? "MEDIA_ASSET_URL_EXPIRED" : "MEDIA_ASSET_DOWNLOAD_FAILED",
    });
  }
  if (Number(response.headers.get("content-length")) > maxMediaSize) {
    await response.body?.cancel();
    invalid("生成文件不能超过 100 MB");
  }
  const reader = response.body?.getReader();
  if (!reader) invalid("生成结果为空");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxMediaSize) invalid("生成文件不能超过 100 MB");
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  return { bytes: Buffer.concat(chunks, size), mimeType: response.headers.get("content-type") ?? "" };
}

async function assetBytes(asset: MediaAsset, mediaType: "image" | "video" | "audio", signal?: AbortSignal) {
  if (!asset || asset.mediaType !== mediaType) invalid("供应商返回的媒体类型不正确");
  let bytes: Uint8Array;
  let mimeType = asset.mimeType ?? "";
  if (asset.type === "url") {
    const result = await downloadAsset(asset.url, signal);
    bytes = result.bytes;
    const responseMimeType = result.mimeType.split(";")[0].trim().toLowerCase();
    mimeType = responseMimeType && responseMimeType !== "application/octet-stream" ? result.mimeType : mimeType;
  } else if (asset.type === "base64") {
    const data = /^data:([^;,]+);base64,([\s\S]+)$/.exec(asset.data);
    const content = (data?.[2] ?? asset.data).replace(/\s/g, "");
    if (content.length > Math.ceil(maxMediaSize / 3) * 4 || !/^[a-zA-Z0-9+/]*={0,2}$/.test(content) || content.length % 4 === 1) invalid("生成结果的 base64 内容无效或超过 100 MB");
    bytes = Buffer.from(content, "base64");
    mimeType = data?.[1] ?? mimeType;
  } else if (asset.type === "binary" && ArrayBuffer.isView(asset.data) && asset.data.BYTES_PER_ELEMENT === 1) {
    bytes = asset.data;
  } else { return invalid("供应商返回了无效的媒体结果"); }
  if (!bytes.byteLength || bytes.byteLength > maxMediaSize) invalid("生成文件为空或超过 100 MB");
  mimeType = detectMimeType(bytes, mimeType);
  if (!mimeType.startsWith(`${mediaType}/`) || !mediaExtensions[mimeType]) invalid("生成结果不是支持的图片、视频或音频格式");
  return { bytes, mimeType };
}

function resumableAssets(assets: MediaAsset[], mediaType: "image" | "video" | "audio") {
  for (const asset of assets) {
    if (!asset || asset.mediaType !== mediaType || !["url", "base64", "binary"].includes(asset.type)) invalid("供应商返回的媒体类型不正确");
    if (asset.type === "url" && (typeof asset.url !== "string" || !/^https?:\/\//i.test(asset.url))) invalid("生成结果必须使用 HTTP 或 HTTPS 地址");
  }
  return assets.every(asset => asset.type === "url") ? assets.map(asset => {
    const value = asset as Extract<MediaAsset, { type: "url" }>;
    return { type: "url" as const, mediaType, url: value.url, ...(typeof value.mimeType === "string" ? { mimeType: value.mimeType } : {}) };
  }) : undefined;
}

async function prepareRequest<T>(directory: string | undefined, mediaType: "image" | "video" | "audio", request: MediaGenerationRequest,
  read: (cwd: string, reference: MediaReference, type: string, signal?: AbortSignal) => Promise<T>, signal?: AbortSignal) {
  // ACT: 仅向已适配引用映射的内置供应商传递，其他第三方适配器仍接收原有公共参数。
  const referenceOrder = mediaType === "video" && ["toonflow", "apiMart", "metaso", "compshare"].includes(request.providerId) ? request.referenceOrder : undefined;
  if (referenceOrder) {
    const media = { image: request.images, video: request.videos, audio: request.audios };
    for (const [index, reference] of referenceOrder.entries()) {
      const available = reference.type === "text" || ("index" in reference
        ? Number.isSafeInteger(reference.index) && reference.index >= 0 && !!media[reference.type]?.[reference.index]
        : !!request[reference.type]);
      if (!available) invalid(`参考 ${index + 1} 指向的素材不存在，请重新选择引用`);
    }
    for (const match of request.prompt.matchAll(/\{\{ref (\d+)\}\}/g)) {
      if (!referenceOrder[Number(match[1]) - 1]) invalid(`引用标记 ${match[0]} 没有对应素材，请重新选择引用`);
    }
  }
  const references = async (items: MediaReference[] | undefined, type: string) => {
    if (!items?.length) return items ? [] : undefined;
    if (!directory) invalid("参考媒体需要工作目录");
    // ACT: 单次请求顺序处理引用，避免数十个参考媒体同时启动探测进程。
    const result: T[] = [];
    for (const item of items) result.push(await read(directory, item, type, signal));
    return result;
  };
  const images = await references(request.images, "image");
  if (mediaType === "audio") return {
    type: "audio" as const, model: request.modelId, text: request.prompt, images, audios: await references(request.audios, "audio"), other: request.other,
    voice: request.voice, speed: request.speed, volume: request.volume, pitch: request.pitch, language: request.language, format: request.format, sampleRate: request.sampleRate,
  };
  if (mediaType === "image") return { type: "image" as const, model: request.modelId, prompt: request.prompt, images, ratio: request.ratio, size: request.size, other: request.other };
  return {
    type: "video" as const, model: request.modelId, prompt: request.prompt, images, other: request.other,
    ...(referenceOrder ? { referenceOrder } : {}),
    videos: await references(request.videos, "video"), audios: await references(request.audios, "audio"),
    firstFrame: (await references(request.firstFrame ? [request.firstFrame] : undefined, "image"))?.[0],
    lastFrame: (await references(request.lastFrame ? [request.lastFrame] : undefined, "image"))?.[0],
    ratio: request.ratio, resolution: request.resolution, duration: request.duration, generateAudio: request.generateAudio, mode: request.mode,
  };
}

// 多租户：按某个转发目标的上游加载供应商，并把请求里的模型换成上游的真实模型。
async function upstreamProvider(upstream: MediaUpstream, request: MediaGenerationRequest, signal?: AbortSignal, directory?: string,
  saveTaskData?: (data: ProviderTaskData) => Promise<void>, log?: TaskLog) {
  const provider = await loadMediaProviderSource(upstream.source, upstream.config, signal, undefined, directory, saveTaskData, upstream.cloud, log);
  return { provider, request: { ...request, providerId: provider.id, modelId: upstream.upstreamModelId } };
}

async function configuredProvider(request: MediaGenerationRequest, mediaType: "image" | "video" | "audio", signal?: AbortSignal, directory?: string,
  saveTaskData?: (data: ProviderTaskData) => Promise<void>, resume = false, log?: TaskLog) {
  if (isEnabled()) invalid("多租户媒体生成必须通过持久任务提交");
  const info = await getMediaProvider(request.providerId);
  // ACT: 停用只拦截新请求；已接单任务仍可恢复，避免已扣费的结果丢失。
  if (!resume && isProviderDisabled("media", info.id)) invalid("该供应商已停用，请在「媒体模型」设置中启用");
  if (!resume && !info.models.some(model => model.id === request.modelId && model.type === mediaType)) invalid("所选媒体模型不存在或类型不匹配，请重新选择");
  const configurations = record(conf.get("settings", {}).mediaProviderConfigs);
  const provider = await loadMediaProviderSource(info.source, record(configurations[info.id]), signal, undefined, directory, saveTaskData, false, log);
  return { provider, request };
}

async function preparePriceRequest(directory: string | undefined, mediaType: "image" | "video" | "audio", request: MediaGenerationRequest, signal?: AbortSignal) {
  const deadline = AbortSignal.timeout(5000);
  const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    const prepared = await prepareRequest(directory, mediaType, request, readPriceReference, combined);
    if (prepared.type === "video") delete prepared.referenceOrder;
    return prepared;
  }
  catch (error) {
    signal?.throwIfAborted();
    if (deadline.aborted) throw new Error("读取参考媒体信息超时，请稍后重试");
    throw error;
  }
}

export async function getMediaPrice(directory: string | undefined, mediaType: "image" | "video" | "audio", request: MediaGenerationRequest, signal?: AbortSignal, fresh = false, videoDurations?: number[]) {
  signal?.throwIfAborted();
  if (isEnabled()) {
    const models = platformModels();
    const quote = await models.quoteRequest(mediaType, request.providerId, request.modelId, request);
    if (!quote) return null;
    const byDuration = mediaType === "audio" && quote.needsDuration;
    const price = `${quote.amount} ${quote.unit}`;
    return {
      ...quote, price: byDuration ? translateMessage("预占 {0}", { 0: price }) : price,
      tips: translateMessage(byDuration ? "按成品音频时长结算，最多收取预占金额。" : "平台售价，按实际用量结算"),
      totalAmount: getQuoteTotal(quote.amount),
    };
  }
  const { provider } = await configuredProvider(request, mediaType, signal, directory);
  if (!provider.getPrice) return null;
  const prepared = await preparePriceRequest(directory, mediaType, request, signal);
  signal?.throwIfAborted();
  // 参考视频提交前会被截取时，按截取后的时长估价，不超过文件实际时长。
  if (prepared.type === "video" && videoDurations) prepared.videos = prepared.videos?.map((video, index) => videoDurations[index] === undefined ? video
    : { ...video, duration: Math.min(video.duration ?? Infinity, videoDurations[index]) });
  return getProviderPrice(provider, prepared, fresh);
}

export async function generateMedia(
  cwd: string,
  mediaType: "image" | "video" | "audio",
  request: MediaGenerationRequest,
  signal?: AbortSignal,
  task?: MediaGenerationTask,
): Promise<GeneratedMedia[]> {
  requireGenerationMode(task);
  const checkpoint = task?.checkpoint;
  let submitted = task?.resume === true || !!checkpoint?.target || !!checkpoint?.providerData || checkpoint?.assetCount !== undefined || !!checkpoint?.files?.length;
  try {
    return await executeMedia(cwd, mediaType, request, signal, task, () => { submitted = true; });
  } catch (cause) {
    if (!task?.modelRouteCipher && cause instanceof Error) cause.message = withOfficialBalanceHint(request.providerId, cause.message);
    // ACT: 仅宿主确认尚未调用供应商的异常证明未提交；供应商错误码不能伪造此证据。
    if (!task?.modelRouteCipher || submitted) throw cause;
    const failure = cause instanceof Error ? cause : new Error(String(cause));
    notSubmittedFailures.add(failure);
    throw failure;
  }
}

async function executeMedia(
  cwd: string,
  mediaType: "image" | "video" | "audio",
  request: MediaGenerationRequest,
  signal: AbortSignal | undefined,
  task: MediaGenerationTask | undefined,
  markSubmitted: () => void,
): Promise<GeneratedMedia[]> {
  signal?.throwIfAborted();
  if (!request.prompt.trim()) invalid("请输入生成提示词");
  const modelRouteCipher = task?.modelRouteCipher;
  const directory = await realpath(cwd);
  const outputDirectory = request.outputDirectory ?? "assets/generated";
  await resolveWorkspacePath(directory, outputDirectory, true);
  const checkpoint = task?.checkpoint;
  const saved = new Map<number, GeneratedMedia>();
  for (const file of checkpoint?.files ?? []) {
    const expected = join(outputDirectory, `${mediaType}${task!.taskId.replaceAll("-", "")}${file.index}.${mediaExtensions[file.mimeType]}`).replace(/\\/g, "/");
    if (file.path !== expected || file.mediaType !== mediaType) invalid("任务结果文件记录与原生成请求不匹配");
    // 检查点先于新建输出目录落盘，执行实例可能在两者之间退出。
    const { path } = await resolveWorkspacePath(directory, file.path, true);
    try {
      const info = await stat(path);
      if (!info.isFile() || info.size > maxMediaSize) invalid("任务结果文件已被修改，不能覆盖");
      const bytes = await readFile(path, { signal });
      if (createHash("sha256").update(bytes).digest("hex") !== file.hash) invalid("任务结果文件已被修改，不能覆盖");
      saved.set(file.index, { path: file.path, mimeType: file.mimeType, mediaType });
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  if (checkpoint?.assetCount && saved.size === checkpoint.assetCount && [...saved.keys()].every(index => index >= 0 && index < checkpoint.assetCount!)) {
    return Array.from({ length: checkpoint.assetCount }, (_, index) => saved.get(index)!);
  }
  let finish = () => {};
  // 多租户：这次任务可用的转发目标（建任务时封存的快照，已去掉不支持这次参数的目标）。
  const models = modelRouteCipher ? platformModels() : undefined;
  const execution = models ? await models.resolve(mediaType, request.providerId, request.modelId, modelRouteCipher, request) : undefined;
  const getTargetKey = (target: PlatformTarget) => models!.targetKey(target);
  const log = task?.log;
  const loadProvider = (resume: boolean, target = checkpoint?.target) => {
    const saveTaskData = task ? async (data: ProviderTaskData) => {
      await task.save({ providerData: data });
      log?.accepted(data);
    } : undefined;
    if (!execution) return configuredProvider(request, mediaType, signal, directory, saveTaskData, resume, log);
    const current = execution.targets.find(item => getTargetKey(item.target) === target);
    if (!current) invalid("任务记录缺少转发目标，不能继续生成");
    return upstreamProvider(current.upstream, request, signal, directory, saveTaskData, log);
  };
  const resumeAssets = async () => {
    const { provider } = await loadProvider(true);
    if (!checkpoint?.providerData || !provider.resumeTask) invalid("该任务没有可恢复的供应商凭据，不能重新提交生成");
    requireGenerationMode(task);
    finish();
    if (!modelRouteCipher) finish = beginGeneration(provider);
    log?.enter("resume");
    // 恢复只使用已保存的凭据，不重新读取参考文件、预处理或提交生成。
    return provider.resumeTask(checkpoint.providerData);
  };
  // 这一次提交是否已经调用了供应商；熔断只统计已经发到上游的失败。
  let lastSubmitted = false;
  const submit = async (target?: string): Promise<MediaAsset[]> => {
    lastSubmitted = false;
    const { provider, request: upstreamRequest } = await loadProvider(false, target);
    const generate = mediaType === "image" ? provider.generateImage : mediaType === "video" ? provider.generateVideo : provider.generateAudio;
    if (typeof generate !== "function") invalid(t`此供应商不支持${translateMessage({ image: "图片", video: "视频", audio: "音频" }[mediaType])}生成`);
    const rules = Array.isArray(provider.rules) ? provider.rules : [];
    if (provider.id !== "toonflow" && rules.some(rule => rule.field === "apiKey")
      && (typeof provider.config.apiKey !== "string" || !provider.config.apiKey.trim())) {
      if (!modelRouteCipher) invalid("请先在媒体模型设置中配置供应商 API Key");
      // 多租户成员管不了供应商配置：真实原因只记到服务端日志，成员看到的是联系管理员。
      console.error("[媒体生成] 转发目标的供应商没有配置 API Key", provider.id);
      invalid("模型暂时不可用，请联系管理员");
    }
    log?.enter("prepare");
    const { type, ...parameters } = await prepareRequest(directory, mediaType, upstreamRequest, readReference, signal);
    signal?.throwIfAborted();
    requireGenerationMode(task);
    // 任务已登记为执行中（移入回收站前的检查从这时起能看到它），真正请求上游前再核对一次项目，补上“接口已核对项目、任务还没登记”那段空隙。
    // ACT: 移入回收站那边是先检查、后标记，检查之后才登记、又赶在标记之前核对完的生成仍会漏过（本进程内约差一次数据库更新，跨实例还要加上读任务记录的时间）；
    // 要彻底关上，回收站那边需改成先标记、再检查、忙时撤回标记，与这里的“先登记、再核对”配成一对。
    await task?.beforeSubmit?.();
    signal?.throwIfAborted();
    if (target) {
      await task!.save({ target });
      signal?.throwIfAborted();
    }
    if (!modelRouteCipher) finish = beginGeneration(provider);
    markSubmitted();
    lastSubmitted = true;
    log?.enter("submit");
    return type === "audio" ? await provider.generateAudio!(parameters as AudioRequest)
      : type === "image" ? await provider.generateImage!(parameters as ImageRequest) : await provider.generateVideo!(parameters as VideoRequest);
  };
  // 只有本地尚未提交或上游明确失败时才能换目标。提交超时、查询中断都保留原目标和预占。
  const generateWithFailover = async (): Promise<MediaAsset[]> => {
    let lastError: unknown;
    const recordFailure = async (key: string | undefined, cause: unknown) => {
      lastError = cause;
      await task!.save({ attempted: [...new Set([...checkpoint?.attempted ?? [], ...key ? [key] : []])], target: undefined, providerData: undefined, assets: undefined, assetCount: undefined });
    };
    if (checkpoint?.target && !(task!.resume && checkpoint.providerData)) invalid("该任务没有可恢复的供应商凭据，不能重新提交生成");
    if (task!.resume && checkpoint?.providerData) {
      try { return await resumeAssets(); }
      catch (cause) {
        if (signal?.aborted || checkpoint.assetCount !== undefined || !isMediaTaskFailed(cause)) throw cause;
        const current = execution!.targets.find(item => getTargetKey(item.target) === checkpoint?.target);
        if (current) await models!.failAttempt({ route: execution!.route, revision: execution!.revision, ...current });
        await recordFailure(checkpoint?.target, cause);
      }
    }
    const attempted = new Set(checkpoint?.attempted ?? []);
    // 恢复时上游已明确失败、其余目标都在熔断（排不出可用目标）时不再换目标，下面按明确失败结束，不让任务停在中断、预占一直挂着。
    const ordered = await models!.orderAttempts(execution!).catch((cause: unknown) => {
      if (lastError === undefined) throw cause;
      return [];
    });
    const attempts = ordered.filter(attempt => !attempted.has(getTargetKey(attempt.target)));
    for (const attempt of attempts) {
      const key = getTargetKey(attempt.target);
      // 别的实例正在试探这个目标，换下一个。
      if (!await models!.beginAttempt(attempt)) continue;
      try {
        const assets = await submit(key);
        await models!.succeedAttempt(attempt);
        return assets;
      } catch (cause) {
        if (signal?.aborted || lastSubmitted && !isMediaTaskFailed(cause)) throw cause;
        if (lastSubmitted) await models!.failAttempt(attempt);
        await recordFailure(key, cause);
      }
    }
    // 试过的目标全部明确失败时按明确失败结束任务（退还预占），与路由有几个目标、是否有目标在熔断无关。
    // 供应商在 VM 里抛出的错误不是宿主的 Error，直接标记原对象，免得消息前多出 “Error: ”。
    if (lastError !== undefined) {
      const failure = lastError && typeof lastError === "object" ? lastError : new Error(String(lastError));
      exhaustedFailures.add(failure);
      throw failure;
    }
    throw Object.assign(new Error("模型暂时不可用，请稍后重试"), { status: 503 });
  };
  const written: string[] = [];
  const result: GeneratedMedia[] = [];
  try {
    signal?.throwIfAborted();
    let assets: MediaAsset[] | undefined;
    if (checkpoint?.assets) assets = checkpoint.assets;
    else if (execution) assets = await generateWithFailover();
    else assets = task?.resume ? await resumeAssets() : await submit();
    if (!Array.isArray(assets) || !assets.length) invalid("供应商未返回生成结果");
    if (checkpoint?.assetCount !== undefined && checkpoint.assetCount !== assets.length) invalid("恢复任务的结果数量发生变化");
    log?.enter("saving");
    // ACT: 只持久化下载地址；二进制直接落盘，避免把大媒体复制进任务 JSON。未落盘部分由 resumeTask 重新取回。
    await task?.save({ assetCount: assets.length, assets: resumableAssets(assets, mediaType) });
    let refreshed = false;
    for (let index = 0; index < assets.length; index++) {
      signal?.throwIfAborted();
      const existing = saved.get(index);
      if (existing) { result.push(existing); continue; }
      let content: Awaited<ReturnType<typeof assetBytes>>;
      try { content = await assetBytes(assets[index]!, mediaType, signal); }
      catch (cause) {
        if (refreshed || !checkpoint?.providerData || (cause as { code?: string } | null)?.code !== "MEDIA_ASSET_URL_EXPIRED") throw cause;
        // 下载地址过期时只重新查询原任务一次，不重提生成，也不无限重试同一失效地址。
        assets = await resumeAssets();
        refreshed = true;
        if (!Array.isArray(assets) || assets.length !== checkpoint.assetCount) invalid("恢复任务的结果数量发生变化");
        await task!.save({ assets: resumableAssets(assets, mediaType) });
        content = await assetBytes(assets[index]!, mediaType, signal);
      }
      const { bytes, mimeType } = content;
      signal?.throwIfAborted();
      const output = await resolveWorkspacePath(directory, outputDirectory, true);
      const file = join(outputDirectory, `${mediaType}${task ? `${task.taskId.replaceAll("-", "")}${index}` : crypto.randomUUID()}.${mediaExtensions[mimeType]}`);
      const { path } = await resolveWorkspacePath(directory, file, true);
      // 只锁本次写入的文件：同一节点的批量任务会同时写入同一输出目录，文件名已按任务区分；目录仍不能在写入期间被删改。
      const release = lockWorkspaceFiles([path]);
      try {
        const outputFile = { path: relative(directory, path).replace(/\\/g, "/"), mimeType, mediaType };
        if (task) {
          const fileRecord = { ...outputFile, index, hash: createHash("sha256").update(bytes).digest("hex") };
          await task.save({ files: [...(checkpoint?.files ?? []).filter(item => item.index !== index), fileRecord] });
        }
        signal?.throwIfAborted();
        await withWorkspaceWrite({ bytes: bytes.byteLength, target: path }, async () => {
          await mkdir(output.path, { recursive: true });
          await writeWorkspaceFile(path, bytes, true);
        }, task?.ownerUserId);
        written.push(path);
        result.push(outputFile);
      } finally { release(); }
    }
    signal?.throwIfAborted();
    return result;
  } catch (err) {
    // ACT: 只回滚本次创建的文件，保留目录中已有的节点资源。
    if (!task && !modelRouteCipher) await Promise.all(written.map(path => unlink(path).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; })));
    throw err;
  } finally { finish(); }
}
