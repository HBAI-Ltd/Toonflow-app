type ImageMode = "text" | "singleImage" | "multiReference";
type VideoMode =
  | "singleImage"
  | "startEndRequired"
  | "endFrameOptional"
  | "startFrameOptional"
  | "text"
  | (`${"video" | "image" | "audio"}Reference:${number}`)[];

interface ProviderModel<TRules extends readonly ProviderFormRule[] = readonly ProviderFormRule[]> {
  id: string;
  label: string;
  type: "text" | "image" | "video" | "audio";
  think?: boolean;
  mode?: (ImageMode | VideoMode)[];
  associationSkills?: string;
  audio?: "optional" | boolean;
  imageSizes?: string[];
  imageRatios?: string[];
  durationResolutionMap?: { duration: number[]; resolution: string[] }[];
  voices?: { title: string; voice: string }[];
  rules?: TRules;
}

interface ProviderFormRule {
  field: string;
  value: unknown;
  [key: string]: unknown;
}

type ProviderTaskValue = null | boolean | number | string | ProviderTaskValue[] | { [key: string]: ProviderTaskValue };
type ProviderTaskData = { [key: string]: ProviderTaskValue };

interface ProviderContext<TConfig = Record<string, unknown>> {
  config: TConfig;
  signal?: AbortSignal;
  saveTaskData?: (data: ProviderTaskData) => Promise<void>;
  tool: ProviderTools;
}

interface MediaRequest {
  model: string;
  other?: Record<string, unknown>;
}

type MediaInput =
  | { type: "url"; url: string; mimeType?: string; name?: string }
  | { type: "base64"; data: string; mimeType: string; name?: string }
  | { type: "binary"; data: Uint8Array; mimeType: string; name?: string };

type MediaAsset = MediaInput & { mediaType: "image" | "video" | "audio" };

interface VideoRequest extends MediaRequest {
  prompt: string;
  mode?: VideoMode;
  images?: MediaInput[];
  videos?: MediaInput[];
  audios?: MediaInput[];
  firstFrame?: MediaInput;
  lastFrame?: MediaInput;
  duration?: number;
  ratio?: string;
  resolution?: string;
  generateAudio?: boolean;
  watermark?: boolean;
}

interface ProviderTools {
  fetch: typeof globalThis.fetch;
  errorMessage(value: unknown): string;
  hash: typeof Bun.hash;
  image: typeof Bun.Image;
  media: {
    inspectImage(input: MediaInput): Promise<{ width: number; height: number; format: string }>;
    resizeImage(input: MediaInput, options: { width?: number; height?: number; format?: "jpeg" | "png" | "webp"; quality?: number }): Promise<MediaInput>;
  };
  audio: {
    convert(input: Uint8Array, options: {
      format: "wav" | "mp3";
      startSeconds?: number;
      endSeconds?: number;
      sampleRate?: number;
      bitrateKbps?: number;
    }): Promise<{ data: Uint8Array; mimeType: string }>;
  };
  ffmpeg(): Promise<unknown>;
  terminal(command: string[], options?: {
    cwd?: string;
    env?: Record<string, string>;
    stdin?: string;
    timeout?: number;
  }): Promise<{ exitCode: number; stdout: string; stderr: string }>;
}

// ── 常量 ──

const baseUrl = "https://api.vectron.meta-stone.com";
const validRatios = ["16:9", "9:16", "4:3", "3:4", "1:1", "21:9", "adaptive"];
const validResolutions = ["480P", "768P"];
const durationMin = 4;
const durationMax = 15;

// ── 工具函数 ──

