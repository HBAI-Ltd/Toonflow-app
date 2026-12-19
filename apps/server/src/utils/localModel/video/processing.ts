import { execFile, spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import type { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { constants, copyFile, createReadStream, lstat, mkdtemp, rm, writeFile } from "@toonflow/file";
import { mediaInputOptions, type FfprobeData } from "@toonflow/ffmpeg";
import { interpolateFramePair } from "@toonflow/node-video/rifeFrames";
import { fitsVideoModelSize, videoModelFrameRateLimit } from "@toonflow/node-video/videoProcessing";
import type { PercentRect } from "@toonflow/node-video/videoTextDetection";
import { createSubtitleRestorer, restoreSubtitleWindow, subtitleReach } from "@toonflow/node-video/subtitleRepair";
import { recognizeSubtitles } from "@toonflow/node-video/videoRecognition";
import { createTargetTracker } from "@toonflow/node-video/videoTracking";
import { createObjectEraser } from "@toonflow/node-video/objectErase";
import { createSubjectProcessor, getSubjectFrameSize } from "@toonflow/node-video/videoSubject";
import { createPortraitMatting } from "@toonflow/node-video/portraitMatting";
import { fitsUpscaleSize, predictUpscaleTile, upscaleTiles } from "@toonflow/node-image/upscaleTiles";
import type { VideoModelOptions } from "@/routes/localModels/processVideo";
import { mediaEnvironment, prepareWorkspaceFfmpeg } from "@/utils/ffmpeg";
import { runLocalModel } from "@/utils/localModel/inference";
import { requireMediaModelAccess } from "@/utils/localModel/access";
import { lockWorkspaceFiles, resolveWorkspacePath } from "@/utils/workspace/files";
import { isEnabled } from "@/utils/multiTenant/mode";

const fileLimit = 100 * 1024 * 1024;
const frameLimit = 18000;
const resultPath = /^assets\/[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}\/(?:interpolated\.mp4|result\.(?:mp4|webm|vtt))$/i;

function ratio(value: string | undefined, separator: string) {
  const [top = 0, bottom = 1] = String(value ?? "").split(separator).map(Number);
  return Number.isSafeInteger(top) && top > 0 && Number.isSafeInteger(bottom) && bottom > 0 ? [top, bottom] : undefined;
}

async function probeSource(ffprobe: string, source: string, signal: AbortSignal) {
  // 同一输入的探测、解码、音轨复用都使用相同限制，MOV 文件不允许引用其他媒体。
  const restricted = isEnabled();
  const header = await buffer(createReadStream(source, { start: 0, end: 11, signal }));
  const input = mediaInputOptions(header, "video");
  if (restricted) input.push("-threads", "2");
  // 单机继续接受裸码流，MOV 必须沿用固定的解封装器和外部引用限制。
  else if (!input.includes("-f")) input[input.indexOf("-format_whitelist") + 1] += ",mpegvideo,h264,hevc,obu,yuv4mpegpipe";
  const { stdout } = await promisify(execFile)(ffprobe, ["-v", "error", ...input, "-show_entries",
    "stream=index,codec_type,codec_name,avg_frame_rate,r_frame_rate,width,height,duration,nb_frames,start_time,sample_aspect_ratio:stream_disposition=attached_pic:stream_side_data=rotation:stream_tags=rotate:format=start_time,duration",
    "-of", "json", "-i", source], { encoding: "utf8", signal, windowsHide: true, killSignal: "SIGKILL", maxBuffer: 4 * 1024 * 1024,
      env: restricted ? mediaEnvironment() : process.env }).catch(cause => {
    signal.throwIfAborted();
    if (!restricted || typeof cause.code !== "number") throw cause;
    throw Object.assign(new Error("无法读取视频，请检查文件格式和内容"), { status: 422, cause });
  });
  const { streams, format } = JSON.parse(stdout) as FfprobeData;
  const video = streams.find(stream => stream.codec_type === "video" && !stream.disposition?.attached_pic);
  if (!video) throw new Error("请提供包含视频画面的文件");
  const rotation = Number(video.side_data_list?.find((entry: { rotation?: number }) => entry.rotation !== undefined)?.rotation ?? video.tags?.rotate ?? 0);
  const swapped = Math.abs(rotation % 180) === 90;
  const width = Number(swapped ? video.height : video.width), height = Number(swapped ? video.width : video.height);
  const offset = Number(video.start_time ?? format.start_time ?? 0) - Number(format.start_time ?? 0);
  const rate = ratio(video.avg_frame_rate, "/") ?? ratio(video.r_frame_rate, "/");
  if (!rate || !Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0
    || width * height * 3 > fileLimit || !Number.isFinite(offset)) throw new Error("无法取得视频帧率或画面尺寸");
  if (restricted && (!fitsVideoModelSize(width, height) || rate[0] / rate[1] > videoModelFrameRateLimit)) {
    throw new Error("视频尺寸或帧率过高，请缩小画面或降低帧率后重试");
  }
  const aspect = ratio(video.sample_aspect_ratio, ":") ?? [1, 1];
  const estimatedFrames = Number(video.nb_frames) || Math.round((Number(video.duration) || Number(format.duration)) * rate[0] / rate[1]);
  const copyAudio = streams.filter(stream => stream.codec_type === "audio").every(stream => ["aac", "mp3", "alac", "ac3", "eac3"].includes(stream.codec_name ?? ""));
  return { input, restricted, width, height, offset, index: video.index, rate, sar: swapped ? aspect.reverse().join("/") : aspect.join("/"),
    estimatedFrames: Number.isSafeInteger(estimatedFrames) && estimatedFrames > 0 ? estimatedFrames : 0, copyAudio };
}

function startFfmpeg(executable: string, args: string[], signal: AbortSignal) {
  const child = spawn(executable, ["-hide_banner", "-loglevel", "error", "-nostdin", ...(isEnabled() ? ["-filter_threads", "2"] : []), ...args], {
    stdio: "pipe", signal, killSignal: "SIGKILL", windowsHide: true, env: isEnabled() ? mediaEnvironment() : process.env,
  });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr = (stderr + chunk).slice(-4096); });
  const finished = new Promise<void>((resolve, reject) => {
    let failure: Error | undefined;
    child.once("error", error => { failure = error; });
    child.once("close", code => {
      if (signal.aborted) reject(signal.reason);
      else if (isEnabled() && (failure || code !== 0)) reject(Object.assign(new Error("视频处理失败，请检查文件格式和模型运行环境"), { status: 422 }));
      else if (failure || code !== 0) reject(failure ?? new Error(stderr.trim() || "FFmpeg 执行失败"));
      else resolve();
    });
  });
  return { child, finished };
}

