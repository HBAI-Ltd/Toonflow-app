import { computed, inject, onScopeDispose, toValue, watch, type MaybeRefOrGetter, type Ref } from "vue";
import { runAgentLoop, type AgentTool, type AgentToolResult } from "@earendil-works/pi-agent-core";
import { createAssistantMessageEventStream, type AssistantMessage, type Context, type Message, type Model, type ModelThinkingLevel } from "@earendil-works/pi-ai";
import { EventSourceParserStream } from "eventsource-parser/stream";
import { locale } from "@toonflow/i18n/vue";
import type { MediaGenerationRequest, MediaModel } from "@toonflow/tools-scaffold/runtime";
import type { NodeOutput } from "./values";
import { readNodeModels, subscribeNodeModels } from "./modelCatalog";
import { nodeFetch } from "./nodeFetch";
export { emptyModelHint, invalidateNodeModels, readNodeModels, refreshIdleNodeModels, subscribeNodeModels, type ModelKind } from "./modelCatalog";

export type NodeAiModel = {
  providerId: string;
  providerLabel: string;
  modelId: string;
  routeId?: string;
  label: string;
  tags?: { text: string; style: string }[];
  icon?: string;
  protocol: "openai-completions" | "openai-responses" | "anthropic-messages" | "cli";
  reasoningLevels: ModelThinkingLevel[];
  contextWindow?: number;
  maxOutputTokens?: number;
};
export type NodeMediaModel = Omit<MediaModel, "mode"> & {
  routeId?: string;
  salePrice?: unknown;
  mode?: (string | string[])[];
};
type ModelIdentity = { providerId: string; modelId: string; routeId?: string };

export function getNodeModelIdentity(model: ModelIdentity) {
  return { providerId: model.providerId, modelId: model.providerId === "multiTenant" ? model.routeId ?? model.modelId : model.modelId };
}

export function getNodeModelKey(model: ModelIdentity) {
  const identity = getNodeModelIdentity(model);
  return JSON.stringify([identity.providerId, identity.modelId]);
}

export function findNodeModel<T extends ModelIdentity>(models: readonly T[], selection: string | Pick<ModelIdentity, "providerId" | "modelId">): T | undefined {
  let identity: Pick<ModelIdentity, "providerId" | "modelId">;
  if (typeof selection === "string") {
    let value: unknown;
    try { value = JSON.parse(selection); } catch { return; }
    if (!Array.isArray(value) || value.length !== 2 || !value.every(item => typeof item === "string")) return;
    identity = { providerId: value[0], modelId: value[1] };
  } else identity = selection;
  if (!identity || typeof identity.providerId !== "string" || !identity.providerId
    || typeof identity.modelId !== "string" || !identity.modelId) return;
  return models.find(model => model.providerId === identity.providerId && (model.modelId === identity.modelId
    || identity.providerId === "multiTenant" && model.routeId === identity.modelId));
}

export function useNodeModelSelection<T extends ModelIdentity>(models: MaybeRefOrGetter<readonly T[]>, selection: Ref<string>) {
  const selected = computed(() => findNodeModel(toValue(models), selection.value));
  watch(selected, model => {
    if (!model || model.providerId !== "multiTenant") return;
    const key = getNodeModelKey(model);
    if (selection.value !== key) selection.value = key;
  }, { immediate: true, flush: "sync" });
  return selected;
}

export type NodeModelMemory = { get(type: string): unknown; set(type: string, value: Record<string, unknown>): void };

