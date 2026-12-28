import { lstat, mkdtemp, readFile, realpath, rm, writeFile } from "@toonflow/file";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { FfprobeData } from "./types";
import { videoRangeFrames, videoTiming, videoTrimFilters } from "./videoTrim";

type VideoEdit = { action: "extractAudio" | "separate" } | { action: "trim"; start: number; end: number };
type VideoResult = { width: number; height: number; duration?: number; audio?: Buffer; video?: Buffer };
const sizeLimit = 100 * 1024 * 1024;
const movOptions = ["-f", "mov", "-format_whitelist", "mov", "-enable_drefs", "0", "-use_absolute_path", "0"];
const inputLimits = ["-protocol_whitelist", "file", "-max_streams", "32"];
const videoLimits = [...inputLimits, "-max_pixels", "33554432"];
const videoFormats = "matroska,webm,avi,flv,asf,mpeg,mpegts,ogg,mxf,dv,rm,nut,ivf";
const audioFormats = "wav,aiff,mp3,aac,flac,amr,ape,wv,tta,au,caf";
const imageFormats = "tiff_pipe,png_pipe,jpeg_pipe,jpegls_pipe,jpegxl_pipe,webp_pipe,bmp_pipe,gif,apng,ico";
const previewFormats = {
  video: videoFormats,
  // 音画同步编辑器从同一视频分别请求画面和音轨。
  audio: `${videoFormats},${audioFormats}`,
  image: imageFormats,
  media: `${videoFormats},${audioFormats},${imageFormats}`,
};

