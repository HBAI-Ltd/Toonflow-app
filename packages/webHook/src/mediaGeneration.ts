/// <reference types="vite/client" />
import { Buffer } from "buffer/";
import type { Express } from "express";
import { z } from "zod";
import { mkdir, writeAtomic } from "@toonflow/file";
import { getBrowserFile } from "./fileHook";
import { detectMimeType, mediaExtensions } from "./mediaFormats";
import { audioGenerationSchema, imageGenerationSchema, videoGenerationSchema } from "@toonflow/server/mediaSchemas";
import { getMediaMimeType } from "@toonflow/node-shared/mediaTypes";
import type { BrowserRequest } from "./expressHook/request";
import { getMediaProvider } from "./models";
import { pathField, success, workspaceDirectory } from "./workspace";
import runtimeUrl from "./providerRuntime.ts?worker&url";

const fields = {
  directory: z.string().min(1).max(4096), outputDirectory: pathField.optional(),
  taskId: z.uuid().optional(), nodeId: z.string().min(1).max(256).optional(), canvasPath: pathField.optional(),
  prompt: z.string().trim().max(100000), fresh: z.boolean().optional(),
  videoDurations: z.array(z.number().positive().max(3600)).max(64).optional(),
};
const inputSchema = z.discriminatedUnion("mediaType", [
  imageGenerationSchema.extend({ ...fields, mediaType: z.literal("image") }),
  videoGenerationSchema.extend({ ...fields, mediaType: z.literal("video") }),
  audioGenerationSchema.extend({ ...fields, mediaType: z.literal("audio") }),
]);
type Input = z.infer<typeof inputSchema>;
const mediaAsset = z.object({
  type: z.enum(["binary", "base64", "url"]), mediaType: z.enum(["image", "video", "audio"]),
  data: z.union([z.string(), z.instanceof(Uint8Array)]).optional(), url: z.url({ protocol: /^https?$/ }).optional(),
  mimeType: z.string().optional(),
});
const price = z.object({ price: z.string().trim().min(1), tips: z.string().default(""), totalAmount: z.number().nonnegative().optional() });
const limit = 100 * 1024 * 1024;
type Provider = Awaited<ReturnType<typeof getMediaProvider>>;