/** 从 Toonflow MediaInput 拿到 Buffer + mime */
async function readMediaInput(tool: ProviderTools, input: MediaInput): Promise<{ buffer: Buffer; mimeType: string; name: string }> {
  if (input.type === "url") {
    const res = await tool.fetch(input.url, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error("下载素材失败 HTTP " + res.status);
    const buf = Buffer.from(await res.arrayBuffer());
    const mime = input.mimeType || res.headers.get("content-type") || "application/octet-stream";
    return { buffer: buf, mimeType: mime, name: input.name || "file" };
  }
  if (input.type === "base64") {
    const idx = input.data.indexOf(",");
    const raw = idx >= 0 ? input.data.slice(idx + 1) : input.data;
    const buf = Buffer.from(raw, "base64");
    return { buffer: buf, mimeType: input.mimeType, name: input.name || "file" };
  }
  // binary
  return { buffer: Buffer.from(input.data), mimeType: input.mimeType, name: input.name || "file" };
}

/** 上传素材到 H3 文件管理，返回 file_id */
async function uploadFile(
  tool: ProviderTools,
  apiKey: string,
  input: MediaInput,
  diagnostics: UploadDiagnostics,
): Promise<string> {
  const { buffer, mimeType, name } = await readMediaInput(tool, input);

  // H3 上传只接受 multipart/form-data；用 Blob 构造
  const boundary = "----Toonflow" + Math.random().toString(36).slice(2);
  const parts: Uint8Array[] = [];

  const header = (name: string, value: string) =>
    new TextEncoder().encode("--" + boundary + "\r\nContent-Disposition: form-data; name=\"" + name + "\"\r\n\r\n" + value + "\r\n");

  const fileHeader = (field: string, filename: string, mime: string) =>
    new TextEncoder().encode("--" + boundary + "\r\nContent-Disposition: form-data; name=\"" + field + "\"; filename=\"" + filename + "\"\r\nContent-Type: " + mime + "\r\n\r\n");

  parts.push(header("purpose", "video_generation_input"));
  parts.push(fileHeader("file", name, mimeType));
  parts.push(new Uint8Array(buffer));
  parts.push(new TextEncoder().encode("\r\n--" + boundary + "--\r\n"));

  const body = new Blob(parts);

  const res = await diagnostics.fetch(baseUrl + "/v1/h3/files/upload", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + apiKey,
      "Content-Type": "multipart/form-data; boundary=" + boundary,
    },
    body,
  }, "upload");

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error("素材上传失败 HTTP " + res.status + (text ? ": " + text : ""));
  }
  // 平台的 file_id 是超出 JS 安全整数范围的大整数（如 242692835105571100），
  // 经 JSON.parse 会丢失末几位精度，导致回传时被判为无效编号；必须从原始文本按字符串提取。
  const raw = await res.text();
  const fileId = extractBigId(raw, ["file_id", "id"]);
  if (!fileId) {
    throw new Error("素材上传未返回 file_id" + (raw ? ": " + raw.slice(0, 200) : ""));
  }
  if (safeVectronId(fileId)) await diagnostics.record("asset_uploaded", { fileId });
  return fileId;
}

/** 从原始响应文本中提取编号，避免 JSON.parse 对大整数的精度损失；同时兼容 UUID 形式的字符串编号 */
function extractBigId(raw: string, fields: string[]): string | null {
  for (const field of fields) {
    const quoted = new RegExp('"' + field + '"\\s*:\\s*"([^"]+)"').exec(raw);
    if (quoted) return quoted[1];
    const bare = new RegExp('"' + field + '"\\s*:\\s*(\\d+)').exec(raw);
    if (bare) return bare[1];
  }
  return null;
}