async function* readFrames(stream: Readable, size: number, limit = Infinity) {
  let frame = Buffer.allocUnsafe(size), filled = 0;
  for await (const chunk of stream) {
    const bytes = chunk as Buffer;
    for (let offset = 0; offset < bytes.length;) {
      const count = Math.min(bytes.length - offset, size - filled);
      bytes.copy(frame, filled, offset, offset + count);
      offset += count;
      filled += count;
      if (filled === size) {
        if (--limit < 0) throw new Error("视频帧数超过处理上限，请先截取片段");
        yield frame;
        frame = Buffer.allocUnsafe(size);
        filled = 0;
      }
    }
  }
  if (filled) throw new Error("解码的视频帧尺寸无效");
}

async function upscaleFrame(frame: Uint8Array, width: number, height: number, scale: number, signal: AbortSignal, progress: (fraction: number) => void) {
  const stride = width * scale * 3;
  const result = Buffer.allocUnsafe(stride * height * scale);
  const infer = (input: Float32Array) => predictUpscaleTile(input, runLocalModel, signal);
  for await (const tile of upscaleTiles(frame, width, height, { channels: 3, scale, signal, infer })) {
    const length = tile.width * 3;
    for (let y = 0; y < tile.height; y++) result.set(tile.rgb.subarray(y * length, (y + 1) * length), (tile.y + y) * stride + tile.x * 3);
    progress(tile.completed / tile.total);
  }
  return result;
}

