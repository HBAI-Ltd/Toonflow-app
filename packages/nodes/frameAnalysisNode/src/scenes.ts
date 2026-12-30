import type { BrowserFfmpegFactory, FfprobeData } from "@toonflow/nodes-scaffold/nodeFfmpeg";
import { probeMedia, runCommand } from "@toonflow/node-shared/mediaCommands";
import { createSceneDetector, type SceneDetectorOptions } from "./sceneDetector";

export type { SceneDetectorOptions };
export const defaultSceneOptions = { method: "adaptive", threshold: 3, minSceneSeconds: 0.6 } as const;
export type SceneAssetOptions =
  | { action: "sceneFrame" | "sceneSample"; time: number }
  | { action: "sceneClip"; start: number; end: number }
  | { action: "sceneReference"; start: number; end: number }
  | { action: "sceneAudio" };

export function videoInfo(media: FfprobeData) {
  const video = media.streams.find(stream => stream.codec_type === "video" && !stream.disposition?.attached_pic);
  if (!video || !video.width || !video.height) throw new Error("素材没有可读取的视频画面");
  const formatStart = Number(media.format.start_time) || 0;
  const videoStart = Number(video.start_time);
  const offset = Number.isFinite(videoStart) ? Math.max(0, videoStart - formatStart) : 0;
  const videoDuration = Number(video.duration);
  const estimatedDuration = Number.isFinite(videoDuration) && videoDuration > 0 ? videoDuration : Number(media.format.duration) - offset;
  if (!Number.isFinite(estimatedDuration) || estimatedDuration <= 0) throw new Error("无法读取有效的视频时长");
  const rate = String(video.avg_frame_rate || video.r_frame_rate || "25/1").split("/").map(Number);
  const fps = rate[0] / (rate[1] || 1);
  const fallbackFrameDuration = Number.isFinite(fps) && fps > 0 ? 1 / fps : 1 / 25;
  return { media, video, width: video.width, height: video.height, offset, videoDuration, estimatedDuration, fallbackFrameDuration };
}

export function sceneDuration(lastTime: number, lastDuration: number, streamDuration: number, lastDelta: number) {
  // ACT: VFR 末帧优先采用帧自身时长或有效流时长，只有二者都不可用才沿用上一帧间隔。
  const duration = lastDuration > 0 ? lastTime + lastDuration
    : Number.isFinite(streamDuration) && streamDuration > lastTime ? streamDuration
      : lastTime + lastDelta;
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("无法确定视频的结束时间");
  return duration;
}

export function createSceneReader(media: FfprobeData, options: SceneDetectorOptions, reportProgress?: (completed: number, total: number) => void) {
  const { estimatedDuration, videoDuration, fallbackFrameDuration } = videoInfo(media);
  const detector = createSceneDetector(options);
  const timestamps: number[] = [];
  const cuts: number[] = [];
  let lastTime = 0;
  let lastDuration = 0;
  let lastDelta = fallbackFrameDuration;
  let progress = 0;
  return {
    processFrame(rgb: Uint8Array, time: number, duration: number) {
      cuts.push(...detector.processFrame(rgb, time));
      if (timestamps.length) lastDelta = time - lastTime;
      timestamps.push(time);
      lastTime = time;
      lastDuration = duration;
      const percent = Math.min(100, Math.floor(time / estimatedDuration * 100));
      if (percent > progress) {
        progress = percent;
        reportProgress?.(progress, 100);
      }
    },
    finish() {
      if (!timestamps.length) throw new Error("没有读取到视频画面");
      cuts.push(...detector.finish());
      return { cuts, timestamps, duration: sceneDuration(lastTime, lastDuration, videoDuration, lastDelta) };
    },
  };
}

export type SceneDetection = { cuts: number[]; duration: number; timestamps: number[] };
type VideoInfo = ReturnType<typeof videoInfo>;

export function sceneTimeline(info: VideoInfo, detected?: SceneDetection) {
  const { width, height, video } = info;
  const rotationData = video as typeof video & { side_data_list?: { rotation?: number }[] };
  const rotation = Number(rotationData.side_data_list?.find(data => data.rotation !== undefined)?.rotation ?? video.tags?.rotate ?? 0);
  const swapped = Math.abs(rotation % 180) === 90;
  const duration = detected?.duration ?? info.estimatedDuration;
  const cuts = [...new Set(detected?.cuts)].filter(time => time > 0 && time < duration).sort((a, b) => a - b);
  const boundaries = [0, ...cuts, duration];
  let frameIndex = 0;
  const scenes = boundaries.slice(0, -1).map((start, index) => {
    const scene = { index: index + 1, start, end: boundaries[index + 1]! };
    if (!detected) return { ...scene, sampleTimes: undefined };
    const first = frameIndex;
    const { timestamps } = detected;
    while (frameIndex < timestamps.length && timestamps[frameIndex]! < scene.end) frameIndex++;
    if (frameIndex === first) throw new Error("分镜缺少可用画面");
    const sampleTimes = [...new Set([0.1, 0.5, 0.9].map(position => timestamps[first + Math.round((frameIndex - first - 1) * position)]!))];
    return { ...scene, sampleTimes };
  });
  return { duration, width: swapped ? height : width, height: swapped ? width : height, scenes };
}