/** content 中引用素材：优先公网 URL，否则先上传 */
async function buildContentItems(
  tool: ProviderTools,
  apiKey: string,
  signal: AbortSignal,
  diagnostics: UploadDiagnostics,
  prompt: string,
  firstFrame?: MediaInput,
  lastFrame?: MediaInput,
  refImages?: MediaInput[],
  refVideos?: MediaInput[],
  refAudios?: MediaInput[],
): Promise<Record<string, unknown>[]> {
  const items: Record<string, unknown>[] = [{ type: "text", text: prompt }];

  // 首帧 → role: first_frame
  if (firstFrame) {
    signal.throwIfAborted();
    const url = await resolveFileRef(tool, apiKey, firstFrame, diagnostics);
    items.push({ type: "image_url", image_url: { url }, role: "first_frame" });
  }

  // 尾帧 → role: last_frame
  if (lastFrame) {
    signal.throwIfAborted();
    const url = await resolveFileRef(tool, apiKey, lastFrame, diagnostics);
    items.push({ type: "image_url", image_url: { url }, role: "last_frame" });
  }

  // 参考图
  if (refImages?.length) {
    for (const img of refImages) {
      signal.throwIfAborted();
      const url = await resolveFileRef(tool, apiKey, img, diagnostics);
      items.push({ type: "image_url", image_url: { url }, role: "reference_image" });
    }
  }

  // 参考视频
  if (refVideos?.length) {
    for (const vid of refVideos) {
      signal.throwIfAborted();
      const url = await resolveFileRef(tool, apiKey, vid, diagnostics);
      items.push({ type: "video_url", video_url: { url }, role: "reference_video" });
    }
  }

  // 参考音频
  if (refAudios?.length) {
    for (const aud of refAudios) {
      signal.throwIfAborted();
      const url = await resolveFileRef(tool, apiKey, aud, diagnostics);
      items.push({ type: "audio_url", audio_url: { url }, role: "reference_audio" });
    }
  }

  return items;
}

/** Base64 / binary 先上传拿 file_id 再拼 mm_file://；URL 直接返回 */
async function resolveFileRef(
  tool: ProviderTools,
  apiKey: string,
  input: MediaInput,
  diagnostics: UploadDiagnostics,
): Promise<string> {
  if (input.type === "url") return input.url;

  const fileId = await uploadFile(tool, apiKey, input, diagnostics);
  return "mm_file://" + fileId;
}

// ── 导出 ──


const clientDeadlineMs = 60 * 60_000;
type DiagnosticPhase = "prepare" | "submit" | "poll" | "download";
type UploadDiagnostics = Pick<ReturnType<typeof createDiagnostics>, "fetch" | "record">;

function safeVectronId(value: string | null): string | undefined {
  return value && /^[a-zA-Z0-9_.:-]{1,128}$/.test(value) ? value : undefined;
}

