import { predictUpscaleTile, upscaleTiles } from "@toonflow/node-image/upscaleTiles";
import { createObjectEraser } from "@toonflow/node-video/objectErase";
import { createPortraitMatting } from "@toonflow/node-video/portraitMatting";
import { interpolateFramePair } from "@toonflow/node-video/rifeFrames";
import { createSubtitleRestorer, subtitleReach } from "@toonflow/node-video/subtitleRepair";
import { fitsVideoModelSize, videoModelFrameRateLimit } from "@toonflow/node-video/videoProcessing";
import { recognizeSubtitles } from "@toonflow/node-video/videoRecognition";
import { createSubjectProcessor, getSubjectFrameSize } from "@toonflow/node-video/videoSubject";
import type { PercentRect } from "@toonflow/node-video/videoTextDetection";
import { createTargetTracker } from "@toonflow/node-video/videoTracking";
import type { LocalModelClient } from "@toonflow/plugin-server/localModelClient";
import type { VideoSample } from "mediabunny";
import { z } from "zod";

type Progress = (completed: number, total: number) => void;
type Run = LocalModelClient["run"];
export const area = {
  x: z.number().min(0).lt(100), y: z.number().min(0).lt(100),
  width: z.number().min(0.01).max(100), height: z.number().min(0.01).max(100),
};
const videoOptions = z.discriminatedUnion("operation", [
  z.strictObject({ operation: z.literal("portraitMatting"), outputMode: z.enum(["transparent", "mask"]) }),
  z.strictObject({ operation: z.literal("readSubtitles"), ...area }),
  z.strictObject({ operation: z.literal("restoreSubtitles"), ...area }),
  z.strictObject({ operation: z.literal("trackTarget"), ...area }),
  z.strictObject({ operation: z.literal("eraseObject"), ...area }),
  z.strictObject({ operation: z.literal("repairBadFrame"), time: z.number().min(0).max(86400) }),
  z.strictObject({ operation: z.literal("upscale"), scale: z.literal([2, 3, 4]) }),
  z.strictObject({ operation: z.literal("interpolate"), factor: z.literal([2, 4]) }),
  z.strictObject({ operation: z.literal("reframe"), aspect: z.enum(["portrait", "square", "fourFive"]), smooth: z.int().min(0).max(100) }),
  z.strictObject({ operation: z.literal("blurBackground"), radius: z.int().min(2).max(48) }),
]);

let library: Promise<typeof import("mediabunny")> | undefined;
async function loadLibrary() {
  const response = await fetch("https://cdn.jsdelivr.net/npm/mediabunny@1.66.8/dist/bundles/mediabunny.min.mjs", {
    integrity: "sha256-43kr21j26o3j10ows4AFdmGnYhRHpU3yEJCgs8jajYs=",
    credentials: "omit", referrerPolicy: "no-referrer", cache: "force-cache", signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) throw new Error("视频处理运行库下载失败");
  const url = URL.createObjectURL(await response.blob());
  try { return await import(/* @vite-ignore */ url); }
  finally { URL.revokeObjectURL(url); }
}

async function openVideo(file: File) {
  library ??= loadLibrary().catch(cause => {
    library = undefined;
    throw new Error("视频处理运行库下载或校验失败", { cause });
  });
  const api = await library;
  // 只接受本地单文件，避免解析会继续请求外部地址的播放列表。
  const input = new api.Input({ source: new api.BlobSource(file), formats: api.ALL_FORMATS.filter(format => format !== api.HLS) });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !await track.canDecode()) throw new Error("当前浏览器无法解码此视频");
    const [width, height, start, end, stats] = await Promise.all([
      track.getDisplayWidth(), track.getDisplayHeight(), track.getFirstTimestamp(), track.computeDuration(), track.computePacketStats(120),
    ]);
    const fps = stats.averagePacketRate;
    if (!width || !height || !(end > start) || !Number.isFinite(end) || !(fps > 0) || !Number.isFinite(fps)) {
      throw new Error("无法读取视频画面尺寸、时长或帧率");
    }
    return { api, input, track, width, height, start, duration: end - start, fps };
  } catch (cause) {
    input.dispose();
    throw cause;
  }
}