// 宿主未提供记忆能力时读取为空、写入忽略，节点回退到首个可用模型及默认参数。
export function useNodeModelMemory(type: string) {
  const memory = inject<NodeModelMemory | undefined>("nodeModelMemory", undefined);
  return {
    get(): Record<string, unknown> {
      const value = memory?.get(type);
      // 旧版只记模型键。
      if (typeof value === "string") return { model: value };
      return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
    },
    set: (value: Record<string, unknown>) => memory?.set(type, value),
  };
}
export type NodeImageRequest = {
  directory: string;
  providerId: string;
  modelId: string;
  prompt: string;
  outputDirectory: string;
  images?: { path: string; mimeType: string }[];
  ratio?: string;
  size?: string;
  other?: Record<string, unknown>;
};
export type NodeImageResult = { path: string; mimeType: string; mediaType: "image" };
export type NodeVideoRequest = Omit<MediaGenerationRequest, "size"> & { directory: string; outputDirectory: string };
export type NodeVideoResult = { path: string; mimeType: string; mediaType: "video" };
/** videoDurations 仅用于报价：参考视频提交前会被截取时，按截取后的时长估价，与 videos 一一对应。 */
export type NodeMediaPriceRequest = (NodeImageRequest & { mediaType: "image" }) | (NodeVideoRequest & { mediaType: "video"; videoDurations?: number[] }) | (NodeAudioRequest & { mediaType: "audio" });
export type NodeMediaPrice = { price: string; tips: string; totalAmount?: number };

export function getMediaPriceKey(input: NodeMediaPriceRequest) {
  // 保存目录不参与计价；重绘的临时输出目录、对象属性顺序也不改变同一次报价。
  return JSON.stringify({ ...input, outputDirectory: undefined }, (_key, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
}
export type NodeAudioRequest = Pick<MediaGenerationRequest, "providerId" | "modelId" | "prompt" | "images" | "audios" | "voice" | "speed" | "volume" | "pitch" | "language" | "format" | "sampleRate" | "other"> & { directory: string; outputDirectory: string };
export type NodeAudioResult = { path: string; mimeType: string; mediaType: "audio" };
export type NodeAiRequest = {
  providerId: string;
  modelId: string;
  /** 多租户文本节点的单轮请求。服务端按同一编号保存完整结果。 */
  textTask?: { nodeId: string; requestId: string; onRejected?: () => void };
  thinkingLevel?: ModelThinkingLevel;
  prompt: string;
  systemPrompt?: string;
  directory?: string;
  references?: Extract<NodeOutput, { dataType: "STRING" | "IMAGE" | "VIDEO" | "FILE" }>[];
  tools?: NodeAiTool[];
  onEvent?: (event: NodeAiEvent) => void;
  signal?: AbortSignal;
};
export type NodeAiResult = {
  text: string;
  reasoning?: string;
};
export type NodeAiEvent = { type: "text" | "reasoning"; delta: string }
  | { type: "toolStart"; id: string; name: string; args: unknown }
  | { type: "toolEnd"; id: string; name: string; result: unknown; isError: boolean };
export type NodeAiTool = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute(args: Record<string, unknown>, signal?: AbortSignal): unknown | Promise<unknown>;
};

async function readResult<T>(response: Response): Promise<T> {
  // 响应体不是 JSON（代理返回的错误页等）时仍按状态码报错；data 带上服务端的错误数据（如系统错误码 data.code），调用方据此区分明确拒绝和临时故障。
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.code !== 200) throw Object.assign(new Error(result.message || `AI 请求失败（HTTP ${response.status}），请稍后重试。`), { status: response.status, data: result.data });
  return result.data;
}

type MediaPriceCache = {
  prices: Map<string, { expires: number; fresh?: boolean; value: Promise<NodeMediaPrice | null> }>;
  requestedAt: Map<string, number>;
};
const mediaPriceCacheKey = Symbol.for("toonflow.nodeMediaPrices");
const mediaPriceCacheHost = globalThis as typeof globalThis & { [mediaPriceCacheKey]?: MediaPriceCache };
const mediaPriceCache = mediaPriceCacheHost[mediaPriceCacheKey] ??= (() => {
  const cache: MediaPriceCache = { prices: new Map(), requestedAt: new Map() };
  if (typeof window !== "undefined") {
    subscribeNodeModels((type, reason) => { if (type === "media" && reason === "invalidated") cache.prices.clear(); });
  }
  return cache;
})();