function createDiagnostics(
  context: ProviderContext<{ apiKey?: string }>,
  model: string,
  previous?: ProviderTaskData,
) {
  const startedAt = Date.now();
  const deadline = AbortSignal.timeout(clientDeadlineMs);
  const signal = context.signal ? AbortSignal.any([context.signal, deadline]) : deadline;
  const events: ProviderTaskValue[] = Array.isArray(previous?.diagnostics) ? [...previous.diagnostics] : [];
  let taskId = typeof previous?.taskId === "string" ? previous.taskId : undefined;
  let phase: DiagnosticPhase = previous ? "poll" : "prepare";
  let upstreamStatus: string | undefined;

  async function record(event: string, details: Record<string, ProviderTaskValue> = {}) {
    events.push({ at: new Date().toISOString(), elapsedMs: Date.now() - startedAt, phase, event, ...details });
    if (taskId) await context.saveTaskData?.({ taskId, model, diagnostics: events });
  }

  async function fetchResponse(url: string, options: Parameters<ProviderTools["fetch"]>[1], operation?: "upload") {
    const requestStartedAt = Date.now();
    const response = await context.tool.fetch(url, options);
    const requestId = safeVectronId(response.headers.get("x-request-id"));
    const alternateId = safeVectronId(response.headers.get("request-id"));
    const traceId = safeVectronId(response.headers.get("x-trace-id") ?? response.headers.get("trace-id"));
    const traceparent = safeVectronId(response.headers.get("traceparent"));
    await record("http_response", {
      httpStatus: response.status, requestId: requestId ?? alternateId ?? null,
      requestMs: Date.now() - requestStartedAt,
      ...(operation ? { operation } : {}),
      ...(requestId && alternateId && requestId !== alternateId ? { alternateRequestId: alternateId } : {}),
      ...(traceId ? { traceId } : {}),
      ...(traceparent ? { traceparent } : {}),
    });
    return response;
  }

  function taskStatus(status: string) {
    upstreamStatus = ["queued", "pending", "processing", "running", "succeeded", "failed", "cancelled"].includes(status)
      ? status : "unknown";
    return record("upstream_status", { upstreamStatus });
  }

  async function fail(error: unknown): Promise<never> {
    const code = (error as { code?: unknown })?.code;
    let reason: string;
    let label: string;
    if (code === "MEDIA_TASK_FAILED") {
      reason = "VECTRON_TERMINAL";
      label = "拓元返回任务终态：" + (upstreamStatus ?? "未知");
    } else if (context.signal?.aborted && signal.reason === context.signal.reason) {
      reason = "TOONFLOW_CANCELLED";
      label = "Toonflow 取消或中断了等待";
    } else if (deadline.aborted && signal.reason === deadline.reason) {
      reason = "CLIENT_DEADLINE";
      label = "Toonflow 的拓元插件达到本地 " + clientDeadlineMs / 60_000 + " 分钟上限，拓元任务可能仍在运行";
    } else if (code === "VECTRON_HTTP") {
      reason = "VECTRON_HTTP";
      label = error instanceof Error ? error.message : "接口返回 HTTP 错误";
    } else if (code === "VECTRON_RESPONSE") {
      reason = "VECTRON_RESPONSE";
      label = error instanceof Error ? error.message : "拓元响应格式异常";
    } else {
      reason = phase === "prepare" ? "CLIENT_PREPARE" : "TRANSPORT_OR_CLIENT";
      label = phase === "prepare" ? "准备或上传素材失败" : "传输或本地处理失败，未确认拓元任务终态";
    }
    // Cancellation can prevent the host from accepting any further checkpoint writes.
    await record("error", { reason, upstreamStatus: upstreamStatus ?? null }).catch(() => {});
    const phaseLabels = { prepare: "准备素材", submit: "提交", poll: "查询", download: "下载" };
    throw Object.assign(new Error(
      "[" + reason + "] " + label + "（" + phaseLabels[phase] +
      "，耗时 " + Math.round((Date.now() - startedAt) / 1000) + " 秒" +
      (taskId ? "，拓元任务 ID " + taskId : "") + "）",
    ), { code: code === "MEDIA_TASK_FAILED" ? code : reason });
  }

  return {
    signal, record, fetch: fetchResponse, taskStatus, fail,
    setPhase(next: DiagnosticPhase) { phase = next; },
    setTaskId(id: string) { taskId = id; },
  };
}

function responseError(message: string, code = "VECTRON_RESPONSE") {
  return Object.assign(new Error(message), { code });
}