// 供应商源码不在应用或 Service Worker 的同源上下文求值。沙盒只负责启动独立 Worker，
// 通过一次性端口收发参数；关页、取消或超时会销毁执行环境，不自动重发可能已计费的调用。
const sandbox = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; worker-src blob:; connect-src https: http:">
<script>
addEventListener("message", event => {
  const port = event.ports[0];
  if (event.source !== parent || !port) return;
  const fail = () => port.postMessage({ error: "供应商运行环境启动失败" });
  try {
    const worker = new Worker(URL.createObjectURL(new Blob([event.data.runtime], { type: "text/javascript" })));
    worker.onmessage = event => port.postMessage(event.data);
    worker.onerror = fail;
    worker.postMessage(event.data.input);
  } catch { fail(); }
}, { once: true });
</script>`;

async function invoke(provider: Provider, method: string, request: object, signal: AbortSignal) {
  const [ts, script] = await Promise.all([import("typescript"), fetch(runtimeUrl, { signal })]);
  if (!script.ok) throw new Error("无法加载供应商运行环境");
  const runtime = await script.text();
  const code = ts.transpileModule(provider.source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  signal.throwIfAborted();
  const frame = document.createElement("iframe");
  frame.hidden = true;
  frame.sandbox.add("allow-scripts");
  frame.srcdoc = sandbox;
  const { port1, port2 } = new MessageChannel();
  const result = Promise.withResolvers<unknown>();
  const abort = () => result.reject(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  try {
    port1.onmessage = ({ data }) => {
      if (data && Object.hasOwn(data, "value")) return result.resolve(data.value);
      let message = typeof data?.error === "string" ? data.error : "供应商响应无效";
      for (const value of Object.values(provider.config)) {
        if (typeof value === "string" && value) message = message.replaceAll(value, "***");
      }
      result.reject(new Error(message.replace(/https?:\/\/\S+/g, "[链接]").slice(0, 400)));
    };
    frame.onload = () => frame.contentWindow?.postMessage({ runtime, input: { code, method, request, config: provider.config } }, "*", [port2]);
    document.body.append(frame);
    return await result.promise;
  } finally {
    signal.removeEventListener("abort", abort);
    port1.close();
    frame.remove();
  }
}

async function prepare(input: Input, directory: string, quote: boolean, signal: AbortSignal) {
  const { mediaType, modelId, prompt, images, other } = input;
  let remaining = limit;
  async function read(item: NonNullable<Input["images"]>[number], kind: string, index = 0) {
    signal.throwIfAborted();
    const file = await getBrowserFile(directory + "/" + pathField.parse(item.path));
    const mimeType = getMediaMimeType(file);
    if (!mimeType.startsWith(kind + "/")) throw new Error("参考素材类型不匹配");
    if (quote) {
      const info = { mimeType, sizeBytes: file.size };
      if (kind === "image") {
        const image = await createImageBitmap(file);
        const dimensions = { width: image.width, height: image.height };
        image.close();
        return { ...info, ...dimensions };
      }
      const element = document.createElement(kind === "video" ? "video" : "audio");
      const url = URL.createObjectURL(file);
      try {
        await new Promise<void>((resolve, reject) => {
          element.onloadedmetadata = () => resolve();
          element.onerror = () => reject(new Error("无法读取参考媒体时长"));
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
          element.preload = "metadata";
          element.src = url;
        });
        const duration = kind === "video" ? Math.min(element.duration, input.videoDurations?.[index] ?? Infinity) : element.duration;
        return { ...info, duration, ...("videoWidth" in element ? { width: element.videoWidth, height: element.videoHeight } : {}) };
      } finally { URL.revokeObjectURL(url); }
    }
    remaining -= file.size;
    if (remaining < 0) throw new Error("单次生成的参考素材不能超过 100 MB");
    return { type: "base64", mimeType, name: file.name, data: Buffer.from(await file.arrayBuffer()).toString("base64") };
  }
  async function readAll(items: typeof images, kind: string) {
    if (!items) return;
    const result = [];
    for (const [index, item] of items.entries()) result.push(await read(item, kind, index));
    return result;
  }
  const common = { type: mediaType, model: modelId, images: await readAll(images, "image"), other };
  if (mediaType === "image") return { ...common, prompt, ratio: input.ratio, size: input.size };
  const sounds = await readAll(input.audios, "audio");
  if (mediaType === "audio") return {
    ...common, text: prompt, audios: sounds, voice: input.voice, speed: input.speed, volume: input.volume, pitch: input.pitch,
    language: input.language, format: input.format, sampleRate: input.sampleRate,
  };
  const { videos, firstFrame, lastFrame } = input;
  return {
    ...common, prompt, audios: sounds, videos: await readAll(videos, "video"), ratio: input.ratio, resolution: input.resolution,
    duration: input.duration, mode: input.mode, generateAudio: input.generateAudio, referenceOrder: quote ? undefined : input.referenceOrder,
    firstFrame: firstFrame && await read(firstFrame, "image"), lastFrame: lastFrame && await read(lastFrame, "image"),
  };
}

async function saveAsset(asset: z.infer<typeof mediaAsset>, directory: string, folder: string, signal: AbortSignal) {
  let mimeType = asset.mimeType;
  let bytes: Uint8Array;
  if (asset.type === "url" && asset.url) {
    const response = await fetch(asset.url, { signal, credentials: "omit", redirect: "error" });
    if (!response.ok || !response.body) throw new Error("供应商结果下载失败");
    const type = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    if (type && type !== "application/octet-stream") mimeType = type;
    let size = 0;
    const bounded = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        size += chunk.length;
        if (size > limit) throw new Error("生成文件超过 100 MB");
        controller.enqueue(chunk);
      },
    }));
    bytes = new Uint8Array(await new Response(bounded).arrayBuffer());
  } else if (asset.type === "base64" && typeof asset.data === "string") {
    const data = /^data:([^;,]+);base64,([\s\S]+)$/.exec(asset.data);
    const content = (data?.[2] ?? asset.data).replace(/\s/g, "");
    if (content.length > Math.ceil(limit / 3) * 4 || !/^[a-zA-Z0-9+/]*={0,2}$/.test(content) || content.length % 4 === 1) {
      throw new Error("生成结果的 base64 内容无效或超过 100 MB");
    }
    bytes = Buffer.from(content, "base64");
    mimeType = data?.[1] ?? mimeType;
  } else if (asset.type === "binary" && asset.data instanceof Uint8Array) bytes = asset.data;
  else throw new Error("供应商返回的媒体数据无效");
  mimeType = detectMimeType(bytes, mimeType ?? "");
  const suffix = mediaExtensions[mimeType];
  if (!suffix || !mimeType.startsWith(asset.mediaType + "/") || !bytes.length || bytes.length > limit) throw new Error("生成结果类型或大小无效");
  signal.throwIfAborted();
  const path = folder + "/" + crypto.randomUUID() + "." + suffix;
  await mkdir(directory + "/" + folder, { recursive: true });
  await writeAtomic(directory + "/" + path, bytes, { exclusive: true });
  return { path, mimeType, mediaType: asset.mediaType };
}

async function execute(input: Input, quote: boolean, source: AbortSignal) {
  if (!quote && !input.prompt) throw Object.assign(new Error("请输入生成内容"), { status: 400 });
  const signal = AbortSignal.any([source, AbortSignal.timeout(quote ? 15000 : 3600000)]);
  const directory = await workspaceDirectory(input.directory, true);
  const provider = await getMediaProvider(input.providerId);
  if (!provider.models.some(model => model.id === input.modelId && model.type === input.mediaType)) throw new Error("所选媒体模型不可用");
  if (quote && !provider.supportsPrice) return null;
  const folder = input.outputDirectory ?? "assets/generated";
  if (folder !== "assets" && !folder.startsWith("assets/")) throw new Error("请将生成结果保存在项目素材目录");
  const method = quote ? "getPrice" : { image: "generateImage", video: "generateVideo", audio: "generateAudio" }[input.mediaType];
  const result = await invoke(provider, method, await prepare(input, directory, quote, signal), signal);
  if (quote) return price.nullable().parse(result);
  const assets = z.array(mediaAsset).min(1).max(64).parse(result);
  if (assets.some(item => item.mediaType !== input.mediaType)) throw new Error("生成结果与请求类型不一致");
  const files = [];
  for (const asset of assets) files.push(await saveAsset(asset, directory, folder, signal));
  return files;
}

export function registerMediaGeneration(app: Express) {
  // ACT: 任务只在当前页面存活，关页后不自动重发可能已计费的生成。
  type Task = { input: string; controller: AbortController; state: string; result?: ReturnType<typeof success> };
  const tasks = new Map<string, Task>();
  const batch = z.object({ directory: fields.directory, taskIds: z.array(z.uuid()).min(1).max(100) });
  app.post("/api/ai/media/price", async (req, res) => {
    res.json(success(await execute(inputSchema.parse(req.body), true, (req as unknown as BrowserRequest).source.signal)));
  });
  app.post("/api/ai/media/generate", async (req, res) => {
    const input = inputSchema.parse(req.body);
    const { directory, taskId } = input;
    const signal = (req as unknown as BrowserRequest).source.signal;
    if (!taskId) return res.json(success(await execute(input, false, signal)));
    signal.throwIfAborted();
    const key = directory + "/" + taskId;
    const current = tasks.get(key);
    const request = JSON.stringify(input);
    if (current && current.input !== request) throw Object.assign(new Error("相同任务 ID 不能用于不同的生成请求"), { status: 409 });
    if (!current) {
      const task: Task = { input: request, controller: new AbortController(), state: "running" };
      tasks.set(key, task);
      // 节点的提交请求 30 秒后超时，后续轮询和取消由任务自身管理。
      void execute(input, false, task.controller.signal).then(files => {
        task.state = "succeeded";
        task.result = success(files);
      }, error => {
        const cancelled = task.controller.signal.aborted;
        task.state = cancelled ? "cancelled" : "failed";
        task.result = { code: cancelled ? 499 : 500, data: null, message: cancelled ? "生成已取消" : error instanceof Error ? error.message : "生成失败" };
      });
    }
    res.json(success({ taskId }));
  });
  app.post("/api/ai/media/tasks/status", (req, res) => {
    const { directory, taskIds } = batch.parse(req.body);
    res.json(success(taskIds.map(taskId => {
      const task = tasks.get(directory + "/" + taskId);
      if (req.body.inspectOnly === true) return { taskId, state: task?.state };
      if (task) return { taskId, state: task.state, resumable: false, result: task.result };
      return { taskId, state: "failed", resumable: false, result: { code: 404, data: null, message: "当前页面无法恢复此任务，请先核实生成结果" } };
    })));
  });
  app.post("/api/ai/media/tasks/cancel", (req, res) => {
    const { directory, taskIds } = batch.parse(req.body);
    for (const taskId of taskIds) tasks.get(directory + "/" + taskId)?.controller.abort();
    res.json(success());
  });
}