/** 只生成按镜头采样的 JPG。宿主可先在私有工作目录生成，提交后再使用项目内的相对路径。 */
export async function renderSceneSamples(ffmpeg: BrowserFfmpegFactory, source: string, output: string,
  info: VideoInfo, detected: SceneDetection, signal: AbortSignal, progress: (done: number, total: number) => void, staging = output) {
  const { scenes, ...dimensions } = sceneTimeline(info, detected);
  const results = [];
  for (const { sampleTimes, ...scene } of scenes) {
    const samples: { path: string; time: number }[] = [];
    if (!sampleTimes?.length) throw new Error("分镜缺少采样时间");
    for (const time of sampleTimes) {
      signal.throwIfAborted();
      const name = `scene${scene.index}Frame${samples.length + 1}.jpg`;
      await renderSceneAsset(ffmpeg, source, `${staging}/${name}`, { action: "sceneSample", time: info.offset + time }, signal, info.video.index);
      samples.push({ path: `${output}/${name}`, time });
    }
    results.push({ ...scene, image: samples[Math.floor(samples.length / 2)]!.path, samples });
    progress(scene.index, scenes.length);
  }
  return { ...dimensions, sourceVideoOffset: info.offset, scenes: results };
}

export async function renderSceneAsset(ffmpeg: BrowserFfmpegFactory, source: string, output: string, options: SceneAssetOptions, signal: AbortSignal, streamIndex?: number) {
  const stream = streamIndex === undefined ? "0:V:0" : `0:${streamIndex}`;
  const command = ffmpeg(source);
  if (options.action === "sceneAudio") {
    command.noVideo().audioCodec("libmp3lame").audioBitrate(192).format("mp3").outputOptions("-map", "0:a:0");
  } else if (options.action === "sceneReference") {
    const { start, end } = options;
    const duration = end - start;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || duration < 0.000001 || end > 86400) {
      throw new Error("参考视频时间范围无效");
    }
    // 在原时间轴截断后再拉伸。极短镜头只用本镜末帧补足尾部，避免带入下一镜的画面和原片声音。
    const filters = [`trim=end=${duration.toFixed(6)}`, "setpts=PTS-STARTPTS"];
    if (duration < 1) filters.push(`setpts=PTS/${duration.toFixed(6)}`, "tpad=stop_mode=clone:stop_duration=1", "fps=30");
    command.seekInput(Math.max(0, start - 0.000001).toFixed(6)).duration(Math.max(1, duration))
      .noAudio().videoCodec("libx264").format("mp4")
      .videoFilters([...filters, "pad=ceil(iw/2)*2:ceil(ih/2)*2"])
      .outputOptions("-map", stream, "-map_metadata", "-1", "-preset", "fast", "-crf", "18",
        "-pix_fmt", "yuv420p", "-fps_mode", "passthrough", "-movflags", "+faststart");
  } else if (options.action === "sceneClip") {
    // ACT: 重编码用于按检测帧边界切割，避免 stream copy 只能在关键帧附近切开的误差。
    command.seekInput(options.start).duration(options.end - options.start)
      .videoCodec("libx264").audioCodec("aac").audioBitrate(192).format("mp4")
      .videoFilters("pad=ceil(iw/2)*2:ceil(ih/2)*2")
      .outputOptions("-map", stream, "-map", "0:a:0?", "-preset", "fast", "-crf", "18",
        "-pix_fmt", "yuv420p", "-fps_mode", "passthrough", "-movflags", "+faststart");
  } else {
    const sample = options.action === "sceneSample";
    command.seekInput(Math.max(0, options.time - 0.000001)).noAudio().outputOptions("-map", stream, "-q:v", sample ? "4" : "2").frames(1);
    if (sample) command.videoFilters("scale=640:640:force_original_aspect_ratio=decrease");
  }
  await runCommand(command.output(output), signal);
  if (options.action === "sceneSample") return;
  const { streams, format } = await probeMedia(ffmpeg, output, signal);
  if (options.action === "sceneAudio") {
    if (!streams.some(stream => stream.codec_type === "audio") || !(Number(format.duration) > 0)) throw new Error("原音轨生成失败");
  } else if (options.action === "sceneReference") {
    const video = streams.find(stream => stream.codec_type === "video");
    if (!video?.width || !video.height || Number(video.nb_frames) === 0 || !(Number(format.duration) > 0)
      || streams.some(stream => stream.codec_type === "audio")) throw new Error("未能截取有效的镜头参考视频");
    if (Number(format.size) > 100 * 1024 * 1024) throw new Error("截取后的参考视频超过 100 MB");
  } else if (options.action === "sceneClip") {
    if (!streams.some(stream => stream.codec_type === "video") || !(Number(format.duration) > 0)) throw new Error("视频片段生成失败");
  } else if (!streams.some(stream => stream.codec_type === "video" && stream.width && stream.height)) {
    throw new Error("关键帧生成失败");
  }
}