export default {
  id: "vectronMiniMaxH3",
  label: "拓元 MiniMax H3",
  version: "2.0.3",
  readme: "拓元 Vectron 平台 MiniMax H3 视频生成。支持文生视频、首帧/尾帧图生视频、参考图/视频/音频。参考视频与参考音频各最多 3 个，参考图张数平台未限定。",
  rules: [
    {
      type: "input",
      field: "apiKey",
      title: "API Key",
      value: "",
      props: { type: "password", showPassword: true, autocomplete: "off" },
    },
  ] as const,
  models: [
    {
      id: "MiniMax-H3",
      label: "MiniMax H3",
      type: "video",
      mode: [
        "text",
        "singleImage",
        "endFrameOptional",
        ["imageReference:9", "videoReference:3", "audioReference:3"],
      ],
      imageRatios: ["16:9", "9:16", "4:3", "3:4", "1:1", "21:9"],
      durationResolutionMap: [
        { duration: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], resolution: ["480P", "768P"] },
      ],
    },
  ],

  async generateVideo(
    this: ProviderContext<{ apiKey?: string }>,
    request: VideoRequest,
  ): Promise<MediaAsset[]> {
    this.signal?.throwIfAborted();
    const apiKey = this.config.apiKey?.trim();
    if (!apiKey) throw new Error("请填写 API Key");

    if (request.model !== "MiniMax-H3") throw new Error("不支持的模型: " + request.model);
    if (!request.prompt?.trim()) throw new Error("请提供提示词");

    // 校验（文档：图生视频与多模态参考不能混用）
    const hasRefMedia =
      (request.images?.length ?? 0) > 0 ||
      (request.videos?.length ?? 0) > 0 ||
      (request.audios?.length ?? 0) > 0;
    const isImageToVideo = !!request.firstFrame || !!request.lastFrame;

    if (isImageToVideo && hasRefMedia) {
      throw new Error("首/尾帧图生视频不能与参考素材混用");
    }

    // ratio
    const ratio = request.ratio || "16:9";
    if (!validRatios.includes(ratio)) {
      throw new Error("不支持的比例: " + ratio + "，可选 " + validRatios.join(", "));
    }

    // resolution
    const resolution = request.resolution || "768P";
    if (!validResolutions.includes(resolution)) {
      throw new Error("不支持的分辨率: " + resolution + "，可选 " + validResolutions.join(", "));
    }

    // duration
    const duration = request.duration || 5;
    if (!Number.isInteger(duration) || duration < durationMin || duration > durationMax) {
      throw new Error("时长需为 " + durationMin + "～" + durationMax + " 整数秒");
    }

    // 素材数量校验：文档只对参考视频、参考音频限定最多 3 个，参考图未限定张数
    const refImgCount = request.images?.length ?? 0;
    const refVidCount = request.videos?.length ?? 0;
    const refAudCount = request.audios?.length ?? 0;
    if (refVidCount > 3) {
      throw new Error("参考视频最多 3 个");
    }
    if (refAudCount > 3) {
      throw new Error("参考音频最多 3 个");
    }

    const diagnostics = createDiagnostics(this, request.model);
    const perReqSignal = diagnostics.signal;
    try {
      await diagnostics.record("start", { deadlineMs: clientDeadlineMs });

      // 构建 content
      const contents = await buildContentItems(
        this.tool,
        apiKey,
        perReqSignal,
        diagnostics,
        request.prompt,
        request.firstFrame,
        request.lastFrame,
        refImgCount > 0 ? request.images : undefined,
        refVidCount > 0 ? request.videos : undefined,
        refAudCount > 0 ? request.audios : undefined,
      );

      perReqSignal.throwIfAborted();

      // 提交任务
      diagnostics.setPhase("submit");
      await diagnostics.record("phase_start");
      const submitRes = await diagnostics.fetch(baseUrl + "/v2/video_generation", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "MiniMax/MiniMax-H3",
          content: contents,
          duration,
          resolution,
          ratio: isImageToVideo ? "adaptive" : ratio,
        }),
        signal: perReqSignal,
      });

      if (!submitRes.ok) {
        throw responseError("拓元提交返回 HTTP " + submitRes.status, "VECTRON_HTTP");
      }
      // task_id 同样可能是超出安全整数范围的大整数，按原始文本提取
      const submitRaw = await submitRes.text();
      const taskId = extractBigId(submitRaw, ["task_id"]);
      if (!taskId) {
        throw responseError("拓元提交响应未返回 task_id");
      }

      // 保存恢复数据
      diagnostics.setTaskId(taskId);
      await diagnostics.record("submitted");

      diagnostics.setPhase("poll");
      const result = await pollTask(diagnostics, apiKey, taskId);

      if (result.status === "failed") {
        const err = Object.assign(
          new Error("拓元视频生成失败"),
          { code: "MEDIA_TASK_FAILED" as const },
        );
        throw err;
      }
      if (result.status === "cancelled") {
        const err = Object.assign(new Error("任务已被取消"), { code: "MEDIA_TASK_FAILED" as const });
        throw err;
      }

      const videoUrl = result.content?.url;
      if (!videoUrl || typeof videoUrl !== "string") {
        throw responseError("拓元报告成功但未返回视频地址");
      }

      // 视频 URL 可能需要鉴权才能下载；统一下载为 binary
      diagnostics.setPhase("download");
      await diagnostics.record("phase_start");
      const dlRes = await diagnostics.fetch(videoUrl, { signal: perReqSignal });
      if (!dlRes.ok) throw responseError("视频下载返回 HTTP " + dlRes.status, "VECTRON_HTTP");
      perReqSignal.throwIfAborted();
      const videoBytes = new Uint8Array(await dlRes.arrayBuffer());
      const contentType = dlRes.headers.get("content-type") || "video/mp4";

      await diagnostics.record("completed", { bytes: videoBytes.length });
      return [{ mediaType: "video", type: "binary", data: videoBytes, mimeType: contentType }];
    } catch (error) {
      return diagnostics.fail(error);
    }
  },

  async resumeTask(
    this: ProviderContext<{ apiKey?: string }>,
    data: ProviderTaskData,
  ): Promise<MediaAsset[]> {
    const apiKey = this.config.apiKey?.trim();
    if (!apiKey) throw new Error("请填写 API Key");

    const taskId = data?.taskId;
    if (typeof taskId !== "string" || !taskId) throw new Error("恢复数据无效：缺少 taskId");

    const diagnostics = createDiagnostics(this, typeof data.model === "string" ? data.model : "MiniMax-H3", data);
    const signal = diagnostics.signal;
    try {
      await diagnostics.record("resume", { deadlineMs: clientDeadlineMs });
      const result = await pollTask(diagnostics, apiKey, taskId);

      if (result.status === "queued" || result.status === "running") {
        throw new Error("任务仍在处理中，请稍后重试");
      }
      if (result.status === "failed") {
        const err = Object.assign(
          new Error("拓元视频生成失败"),
          { code: "MEDIA_TASK_FAILED" as const },
        );
        throw err;
      }
      if (result.status === "cancelled") {
        const err = Object.assign(new Error("任务已被取消"), { code: "MEDIA_TASK_FAILED" as const });
        throw err;
      }

      const videoUrl = result.content?.url;
      if (!videoUrl || typeof videoUrl !== "string") {
        throw responseError("拓元报告成功但未返回视频地址");
      }

      diagnostics.setPhase("download");
      await diagnostics.record("phase_start");
      const dlRes = await diagnostics.fetch(videoUrl, { signal });
      if (!dlRes.ok) throw responseError("视频下载返回 HTTP " + dlRes.status, "VECTRON_HTTP");
      signal.throwIfAborted();
      const videoBytes = new Uint8Array(await dlRes.arrayBuffer());
      const contentType = dlRes.headers.get("content-type") || "video/mp4";

      await diagnostics.record("completed", { bytes: videoBytes.length });
      return [{ mediaType: "video", type: "binary", data: videoBytes, mimeType: contentType }];
    } catch (error) {
      return diagnostics.fail(error);
    }
  },
};