export type NodeMediaResult = NodeImageResult | NodeVideoResult | NodeAudioResult;
type MediaTaskResult = { code: number; data: NodeMediaResult[] | null; message: string };
export type NodeMediaTaskStatus = {
  taskId: string;
  state?: "running" | "interrupted" | "succeeded" | "failed" | "cancelled";
  resumable?: boolean;
  providerData?: unknown;
  nodeId?: string;
  canvasPath?: string;
  result?: MediaTaskResult;
  /** 进行中任务已用的毫秒数，从提交任务算起。 */
  elapsed?: number;
};
export type MediaTaskInspection = Pick<NodeMediaTaskStatus, "taskId" | "state" | "nodeId" | "canvasPath"> & {
  chargeStatus?: "pendingReview" | "settled" | "released";
};

/** 读取进度或核实费用，不启动任务恢复。 */
export function inspectMediaTasks(directory: string, taskIds: string[], signal: AbortSignal) {
  return nodeFetch("/api/ai/media/tasks/status", {
    method: "POST", headers: { "Content-Type": "application/json", "x-toonflow-workspace": "1" },
    body: JSON.stringify({ directory, taskIds, inspectOnly: true }), signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  }).then(readResult<MediaTaskInspection[]>);
}

export type NodeMediaTaskOptions = {
  taskId?: string;
  nodeId?: string;
  canvasPath?: string;
  onStatus?: (status: NodeMediaTaskStatus) => void | Promise<void>;
  isCancelled?: () => boolean;
};
type PendingMediaTask = { directory: string; failedAt?: number; resume?: boolean; onStatus?: NodeMediaTaskOptions["onStatus"]; finish: (result: MediaTaskResult) => void; fail: (error: unknown) => void };
const mediaTasksKey = Symbol.for("toonflow.nodeMediaTasks.v2");
const mediaTasksHost = globalThis as typeof globalThis & { [mediaTasksKey]?: ReturnType<typeof createMediaTasks> };
// ACT: 图片、视频等独立 UMD 共用短轮询；每批最多 100 项，不按节点占用长连接。
const mediaTasks = mediaTasksHost[mediaTasksKey] ??= createMediaTasks();