// 从 time 起逐帧读取最多 count 帧，片尾不足时返回实际读到的帧。
async function readVideoFrames(ffmpeg: string, source: string, media: Awaited<ReturnType<typeof probeSource>>, time: number, count: number, signal: AbortSignal) {
  const stop = new AbortController(), lifetime = AbortSignal.any([signal, stop.signal]);
  // 单帧预览与播放器一致，取覆盖指定时刻的画面，避免在两帧之间跳到下一帧。
  const single = count === 1;
  const filter = single ? `setpts=PTS-${time.toFixed(6)}/TB,fps=1:start_time=0:round=up:eof_action=pass,` : "";
  const decoder = startFfmpeg(ffmpeg, [...media.input, "-ss", Math.max(0, time - 0.000001).toFixed(6),
    ...(single ? ["-noaccurate_seek", "-copyts", "-start_at_zero"] : []), "-i", source,
    "-map", `0:${media.index}`, "-frames:v", String(count), "-an", "-sn", "-vf", `${filter}scale=${media.width}:${media.height}`,
    "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"], lifetime);
  decoder.child.stdin.end();
  const frames: Buffer[] = [];
  const work = (async () => { for await (const frame of readFrames(decoder.child.stdout, media.width * media.height * 3, count)) frames.push(frame); })();
  try { await Promise.all([decoder.finished, work]); }
  finally { stop.abort(); await Promise.allSettled([decoder.finished, work]); }
  if (!frames.length) throw new Error("无法读取视频帧");
  return frames;
}

function checkSubtitleWindow(media: Awaited<ReturnType<typeof probeSource>>) {
  // 擦除字幕需在内存保留约一秒的连续 RGB 帧，先限制这部分缓存再启动解码器。
  const reach = subtitleReach(media.rate[0] / media.rate[1]);
  if (media.restricted && media.width * media.height * 3 * (2 * reach + 1) > 256 * 1024 * 1024) {
    throw new Error("字幕处理需要缓存的画面过大，请降低视频分辨率或帧率");
  }
  return reach;
}

export async function previewSourceFrame(root: string, source: string, time: number, signal: AbortSignal) {
  const png = await previewVideoFrame(root, source, time, undefined, signal);
  if (!png) throw new Error("无法读取视频帧");
  return png;
}

export function previewSubtitleFrame(root: string, source: string, time: number, area: PercentRect, signal: AbortSignal) {
  return previewVideoFrame(root, source, time, area, signal);
}

async function previewVideoFrame(root: string, source: string, time: number, area: PercentRect | undefined, signal: AbortSignal) {
  requireMediaModelAccess();
  const input = await resolveWorkspacePath(root, source);
  const release = lockWorkspaceFiles([input.path]);
  try {
    if (!(await lstat(input.path)).isFile()) throw new Error("来源必须是当前工作区内的普通文件");
    const tools = await prepareWorkspaceFfmpeg(signal);
    const media = await probeSource(tools.ffprobe, input.path, signal);
    // 判断文字是否静止需要前后各 reach 帧，所以从目标帧之前开始读。
    const step = media.rate[1]! / media.rate[0]!, reach = area ? checkSubtitleWindow(media) : 0, start = Math.max(0, time - reach * step);
    const frames = await readVideoFrames(tools.ffmpeg, input.path, media, start, 2 * reach + 1, signal);
    const index = Math.min(frames.length - 1, Math.round((time - start) / step)), frame = frames[index]!;
    const rgb = area ? await restoreSubtitleWindow(frames, index, media.width, media.height, area, 1 / step, runLocalModel, signal) : frame;
    signal.throwIfAborted();
    requireMediaModelAccess();
    if (area && rgb === frame) return;
    const rgba = new Uint8Array(media.width * media.height * 4);
    for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
      rgba[j] = rgb[i]!;
      rgba[j + 1] = rgb[i + 1]!;
      rgba[j + 2] = rgb[i + 2]!;
      rgba[j + 3] = 255;
    }
    const { PhotonImage } = await import("@silvia-odwyer/photon-node");
    const image = new PhotonImage(rgba, media.width, media.height);
    try { return image.get_bytes(); } finally { image.free(); }
  } finally { release(); }
}