function frameReader(width: number, height: number) {
  const context = new OffscreenCanvas(width, height).getContext("2d", { alpha: false, willReadFrequently: true });
  if (!context) throw new Error("无法读取视频画面");
  return (sample: VideoSample) => {
    sample.draw(context, 0, 0, width, height);
    const data = context.getImageData(0, 0, width, height).data;
    const rgb = new Uint8Array(width * height * 3);
    for (let i = 0, j = 0; i < data.length; i += 4) {
      rgb[j++] = data[i]!;
      rgb[j++] = data[i + 1]!;
      rgb[j++] = data[i + 2]!;
    }
    return rgb;
  };
}

type Video = Awaited<ReturnType<typeof openVideo>>;

function subtitleWindow({ width, height, fps }: Video) {
  const reach = subtitleReach(fps);
  // 与服务端相同，限制前后各半秒的 RGB 帧。整段算法另外有最多 384 MiB 的预读预算。
  if (fps > videoModelFrameRateLimit || width * height * 3 * (2 * reach + 1) > 256 * 1024 * 1024) {
    throw new Error("字幕处理需要缓存的画面过大，请降低视频分辨率或帧率");
  }
  return reach;
}

export async function previewVideoFrame(file: File, time: number, signal: AbortSignal, restore: boolean) {
  signal.throwIfAborted();
  const video = await openVideo(file);
  const { api, input, track, width, height, start, duration, fps } = video;
  try {
    if (!fitsVideoModelSize(width, height)) throw new Error("视频尺寸过大，请降低分辨率");
    const reach = restore ? subtitleWindow(video) : 0;
    const target = Math.min(time, Math.max(0, duration - 0.000001));
    const times: number[] = [];
    for (let i = -reach; i <= reach; i++) {
      const position = target + i / fps;
      if (position >= 0 && position < duration) times.push(start + position);
    }
    const read = frameReader(width, height);
    const frames: Uint8Array[] = [];
    let index = 0;
    const sink = new api.VideoSampleSink(track);
    for await (const sample of sink.samplesAtTimestamps(times)) {
      try {
        signal.throwIfAborted();
        if (!sample) continue;
        if (sample.timestamp <= start + target) index = frames.length;
        frames.push(read(sample));
      } finally { sample?.close(); }
    }
    if (!frames.length) throw new Error("无法读取视频帧");
    return { width, height, fps, frames, index };
  } finally { input.dispose(); }
}