// ── 内部辅助 ──

async function pollTask(
  diagnostics: ReturnType<typeof createDiagnostics>,
  apiKey: string,
  taskId: string,
): Promise<{
  status: string;
  content?: { url?: string };
}> {
  const signal = diagnostics.signal;
  const intervalMs = 3000;

  while (true) {
    signal.throwIfAborted();
    const res = await diagnostics.fetch(baseUrl + "/v2/query/video_generation/" + taskId, {
      headers: { Authorization: "Bearer " + apiKey },
      signal,
    });
    if (!res.ok) {
      throw responseError("拓元查询返回 HTTP " + res.status, "VECTRON_HTTP");
    }
    const body: unknown = await res.json();
    if (!body || typeof body !== "object") throw responseError("拓元查询返回格式异常");

    const task = (body as Record<string, unknown>).task;
    if (!task || typeof task !== "object") throw responseError("拓元查询未返回 task");

    const t = task as Record<string, unknown>;
    const status = String(t.status ?? "");
    await diagnostics.taskStatus(status);

    if (status === "succeeded" || status === "failed" || status === "cancelled") {
      return {
        status,
        content: t.content as { url?: string } | undefined,
      };
    }

    // queued / running → 继续等待
    await sleep(intervalMs, signal);
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason ?? new Error("已取消"));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new Error("已取消"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