function createMediaTasks() {
  const pending = new Map<string, PendingMediaTask>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let polling = false;

  function schedule(delay = 1000) {
    if (polling || timer !== undefined || !pending.size) return;
    timer = setTimeout(poll, delay);
  }

  async function poll() {
    timer = undefined;
    polling = true;
    try {
      const groups = new Map([...pending.values()].map(task => [JSON.stringify([task.directory, !!task.resume]), { directory: task.directory, resume: !!task.resume }]));
      for (const { directory, resume } of groups.values()) {
        const taskIds = [...pending].filter(([, task]) => task.directory === directory && !!task.resume === resume).map(([id]) => id);
        for (let offset = 0; offset < taskIds.length; offset += 100) {
          const batch = taskIds.slice(offset, offset + 100).filter(id => pending.has(id));
          if (!batch.length) continue;
          const waitingTasks = new Map(batch.map(id => [id, pending.get(id)]));
          try {
            const results = await nodeFetch("/api/ai/media/tasks/status", {
              method: "POST", headers: { "Content-Type": "application/json", "x-toonflow-workspace": "1" },
              body: JSON.stringify({ directory, taskIds: batch, ...(resume ? { resume: true } : {}) }), signal: AbortSignal.timeout(10000),
            }).then(readResult<NodeMediaTaskStatus[]>);
            const byId = new Map(results.map(result => [result.taskId, result]));
            for (const id of batch) {
              const task = pending.get(id);
              if (!task || task !== waitingTasks.get(id)) continue;
              const item = byId.get(id);
              if (!item) throw new Error("生成任务响应不完整，请重试");
              task.resume = false;
              task.failedAt = undefined;
              try { await task.onStatus?.(item); }
              catch (error) { task.fail(error); continue; }
              if (item.result) task.finish(item.result);
            }
          } catch (error) {
            // 服务端明确拒绝（4xx）时立即结束并显示服务端的说明，例如项目已移入回收站的 404。以下 4xx 仍按临时故障等待：
            // - 超时 408、限流 429；
            // - 402（余额不足）、409（扣费状态已变化、文件正在使用）：一批里按单个任务抛出，整批跟着失败。这类任务服务端多已记下
            //   自己的失败结果，下一次查询只有它单独失败，同批其他任务照常继续；
            // - 带系统错误码的（data.code 是 EPERM、EACCES 这类），例如任务记录被同步盘等程序短暂占用，过一会儿可能就恢复。
            // ACT: 单机工作目录暂时不可用（网络盘、移动硬盘还没重新接上）返回的 404 和目录真被删除分不出来，同样立即结束；
            // 要区分时由服务端给出明确标记。
            // 401 同样立即结束，与宿主的处理不冲突：成员会话失效由宿主核对后整页刷新；这时节点释放任务时的画布保存也被拒，
            // 磁盘上的任务 ID 不变，重新登录后照常复查。
            const failure = error as { status?: unknown; data?: { code?: unknown } | null } | null;
            const status = failure?.status;
            const rejected = typeof status === "number" && status >= 400 && status < 500 && ![402, 408, 409, 429].includes(status)
              && typeof failure?.data?.code !== "string";
            for (const id of batch) {
              const task = pending.get(id);
              if (!task || task !== waitingTasks.get(id)) continue;
              if (rejected) { task.fail(error); continue; }
              // ACT: 没有响应或 5xx 按临时断线处理，最多等 90 秒，不因几次快速失败取消已经提交的生成。
              task.failedAt ??= Date.now();
              if (task.failedAt + 90000 <= Date.now()) task.fail(Object.assign(error instanceof Error ? error : new Error("生成状态查询中断"), { mediaTaskDisconnected: true }));
            }
          }
        }
      }
    } finally {
      polling = false;
      schedule();
    }
  }

  function wait(directory: string, taskId: string, signal: AbortSignal, options: NodeMediaTaskOptions = {}, resume = false) {
    signal.throwIfAborted();
    if (pending.has(taskId)) throw new Error("生成任务已在当前窗口查询，请等待查询结束");
    return new Promise<NonNullable<MediaTaskResult["data"]>>((resolve, reject) => {
      const cleanup = () => {
        if (pending.get(taskId) === task) pending.delete(taskId);
        signal.removeEventListener("abort", abort);
        if (!pending.size) { clearTimeout(timer); timer = undefined; }
      };
      const abort = () => { cleanup(); reject(signal.reason); };
      const task: PendingMediaTask = {
        directory,
        resume,
        onStatus: options.onStatus,
        finish(result) {
          cleanup();
          if (result.code === 200 && result.data) resolve(result.data);
          else reject(new Error(result.message || "媒体生成失败"));
        },
        fail(error) { cleanup(); reject(error); },
      };
      pending.set(taskId, task);
      signal.addEventListener("abort", abort, { once: true });
      schedule();
    });
  }

  return { wait };
}