function cueTime(time: number) {
  const ms = Math.max(0, Math.round(time * 1000));
  return [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
    .map(n => String(n).padStart(2, "0")).join(":") + "." + String(ms % 1000).padStart(3, "0");
}

async function subtitles(video: Video, region: PercentRect, run: Run, signal: AbortSignal, progress: Progress) {
  const { api, track, width, height, duration, start } = video;
  const sink = new api.VideoSampleSink(track);
  const read = frameReader(width, height);
  const total = Math.ceil(duration * 4);
  function* times() { for (let i = 0; i < total; i++) yield start + i / 4; }
  const cues: string[] = [];
  let previous = "", from = start, count = 0;
  function change(text: string, time: number) {
    if (previous === text) return;
    if (previous) {
      const escaped = previous.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
      cues.push(`${cueTime(from)} --> ${cueTime(time)}\n${escaped}\n\n`);
    }
    previous = text;
    from = time;
  }
  for await (const sample of sink.samplesAtTimestamps(times())) {
    try {
      signal.throwIfAborted();
      const text = sample ? await recognizeSubtitles(read(sample), width, height, region, run, signal) : "";
      change(text, start + count / 4);
      progress(++count, total);
    } finally { sample?.close(); }
  }
  change("", start + duration);
  if (!cues.length) throw new Error("选区内没有识别到字幕，请选择清晰且包含字幕的区域");
  return new Blob(["WEBVTT\n\n", ...cues], { type: "text/vtt" });
}

async function upscale(frame: Uint8Array, width: number, height: number, scale: number, run: Run, signal: AbortSignal) {
  const output = new Uint8Array(width * height * scale * scale * 3);
  const infer = (input: Float32Array) => predictUpscaleTile(input, run, signal);
  for await (const tile of upscaleTiles(frame, width, height, { channels: 3, scale, signal, infer })) {
    const stride = tile.width * 3;
    for (let y = 0; y < tile.height; y++) {
      output.set(tile.rgb.subarray(y * stride, (y + 1) * stride), 3 * ((tile.y + y) * width * scale + tile.x));
    }
  }
  return output;
}

export function rgba(frame: Uint8Array, area: number) {
  if (frame.length === area * 4) return frame;
  const color = frame.length === area * 3;
  if (!color && frame.length !== area) throw new Error("模型输出与视频画面尺寸不符");
  const pixels = new Uint8Array(area * 4);
  for (let i = 0, j = 0; i < area; i++) {
    pixels[j++] = frame[color ? i * 3 : i]!;
    pixels[j++] = frame[color ? i * 3 + 1 : i]!;
    pixels[j++] = frame[color ? i * 3 + 2 : i]!;
    pixels[j++] = 255;
  }
  return pixels;
}

type Transform = Exclude<z.infer<typeof videoOptions>, { operation: "readSubtitles" }>;
type Timing = { timestamp: number; duration: number };

async function* transformFrames(video: Video, settings: Transform, run: Run, signal: AbortSignal, progress: Progress) {
  const { width, height, fps, start, duration, api, track } = video;
  const read = frameReader(width, height);
  const transform = settings.operation === "trackTarget" ? createTargetTracker(width, height, settings, run, signal)
    : settings.operation === "eraseObject" ? createObjectEraser(width, height, settings, run, signal)
    : settings.operation === "reframe" || settings.operation === "blurBackground" ? createSubjectProcessor(width, height, settings, run, signal)
    : settings.operation === "upscale" ? (frame: Uint8Array) => upscale(frame, width, height, settings.scale, run, signal)
    : settings.operation === "portraitMatting" ? createPortraitMatting(width, height, settings.outputMode, run, signal) : undefined;
  const interpolate = (a: Uint8Array, b: Uint8Array) => interpolateFramePair(a, b, width, height, run, signal);
  const restorer = settings.operation === "restoreSubtitles" ? createSubtitleRestorer(width, height, settings, fps, run, signal) : undefined;
  // 字幕修补要读到后续画面才能输出。队列只保存还未输出的帧时间，不额外保存图像。
  const pending: Timing[] = [];
  function* restored(frames: Uint8Array[]) {
    for (const pixels of frames) yield { ...pending.shift()!, pixels };
  }
  let previous: (Timing & { pixels: Uint8Array }) | undefined;
  let damaged: Timing | undefined, repaired = false, count = 0;
  const sink = new api.VideoSampleSink(track);
  for await (const sample of sink.samples()) {
    const { timestamp } = sample;
    const span = sample.duration || 1 / fps;
    let pixels: Uint8Array;
    try {
      signal.throwIfAborted();
      pixels = read(sample);
    } finally { sample.close(); }
    const current = { pixels, timestamp, duration: span };
    if (restorer) {
      pending.push({ timestamp, duration: span });
      yield* restored(await restorer.push(pixels));
    } else if (transform) {
      yield { ...current, pixels: await transform(pixels) };
    } else if (settings.operation === "repairBadFrame") {
      if (damaged && previous) {
        yield { ...damaged, pixels: await interpolate(previous.pixels, pixels) };
        damaged = undefined;
        repaired = true;
      }
      if (!repaired && timestamp - start + span > settings.time + 0.000001) {
        if (!previous) throw new Error("请选取前后都有好帧的中间画面");
        damaged = { timestamp, duration: span };
      } else {
        previous = current;
        yield current;
      }
    } else if (settings.operation === "interpolate") {
      if (previous) {
        const step = (timestamp - previous.timestamp) / settings.factor;
        const middle = await interpolate(previous.pixels, pixels);
        yield { ...previous, duration: step };
        if (settings.factor === 4) yield { pixels: await interpolate(previous.pixels, middle), timestamp: previous.timestamp + step, duration: step };
        yield { pixels: middle, timestamp: (previous.timestamp + timestamp) / 2, duration: step };
        if (settings.factor === 4) yield { pixels: await interpolate(middle, pixels), timestamp: timestamp - step, duration: step };
      }
      previous = current;
    }
    count++;
    progress(Math.min(timestamp - start + span, duration), duration);
  }
  if (!count) throw new Error("没有可处理的视频帧");
  if (restorer) {
    yield* restored(await restorer.flush());
    if (!restorer.repaired) throw new Error("选区内没有找到可擦除的字幕，请调整选区后重试");
  }
  if (settings.operation === "repairBadFrame" && !repaired) throw new Error("所选画面缺少相邻好帧，请选取片段中间的一帧");
  if (settings.operation === "interpolate" && previous) {
    if (count < 2) throw new Error("视频至少需要两帧才能补帧");
    const step = previous.duration / settings.factor;
    for (let i = 0; i < settings.factor; i++) yield { pixels: previous.pixels, timestamp: previous.timestamp + i * step, duration: step };
  }
}

export async function processVideo(file: File, options: unknown, model: LocalModelClient, signal: AbortSignal, progress: Progress): Promise<Blob> {
  const settings = videoOptions.parse(options);
  signal.throwIfAborted();
  const video = await openVideo(file);
  const { api, input, width, height } = video;
  try {
    signal.throwIfAborted();
    const scale = settings.operation === "upscale" ? settings.scale : 1;
    if (!fitsVideoModelSize(width, height, scale)) throw new Error("视频尺寸过大，请降低倍率或裁剪原片");
    if (settings.operation === "readSubtitles") return await subtitles(video, settings, model.run, signal, progress);
    if (settings.operation === "restoreSubtitles") subtitleWindow(video);
    const mode = settings.operation === "portraitMatting" ? settings.outputMode : undefined;
    const transparent = mode === "transparent";
    const size = settings.operation === "reframe" ? getSubjectFrameSize(width, height, settings.aspect) : { width: width * scale, height: height * scale };
    const codec = await api.getFirstEncodableVideoCodec(transparent ? ["vp9"] : ["avc", "vp9"], size);
    if (!codec) throw new Error("当前浏览器不支持此视频的编码格式或尺寸");
    const target = new api.BufferTarget();
    const output = new api.Output({ target, format: transparent ? new api.WebMOutputFormat() : new api.Mp4OutputFormat() });
    const encoder = new api.VideoSampleSource({ codec, quality: api.QUALITY_HIGH, alpha: transparent ? "keep" : "discard" });
    output.addVideoTrack(encoder, { canBeTransparent: transparent });
    const track = mode !== "mask" && await input.getPrimaryAudioTrack();
    const offset = Math.max(0, track ? Math.min(video.start, await track.getFirstTimestamp()) : video.start);
    const audio = track ? await api.Conversion.init({
      input, output, composable: true, tracks: "primary", video: { discard: true }, trim: { start: offset }, showWarnings: false,
    }) : undefined;
    if (audio && !audio.isValid) throw new Error("当前浏览器不支持此音轨的编解码");
    try {
      await output.start();
      for await (const frame of transformFrames(video, settings, model.run, signal, progress)) {
        signal.throwIfAborted();
        const timestamp = frame.timestamp - offset;
        const sample = new api.VideoSample(rgba(frame.pixels, size.width * size.height), {
          format: "RGBA", codedWidth: size.width, codedHeight: size.height, timestamp, duration: frame.duration,
        });
        try { await encoder.add(sample); }
        finally { sample.close(); }
        await audio?.execute({ until: timestamp + frame.duration, pauseSignal: signal });
      }
      encoder.close();
      await audio?.execute({ pauseSignal: signal });
      signal.throwIfAborted();
      await output.finalize();
    } catch (cause) {
      await audio?.cancel();
      await output.cancel();
      throw cause;
    }
    if (!target.buffer?.byteLength) throw new Error("未生成视频");
    return new Blob([target.buffer], { type: transparent ? "video/webm" : "video/mp4" });
  } finally { input.dispose(); }
}