function cueTime(seconds: number) {
  const ms = Math.max(0, Math.round(seconds * 1000));
  return [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
    .map(value => String(value).padStart(2, "0")).join(":") + "." + String(ms % 1000).padStart(3, "0");
}

function subtitleKey(text: string) {
  // 仅比较时忽略排版和行尾标点。只在点分缩写内纠正重复字母，保留普通单词和数字的变化。
  return text.normalize("NFKC").toLowerCase().replace(/\b([a-z])\.([a-z])\2(?=\.)/g, "$1.$2")
    .replace(/[,。.]+$/gm, "").replace(/\s+/g, "") || text;
}

async function writeSubtitles(ffmpeg: string, source: string, staged: string, media: Awaited<ReturnType<typeof probeSource>>,
  options: Extract<VideoModelOptions, { operation: "readSubtitles" }>, onProgress: (done: number, total: number) => void, signal: AbortSignal) {
  const stop = new AbortController(), lifetime = AbortSignal.any([signal, stop.signal]);
  const decoder = startFfmpeg(ffmpeg, [...media.input, "-i", source, "-map", `0:${media.index}`, "-an", "-sn", "-dn", "-vf", `setpts=PTS-STARTPTS,fps=4,scale=${media.width}:${media.height}`,
    "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"], lifetime);
  decoder.child.stdin.end();
  const cues: string[] = [];
  let text = "", key = "", start = 0, samples = 0, bytes = 0;
  const variants = new Map<string, number>();
  const duration = media.estimatedFrames * media.rate[1] / media.rate[0];
  function change(next: string, time: number) {
    const nextKey = subtitleKey(next);
    if (nextKey === key) {
      if (!next) return;
      const count = (variants.get(next) ?? 0) + 1;
      variants.set(next, count);
      // 同一句优先选没有被切碎的整行，同样行数采用出现次数最多的写法。
      const lines = next.split("\n").length, current = text.split("\n").length;
      if (lines < current || (lines === current && count > variants.get(text)!)) text = next;
      return;
    }
    // 解码时 PTS 从首张画面重新计时，写回字幕时还原视频轨相对文件起点的偏移。
    if (text && time > start && time + media.offset > 0) {
      const cue = cueTime(start + media.offset) + " --> " + cueTime(time + media.offset) + "\n" + text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      bytes += Buffer.byteLength(cue) + 2;
      if (media.restricted && bytes > fileLimit) throw new Error("字幕超过 100 MB，请先截取片段");
      cues.push(cue);
    }
    variants.clear();
    if (next) variants.set(next, 1);
    text = next; key = nextKey; start = time;
  }
  async function collect() {
    for await (const frame of readFrames(decoder.child.stdout, media.width * media.height * 3, media.restricted ? frameLimit : Infinity)) {
      lifetime.throwIfAborted();
      const value = await recognizeSubtitles(frame, media.width, media.height, options, runLocalModel, lifetime);
      change(value, samples / 4);
      onProgress(++samples, Math.max(1, samples, Math.ceil(duration * 4)));
    }
    change("", duration > 0 ? Math.min(samples / 4, duration) : samples / 4);
  }
  const work = collect();
  try {
    await Promise.all([decoder.finished, work]);
    if (!cues.length) throw new Error("选区内没有识别到字幕，请选择清晰且包含字幕的区域");
    await writeFile(staged, "WEBVTT\n\n" + cues.join("\n\n") + "\n", { flag: "wx", signal: lifetime });
  } finally { stop.abort(); await Promise.allSettled([decoder.finished, work]); }
}

async function processVideo(ffmpeg: string, source: string, temporary: string, media: Awaited<ReturnType<typeof probeSource>>, options: VideoModelOptions,
  onProgress: (completed: number, total: number) => void, signal: AbortSignal) {
  const stop = new AbortController();
  const lifetime = AbortSignal.any([signal, stop.signal]);
  const tasks: Promise<void>[] = [];
  const { width, height, rate } = media;
  if (options.operation === "restoreSubtitles") checkSubtitleWindow(media);
  const tracker = options.operation === "trackTarget" ? createTargetTracker(width, height, options, runLocalModel, lifetime)
    : options.operation === "eraseObject" ? createObjectEraser(width, height, options, runLocalModel, lifetime) : undefined;
  const restorer = options.operation === "restoreSubtitles"
    ? createSubtitleRestorer(width, height, options, rate[0]! / rate[1]!, runLocalModel, lifetime) : undefined;
  const badFrame = options.operation === "repairBadFrame" ? Math.floor(options.time * rate[0]! / rate[1]! + 1e-5) : -1;
  if (badFrame === 0) throw new Error("请选取前后都有好帧的中间画面");
  const factor = options.operation === "interpolate" ? options.factor : 1;
  const scale = options.operation === "upscale" ? options.scale : 1;
  if (options.operation === "upscale" && !fitsUpscaleSize(width, height, scale)) throw new Error("输出尺寸超过上限，请降低倍率或裁剪原图");
  const output = options.operation === "reframe" ? getSubjectFrameSize(width, height, options.aspect) : { width: width * scale, height: height * scale };
  if (media.restricted && !fitsVideoModelSize(width, height, scale)) {
    throw new Error("输出尺寸超过上限，请降低倍率或裁剪原片");
  }
  const processSubject = options.operation === "reframe" || options.operation === "blurBackground"
    ? createSubjectProcessor(width, height, options, runLocalModel, lifetime) : undefined;
  const matting = options.operation === "portraitMatting" ? options.outputMode : undefined;
  const matteFrame = matting ? createPortraitMatting(width, height, matting, runLocalModel, lifetime) : undefined;
  try {
    const decoder = startFfmpeg(ffmpeg, [...media.input, "-i", source, "-map", `0:${media.index}`, "-an", "-sn", "-dn",
      "-vf", `setpts=PTS-STARTPTS,fps=${rate.join("/")}:eof_action=pass,scale=${width}:${height}`, "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"], lifetime);
    tasks.push(decoder.finished);
    decoder.child.stdin.end();
    const transparent = matting === "transparent";
    const videoEncoding = transparent
      ? ["-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-b:v", "0", "-crf", "22", "-deadline", "good", "-cpu-used", "4", "-row-mt", "1", "-auto-alt-ref", "0"]
      : ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", "-preset", "fast", "-movflags", "+faststart"];
    const audioEncoding = matting === "mask" ? ["-an"] : ["-map", "1:a?", ...(transparent ? ["-c:a", "libopus", "-b:a", "128k"] : media.copyAudio ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "192k"])];
    const encoder = startFfmpeg(ffmpeg, ["-f", "rawvideo", "-pix_fmt", transparent ? "rgba" : matting ? "gray" : "rgb24", "-video_size", `${output.width}x${output.height}`,
      "-framerate", `${factor * rate[0]}/${rate[1]}`, "-itsoffset", String(media.offset), "-i", "pipe:0", ...media.input, "-i", source,
      "-map", "0:v:0", ...audioEncoding, "-vf", `pad=ceil(iw/2)*2:ceil(ih/2)*2:color=black@0,setsar=${media.sar}`, "-fps_mode", "passthrough",
      ...videoEncoding, ...(media.restricted ? ["-threads", "2", "-fs", String(fileLimit + 1),
        ...(transparent ? ["-lag-in-frames", "0"] : ["-tune", "zerolatency"])] : []), "-n", temporary], lifetime);
    tasks.push(encoder.finished);
    encoder.child.stdout.resume();
    async function* transformFrames() {
      let previous: Buffer | undefined, completed = 0, repaired = false;
      for await (const current of readFrames(decoder.child.stdout, width * height * 3, media.restricted ? frameLimit : Infinity)) {
        lifetime.throwIfAborted();
        const total = media.estimatedFrames ? Math.max(media.estimatedFrames, completed + 1) : 0;
        if (restorer) {
          yield* await restorer.push(current);
        } else if (tracker) {
          yield await tracker(current);
        } else if (options.operation === "repairBadFrame") {
          if (completed !== badFrame) {
            if (completed === badFrame + 1 && previous) {
              yield await interpolateFramePair(previous, current, width, height, runLocalModel, lifetime);
              repaired = true;
            }
            yield current;
            if (completed === badFrame - 1) previous = current;
          }
        } else if (options.operation === "upscale") {
          yield await upscaleFrame(current, width, height, scale, lifetime, fraction => onProgress(completed + fraction, total));
        } else if (matteFrame) {
          yield await matteFrame(current);
        } else if (processSubject) {
          yield await processSubject(current);
        } else if (previous) {
          yield previous;
          const middle = await interpolateFramePair(previous, current, width, height, runLocalModel, lifetime);
          if (factor === 4) yield await interpolateFramePair(previous, middle, width, height, runLocalModel, lifetime);
          yield middle;
          if (factor === 4) yield await interpolateFramePair(middle, current, width, height, runLocalModel, lifetime);
        }
        if (options.operation === "interpolate") previous = current;
        completed++;
        onProgress(completed, total);
      }
      if (!completed) throw new Error("没有可处理的视频帧");
      if (restorer) yield* await restorer.flush();
      if (restorer && !restorer.repaired) throw new Error("选区内没有找到可擦除的字幕，请调整选区后重试");
      if (options.operation === "repairBadFrame" && !repaired) throw new Error("所选画面缺少相邻好帧，请选取片段中间的一帧");
      if (previous && options.operation === "interpolate") {
        if (completed < 2) throw new Error("视频至少需要两帧才能补帧");
        for (let i = 0; i < factor; i++) yield previous;
      }
    }
    tasks.push(pipeline(transformFrames(), encoder.child.stdin, { signal: lifetime }));
    await Promise.all(tasks);
  } finally {
    stop.abort();
    await Promise.allSettled(tasks);
  }
}