async function requestModel(input: NodeAiRequest, context: Context, model: Model<NodeAiModel["protocol"]>, signal: AbortSignal) {
  const { providerId, modelId, thinkingLevel, references, directory, onEvent } = input;
  const stream = createAssistantMessageEventStream();
  try {
    signal.throwIfAborted();
    const response = await nodeFetch("/api/ai/generate", {
      method: "POST", headers: { "Content-Type": "application/json", "x-toonflow-workspace": "1" },
      body: JSON.stringify({ providerId, modelId, thinkingLevel, context, directory, references,
        requestId: input.textTask?.requestId ?? crypto.randomUUID(), textNodeId: input.textTask?.nodeId }), signal,
    });
    if (!response.ok) {
      if (response.status >= 400 && response.status < 500 && response.status !== 408) input.textTask?.onRejected?.();
      await readResult(response);
    }
    if (!response.body || !response.headers.get("content-type")?.includes("text/event-stream")) throw new Error("AI 未返回预期的 SSE 数据流，无法接收生成内容。");
    const reader = response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream()).getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        signal.throwIfAborted();
        if (done) throw new Error("AI 数据流提前结束，生成内容可能不完整，请重试。");
        const event = JSON.parse(value.data);
        if (event.type === "error") {
          input.textTask?.onRejected?.();
          throw new Error(event.message || "AI 生成失败");
        }
        if (event.type === "text" || event.type === "reasoning") onEvent?.(event);
        if (event.type !== "done") continue;
        const message = event.message as AssistantMessage;
        if (message?.role !== "assistant" || !Array.isArray(message.content)) throw new Error("AI 返回的消息不完整，请确认 Toonflow 服务端已更新后重试。");
        if (message.stopReason === "deferred" || message.stopReason === "pending") throw new Error("AI 返回的任务尚未完成，本次生成未能正常结束。");
        if (message.stopReason === "error" || message.stopReason === "aborted") throw new Error(message.errorMessage || "AI 请求失败");
        // ACT: 增量直接通知 UI；SDK 只消费完整单轮消息，避免每个 token 传输全量快照。
        stream.push({ type: "start", partial: { ...message, content: [], stopReason: "pending" } });
        stream.push({ type: "done", reason: message.stopReason, message });
        break;
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  } catch (error) {
    const reason = signal.aborted ? "aborted" : "error";
    stream.push({ type: "error", reason, error: {
      role: "assistant", content: [], api: model.api, provider: model.provider, model: model.id, timestamp: Date.now(),
      stopReason: reason, errorMessage: error instanceof Error ? error.message : "AI 请求失败",
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    } });
  }
  return stream;
}