// 探测、转码和兼容预览只允许自包含媒体。MOV 另禁外部轨道引用。
export function mediaInputOptions(content: Buffer, kind: boolean | keyof typeof previewFormats) {
  const limits = kind === false ? inputLimits : videoLimits;
  const box = content.toString("latin1", 4, 8);
  if (["ftyp", "moov", "mdat", "wide", "free", "skip", "pnot"].includes(box)) {
    if (kind === "image" && (box !== "ftyp" || !/^(avif|avis|heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(content.toString("latin1", 8, 12)))) {
      fail("无法生成兼容预览，图片格式不受支持");
    }
    return [...limits, ...movOptions];
  }
  const formats = kind === true ? videoFormats : kind === false
    ? `matroska,webm,avi,asf,mpeg,mpegts,ogg,${audioFormats},${imageFormats}` : previewFormats[kind];
  return [...limits, "-format_whitelist", formats];
}

// 生成文件的封装由处理器决定。强制图片使用单文件解码器，避免按文件名展开序列。
export function mediaOutputOptions(file: string) {
  if (file.endsWith(".mp4")) return [...videoLimits, ...movOptions];
  const format = file.endsWith(".jpg") ? "jpeg_pipe" : file.endsWith(".png") ? "png_pipe"
    : file.endsWith(".mp3") ? "mp3" : file.endsWith(".wav") ? "wav" : file.endsWith(".ass") ? "ass" : "webvtt";
  return [...videoLimits, "-f", format, "-format_whitelist", format];
}

function fail(message: string, status = 422): never {
  throw Object.assign(new Error(message), { status });
}

async function stageSource(source: string, directory: string, signal: AbortSignal) {
  const info = await lstat(source);
  if (!info.isFile() || !info.size) fail("视频来源必须是非空的普通文件", 400);
  if (info.size > sizeLimit) fail("视频大小不能超过 100 MB", 413);
  const content = await readFile(source, { signal });
  if (content.length !== info.size) fail("视频已变化，请重新处理", 409);
  await writeFile(join(directory, "source"), content, { flag: "wx", mode: 0o600, signal });
  return mediaInputOptions(content, true);
}

export async function editVideo(paths: { ffmpeg: string; ffprobe: string }, source: string, options: VideoEdit, signal: AbortSignal): Promise<VideoResult> {
  signal.throwIfAborted();
  const root = await realpath(tmpdir());
  const directory = await mkdtemp(join(root, "toonflowVideo"));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== "FFREPORT"));

  async function run(executable: string, args: string[]) {
    signal.throwIfAborted();
    const child = Bun.spawn([executable, "-v", "error", ...args], {
      cwd: directory, stdin: "ignore", stdout: "pipe", stderr: "ignore", windowsHide: true, signal, env,
    });
    const [text, code] = await Promise.all([child.stdout.text(), child.exited]).finally(() => child.exited);
    signal.throwIfAborted();
    if (code !== 0) fail("无法处理视频，请检查文件格式和编码是否受支持");
    return text;
  }

  async function probe(file: string, input: string[]) {
    const text = await run(paths.ffprobe, [...input, "-show_entries",
      "stream=codec_type,codec_name,width,height,duration,start_time,avg_frame_rate,r_frame_rate,nb_frames:stream_disposition=attached_pic:format=start_time,duration", "-of", "json", "-i", file]);
    const media = JSON.parse(text) as FfprobeData;
    const { streams, format } = media;
    const video = streams.find(stream => stream.codec_type === "video" && !stream.disposition?.attached_pic);
    const audio = streams.find(stream => stream.codec_type === "audio");
    if (file === "video.mp4" && options.action === "trim" && !video) fail("当前选区没有视频帧，请扩大截取范围", 400);
    const duration = Number(format.duration ?? video?.duration ?? audio?.duration);
    if (!Number.isFinite(duration) || duration <= 0) fail("无法读取有效的媒体时长");
    return { video, audio, duration, timing: videoTiming(media) };
  }

  async function result(file: "audio.mp3" | "video.mp4") {
    const path = join(directory, file);
    const info = await lstat(path);
    if (!info.isFile() || !info.size) fail("生成的媒体文件为空");
    // 达到 -fs 时 FFmpeg 仍可能以成功退出。比上限多给一个字节，避免接受截断的文件。
    if (info.size > sizeLimit) fail("处理后的文件超过 100 MB，请缩短视频后重试", 413);
    const audioOnly = file === "audio.mp3";
    const media = await probe(file, audioOnly ? [...inputLimits, "-f", "mp3", "-format_whitelist", "mp3"] : [...videoLimits, ...movOptions]);
    if (audioOnly ? media.audio?.codec_name !== "mp3" : media.video?.codec_name !== "h264" || options.action === "separate" && media.audio) {
      fail("生成的媒体文件无效");
    }
    return { content: await readFile(path, { signal }), duration: media.duration };
  }

  try {
    const input = await stageSource(source, directory, signal);
    const { video, audio, duration, timing } = await probe("source", input);
    if (!video?.width || !video.height) fail("文件不包含视频画面");
    const needsAudio = options.action !== "trim";
    const needsVideo = options.action !== "extractAudio";
    if (needsAudio && !audio) fail("该视频没有音轨");
    const args = ["-nostdin", "-n", ...input];
    if (options.action === "trim") {
      const { start, end } = options;
      if (!(start >= 0 && start < end && end <= duration)) fail("截取范围须满足 0 ≤ 开始时间 < 结束时间 ≤ 视频时长", 400);
      if (videoRangeFrames(timing, start, end) === 0) fail("当前选区没有视频帧，请扩大截取范围", 400);
      args.push("-ss", String(start));
    }
    args.push("-i", "source");
    const limits = ["-map_metadata", "-1", "-fs", String(sizeLimit + 1)];
    if (needsAudio) args.push("-map", "0:a:0", "-c:a", "libmp3lame", "-b:a", "192k", "-ac", "2", ...limits, "audio.mp3");
    if (needsVideo) {
      const filters = options.action === "trim" ? videoTrimFilters(timing, options.start, options.end) : [];
      filters.push("pad=ceil(iw/2)*2:ceil(ih/2)*2");
      args.push("-map", "0:V:0", "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p",
        "-vf", filters.join(","), "-movflags", "+faststart");
      if (options.action === "trim") args.push("-t", String(options.end - options.start), "-map", "0:a:0?", "-c:a", "aac", "-b:a", "192k");
      else args.push("-an");
      args.push(...limits, "video.mp4");
    }
    await run(paths.ffmpeg, args);
    const output: VideoResult = { width: video.width, height: video.height };
    if (needsAudio) output.audio = (await result("audio.mp3")).content;
    if (needsVideo) {
      const videoFile = await result("video.mp4");
      output.video = videoFile.content;
      output.duration = videoFile.duration;
    }
    return output;
  } finally {
    if (dirname(directory) !== root) fail("视频临时目录超出系统临时目录，已停止清理", 500);
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}