export async function processWorkspaceVideo(root: string, source: string, output: string, options: VideoModelOptions,
  onProgress: (completed: number, total: number) => void, signal: AbortSignal) {
  requireMediaModelAccess();
  signal.throwIfAborted();
  const transparent = options.operation === "portraitMatting" && options.outputMode === "transparent";
  const subtitles = options.operation === "readSubtitles";
  if (!resultPath.test(output) || transparent !== output.endsWith(".webm") || subtitles !== output.endsWith(".vtt")) throw Object.assign(new Error("文件路径无效"), { status: 400 });
  const [input, target] = await Promise.all([resolveWorkspacePath(root, source), resolveWorkspacePath(root, output)]);
  if (relative(join(root, output), target.path)) throw Object.assign(new Error("不能通过符号链接操作文件"), { status: 403 });
  const release = lockWorkspaceFiles([input.path, target.path]);
  let temporary: string | undefined;
  try {
    if (!(await lstat(input.path)).isFile()) throw Object.assign(new Error("来源必须是当前工作区内的普通文件"), { status: 400 });
    const existing = await lstat(target.path).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
    if (existing) throw Object.assign(new Error("已存在同名文件或目录"), { status: 409, code: "EEXIST" });
    const tools = await prepareWorkspaceFfmpeg(signal);
    const media = await probeSource(tools.ffprobe, input.path, signal);
    signal.throwIfAborted();
    temporary = await mkdtemp(join(tmpdir(), "toonflowVideo"));
    const staged = join(temporary, subtitles ? "result.vtt" : transparent ? "result.webm" : "result.mp4");
    if (options.operation === "readSubtitles") await writeSubtitles(tools.ffmpeg, input.path, staged, media, options, onProgress, signal);
    else await processVideo(tools.ffmpeg, input.path, staged, media, options, onProgress, signal);
    // FFmpeg 达到 -fs 也可能正常退出，不能提交被截断的结果。
    if (media.restricted && (await lstat(staged)).size > fileLimit) throw new Error("处理结果超过 100 MB，请先截取片段");
    if ((await resolveWorkspacePath(root, output)).path !== target.path) throw Object.assign(new Error("文件路径无效"), { status: 403 });
    requireMediaModelAccess();
    signal.throwIfAborted();
    // 编码完成后独占复制成片，可跨卷发布。提交开始后不再取消复制。
    await copyFile(staged, target.path, constants.COPYFILE_EXCL);
  } finally {
    release();
    if (temporary) await rm(temporary, { recursive: true, force: true }).catch(error => console.warn("FFmpeg 临时目录清理失败", error));
  }
}