export function useNodeAi(options: { onModelsChanged?: () => unknown } = {}) {
  const controller = new AbortController();
  onScopeDispose(() => controller.abort());
  const requestSignal = (signal?: AbortSignal) => signal ? AbortSignal.any([controller.signal, signal]) : controller.signal;
  const loadedTypes = new Set<"language" | "media">();
  const unsubscribe = subscribeNodeModels(type => {
    if (!loadedTypes.has(type) || controller.signal.aborted || !options.onModelsChanged) return;
    void Promise.resolve().then(() => {
      if (!controller.signal.aborted) return options.onModelsChanged?.();
    }).catch(() => {});
  });
  onScopeDispose(unsubscribe);

  async function getModels(signal?: AbortSignal) {
    loadedTypes.add("language");
    return readNodeModels<NodeAiModel>("language", requestSignal(signal));
  }

  async function getMediaModels(signal?: AbortSignal) {
    loadedTypes.add("media");
    return readNodeModels<NodeMediaModel>("media", requestSignal(signal));
  }

  async function getMediaPrice(input: NodeMediaPriceRequest, signal?: AbortSignal, fresh = false): Promise<NodeMediaPrice | null> {
    const waitingSignal = requestSignal(signal);
    waitingSignal.throwIfAborted();
    const requestedInput = input;
    const platform = input.providerId === "multiTenant";
    let salePrice: unknown;
    if (platform) {
      const selected = findNodeModel(await getMediaModels(waitingSignal), input);
      if (!selected) throw new Error("所选模型不存在，请重新选择");
      if (selected.supportsPrice === false) return null;
      salePrice = selected.salePrice;
      input = { ...input, modelId: selected.modelId };
    }
    const now = Date.now();
    const { prices, requestedAt } = mediaPriceCache;
    for (const [key, entry] of prices) if (entry.expires <= now) prices.delete(key);
    for (const [key, time] of requestedAt) if (time + 2000 <= now) requestedAt.delete(key);
    const language = locale.value;
    // 目录调价后不复用旧价格下的在途请求。售价只参与本地比较，金额由报价接口计算。
    const key = JSON.stringify([language, getMediaPriceKey(input), salePrice]);
    let entry = prices.get(key);
    if (fresh && !(entry?.fresh && entry.expires === Infinity)) entry = undefined;
    if (!entry) {
      // ACT: 节流状态跨节点面板重建保留；每个节点最多每 2 秒发起一次新报价。
      const nodeKey = JSON.stringify([input.directory, input.outputDirectory, input.providerId]);
      const delay = (requestedAt.get(nodeKey) ?? 0) + 2000 - now;
      if (delay > 0) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        let cancel = () => {};
        try {
          await new Promise<void>((resolve, reject) => {
            timer = setTimeout(resolve, delay);
            cancel = () => reject(waitingSignal.reason);
            waitingSignal.addEventListener("abort", cancel, { once: true });
          });
          return await getMediaPrice(requestedInput, signal, fresh);
        } finally {
          clearTimeout(timer);
          waitingSignal.removeEventListener("abort", cancel);
        }
      }
      requestedAt.set(nodeKey, now);
      if (requestedAt.size > 500) requestedAt.delete(requestedAt.keys().next().value!);
      if (prices.size >= 500) prices.delete(prices.keys().next().value!);
      const hasReferences = !!(input.images?.length || ("videos" in input && input.videos?.length) || ("audios" in input && input.audios?.length)
        || ("firstFrame" in input && input.firstFrame) || ("lastFrame" in input && input.lastFrame));
      const pending = { expires: Infinity, fresh, value: Promise.resolve<NodeMediaPrice | null>(null) };
      // 平台可能调价或切换计价时段，参考文件也可能同路径覆盖，这两种情况只合并进行中的查询。
      pending.value = nodeFetch("/api/ai/media/price", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-toonflow-workspace": "1" },
        body: JSON.stringify(fresh ? { ...input, fresh } : input),
        signal: AbortSignal.timeout(15000),
      }).then(readResult<NodeMediaPrice | null>).then(price => {
        if (price !== null && (!price || typeof price.price !== "string" || !price.price.trim() || typeof price.tips !== "string" ||
          (price.totalAmount !== undefined && !(Number.isFinite(price.totalAmount) && price.totalAmount >= 0 && price.totalAmount <= Number.MAX_SAFE_INTEGER)))) {
          throw new Error("价格响应格式不正确");
        }
        pending.expires = platform || hasReferences ? 0 : Date.now() + 30000;
        return price;
      }).catch(error => {
        pending.expires = platform ? 0 : Date.now() + 5000;
        throw error;
      });
      prices.set(key, pending);
      entry = pending;
    }
    // 单个节点退出只取消自己的等待，共用请求继续为其他节点提供结果。
    let cancel = () => {};
    try {
      const price = await Promise.race([entry.value, new Promise<never>((_resolve, reject) => {
        cancel = () => reject(waitingSignal.reason);
        waitingSignal.addEventListener("abort", cancel, { once: true });
      })]);
      waitingSignal.throwIfAborted();
      return locale.value === language && prices.get(key) === entry ? price : getMediaPrice(requestedInput, signal, fresh);
    } finally {
      waitingSignal.removeEventListener("abort", cancel);
    }
  }

  async function generateMedia<T extends "image" | "video" | "audio">(mediaType: T, input: NodeImageRequest | NodeVideoRequest | NodeAudioRequest, signal?: AbortSignal, options: NodeMediaTaskOptions = {}) {
    const waitingSignal = requestSignal(signal);
    waitingSignal.throwIfAborted();
    if (input.providerId === "multiTenant") {
      const selected = findNodeModel(await getMediaModels(waitingSignal), input);
      if (!selected) throw new Error("所选模型不存在，请重新选择");
      input = { ...input, modelId: selected.modelId };
      waitingSignal.throwIfAborted();
    }
    const taskId = options.taskId ?? crypto.randomUUID();
    // 提交使用独立超时；断线或卸载只结束等待，任务仍可按提交前保存的 ID 查询。
    const submitted = nodeFetch("/api/ai/media/generate", {
      method: "POST",
      // 仅供宿主在实际发单前感知撤销。Symbol 字段不进入请求体和请求头。
      [Symbol.for("toonflow.mediaWaitingSignal")]: waitingSignal,
      headers: { "Content-Type": "application/json", "x-toonflow-workspace": "1" },
      body: JSON.stringify({ ...input, mediaType, taskId, nodeId: options.nodeId, canvasPath: options.canvasPath }), signal: AbortSignal.timeout(30000),
    }).then(response => readResult<{ taskId: string }>(response).catch(error => {
      // 仅标记提交响应的明确拒绝；取消请求和后续状态查询失败不能释放任务身份。
      if (!waitingSignal.aborted && error instanceof Error && [400, 401, 403, 404, 405, 413, 415, 422, 429].includes(response.status)) {
        Object.assign(error, { mediaTaskRejected: true });
      }
      throw error;
    })).then(async result => {
      if (options.isCancelled?.()) await cancelMedia(input.directory, taskId);
      return result;
    });
    const explicitCancel = () => {
      if (!options.taskId) void submitted.then(() => cancelMedia(input.directory, taskId), () => cancelMedia(input.directory, taskId)).catch(() => {});
    };
    waitingSignal.addEventListener("abort", explicitCancel, { once: true });
    let abort = () => {};
    try {
      const started = await Promise.race([submitted, new Promise<never>((_resolve, reject) => {
        abort = () => reject(waitingSignal.reason);
        waitingSignal.addEventListener("abort", abort, { once: true });
      })]);
      waitingSignal.throwIfAborted();
      if (started.taskId !== taskId) throw new Error("生成任务响应无效，无法确认任务状态，请确认 Toonflow 服务端已更新后重试。");
    } catch (error) {
      if (!waitingSignal.aborted) explicitCancel();
      waitingSignal.removeEventListener("abort", explicitCancel);
      throw error;
    } finally {
      waitingSignal.removeEventListener("abort", abort);
    }
    try {
      return await mediaTasks.wait(input.directory, taskId, waitingSignal, options) as { path: string; mimeType: string; mediaType: T }[];
    } catch (error) {
      if (!options.taskId && (error as { mediaTaskDisconnected?: boolean })?.mediaTaskDisconnected) void cancelMedia(input.directory, taskId).catch(() => {});
      throw error;
    } finally {
      waitingSignal.removeEventListener("abort", explicitCancel);
    }
  }

  function generateImage(input: NodeImageRequest, signal?: AbortSignal, options?: NodeMediaTaskOptions) {
    return generateMedia("image", input, signal, options);
  }

  function generateVideo(input: NodeVideoRequest, signal?: AbortSignal, options?: NodeMediaTaskOptions) {
    return generateMedia("video", input, signal, options);
  }

  function generateAudio(input: NodeAudioRequest, signal?: AbortSignal, options?: NodeMediaTaskOptions) {
    return generateMedia("audio", input, signal, options);
  }

  function resumeMedia(directory: string, taskId: string, signal?: AbortSignal, options?: NodeMediaTaskOptions) {
    return mediaTasks.wait(directory, taskId, requestSignal(signal), options, true);
  }

  async function cancelMedia(directory: string, taskId: string) {
    await nodeFetch("/api/ai/media/tasks/cancel", {
      method: "POST", headers: { "Content-Type": "application/json", "x-toonflow-workspace": "1" },
      body: JSON.stringify({ directory, taskIds: [taskId] }), signal: AbortSignal.timeout(10000),
    }).then(readResult);
  }

  async function generate(input: NodeAiRequest): Promise<NodeAiResult> {
    const signal = requestSignal(input.signal);
    const callSignal = input.tools?.length ? AbortSignal.any([signal, AbortSignal.timeout(600000)]) : signal;
    const { providerId, modelId, thinkingLevel, prompt, systemPrompt, onEvent } = input;
    if (!prompt.trim()) throw new Error("请输入提示词");
    const definitions = input.tools ?? [];
    if (input.textTask && definitions.length) throw new Error("文本节点只支持单轮生成");
    if (new Set(definitions.map(tool => tool.name)).size !== definitions.length) throw new Error("工具名称不能重复");
    const selected = findNodeModel(await getModels(callSignal), { providerId, modelId });
    if (!selected) throw new Error("所选模型不存在，请重新选择");
    const model: Model<NodeAiModel["protocol"]> = {
      id: selected.modelId, name: selected.label, provider: selected.providerId, api: selected.protocol, baseUrl: "",
      reasoning: thinkingLevel !== undefined, input: ["text", "image"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: selected.contextWindow ?? 262144, maxTokens: selected.maxOutputTokens ?? 32768,
    };
    const tools: AgentTool[] = definitions.map(tool => ({
      name: tool.name, label: tool.name, description: tool.description, parameters: tool.parameters,
      async execute(_id, args, toolSignal) {
        callSignal.throwIfAborted();
        if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("工具参数格式错误：必须是对象。");
        const result = await tool.execute(args as Record<string, unknown>, toolSignal) ?? null;
        callSignal.throwIfAborted();
        return { content: [{ type: "text", text: JSON.stringify(result) ?? "null" }], details: undefined };
      },
    }));
    let turns = 0;
    let requests = 0;
    const identity = getNodeModelIdentity(selected);
    const messages = await runAgentLoop([{ role: "user", content: prompt, timestamp: Date.now() }], {
      systemPrompt: systemPrompt ?? "", messages: [], tools,
    }, {
      model, convertToLlm: messages => messages as Message[], toolExecution: "sequential",
      shouldStopAfterTurn: ({ message }) => ++turns >= 40 || message.stopReason === "length",
    }, event => {
      callSignal.throwIfAborted();
      if (event.type === "tool_execution_start") onEvent?.({ type: "toolStart", id: event.toolCallId, name: event.toolName, args: event.args });
      if (event.type === "tool_execution_end" && onEvent) {
        const text = (event.result as AgentToolResult<unknown>).content.filter(part => part.type === "text").map(part => part.text).join("\n");
        onEvent({ type: "toolEnd", id: event.toolCallId, name: event.toolName, result: event.isError ? text : JSON.parse(text), isError: event.isError });
      }
    }, callSignal, async (_model, context) => {
      const current = requests++ === 0 || selected.providerId !== "multiTenant" ? selected
        : findNodeModel(await getModels(callSignal), identity);
      if (!current) throw new Error("所选模型不存在，请重新选择");
      if (thinkingLevel !== undefined && !current.reasoningLevels?.includes(thinkingLevel)) {
        throw new Error("当前文本模型不支持所选思考强度，请重新选择");
      }
      return requestModel({ ...input, providerId: current.providerId, modelId: current.modelId, thinkingLevel }, context, model, callSignal);
    });
    callSignal.throwIfAborted();
    const message = messages.findLast((message): message is AssistantMessage => message.role === "assistant");
    if (!message) throw new Error("AI 未返回结果");
    if (message.stopReason === "error" || message.stopReason === "aborted") throw new Error(message.errorMessage || "AI 请求失败");
    if (definitions.length && message.stopReason === "length") throw new Error("模型输出达到上限，请精简任务后重试");
    if (message.content.some(part => part.type === "toolCall")) throw new Error("AI 已达到 40 轮调用上限，请缩小任务后重试");
    const text = message.content.filter(part => part.type === "text").map(part => part.text).join("");
    const reasoning = message.content.filter(part => part.type === "thinking").map(part => part.thinking).join("");
    return { text, ...(reasoning ? { reasoning } : {}) };
  }

  return { getModels, getMediaModels, getMediaPrice, generateImage, generateVideo, generateAudio, resumeMedia, cancelMedia, generate };
}
