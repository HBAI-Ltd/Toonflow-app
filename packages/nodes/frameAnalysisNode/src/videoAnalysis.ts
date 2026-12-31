import type { BrowserFfmpegFactory, FfprobeData, WorkspaceFiles } from "@toonflow/nodes-scaffold/runtime";
import { probeMedia, runCommand } from "@toonflow/node-shared/mediaCommands";
import { runMediaJob } from "@toonflow/node-shared/mediaModelJob";
import { createSceneDetector } from "./sceneDetector";
import { defaultSceneOptions, renderSceneAsset, renderSceneSamples, sceneDuration, sceneTimeline, videoInfo, type SceneAssetOptions, type SceneDetection } from "./scenes";

export type AnalysisEngine = BrowserFfmpegFactory | { directory: string };
const mediaEndpoint = "/api/workspaces/processMedia";

export type AnalysisScene = {
  index: number;
  start: number;
  end: number;
  image?: string;
  video?: string;
  sampleTimes?: number[];
  annotation?: {
    shotSize: string;
    cameraAngle: string;
    movement: string;
    description: string;
  };
};

export type AnalysisResult = {
  scenes: AnalysisScene[];
  audio?: string;
  duration: number;
  width: number;
  height: number;
  manifest: string;
  warning?: string;
  sourceVideoOffset: number;
  sourceVideoStreamIndex: number;
  overview?: {
    summary: string;
    narrative: string;
    rhythm: string;
    editing: string;
    focusResponse: string;
  };
  ai?: { providerId: string; modelId: string; analyzedAt: string; focus: string; overviewError?: string };
};

export type AnalysisOptions = {
  ffmpeg: AnalysisEngine;
  workspace: WorkspaceFiles;
  source: string;
  directory: string;
  method: "adaptive" | "content";
  threshold: number;
  minSceneSeconds: number;
  frames: boolean;
  clips: boolean;
  audio: boolean;
  signal: AbortSignal;
  onProgress: (percent: number, label: string) => void;
};

export function analysisPath(path: string) {
  if (typeof path !== "string" || !path || /[\x00-\x1f]/.test(path) || /^(?:[\\/]|[a-z][a-z\d+.-]*:)/i.test(path) || path.split(/[\\/]+/).includes("..")) {
    throw new Error("视频素材必须使用工作区内的相对路径");
  }
  return path.split(/[\\/]+/).filter(part => part && part !== ".").join("/");
}

async function probeVideo(ffmpeg: AnalysisEngine, source: string, signal: AbortSignal) {
  const media = typeof ffmpeg === "function" ? await probeMedia(ffmpeg, source, signal)
    : await runMediaJob<FfprobeData>(mediaEndpoint, { directory: ffmpeg.directory, source, output: "", options: { action: "probe" } }, signal);
  return videoInfo(media);
}

export function saveSceneAsset(ffmpeg: AnalysisEngine, source: string, output: string, options: SceneAssetOptions, signal: AbortSignal, streamIndex?: number) {
  if (typeof ffmpeg === "function") return renderSceneAsset(ffmpeg, source, output, options, signal, streamIndex);
  return runMediaJob<void>(mediaEndpoint, { directory: ffmpeg.directory, source, output, options }, signal);
}

type DetectOptions = Pick<AnalysisOptions, "ffmpeg" | "workspace" | "source" | "directory" | "method" | "threshold" | "minSceneSeconds" | "signal" | "onProgress">;

async function detectScenes(options: DetectOptions, videoIndex: number, estimatedDuration: number, fallbackFrameDuration: number, streamDuration: number,
  cleanBrowserFrames = false) {
  const { ffmpeg, workspace, source, directory, signal, onProgress } = options;
  if (typeof ffmpeg !== "function") {
    const { method, threshold, minSceneSeconds } = options;
    return runMediaJob<SceneDetection>(mediaEndpoint, {
      directory: ffmpeg.directory, source, output: "", options: { action: "scenes", method, threshold, minSceneSeconds },
    }, signal, (done, total) => onProgress(5 + done / total * 50, "检测分镜"));
  }
  const temporary = `${directory}/decodedFrames`;
  await workspace.mkdir(temporary);
  const detector = createSceneDetector(options);
  const timestamps: number[] = [];
  const cuts: number[] = [];
  let frameBytes = 0;
  let frameCount = 0;
  let decodedCount = 0;
  let lastTime = 0;
  let lastDuration = 0;
  let lastDelta = fallbackFrameDuration;
  let openedChunk = -1;
  let queuedChunk = -1;
  let queue = Promise.resolve();
  let failure: unknown;
  const command = ffmpeg(source, { stdoutLines: 20 })
    .noAudio()
    .videoFilters("setpts=PTS-STARTPTS,scale=256:256:force_original_aspect_ratio=decrease:flags=bilinear,format=rgb24,showinfo=checksum=0")
    .videoCodec("rawvideo")
    .format("segment")
    .outputOptions("-map", `0:${videoIndex}`, "-pix_fmt", "rgb24", "-fps_mode", "passthrough",
      "-segment_time", "1", "-segment_format", "rawvideo", "-reset_timestamps", "0", "-loglevel", "info")
    .output(`${temporary}/frame%08d.rgb`);

  function fail(error: unknown) {
    failure ??= error;
    command.kill();
  }

  function enqueueChunk(index: number) {
    if (index <= queuedChunk) return;
    queuedChunk = index;
    queue = queue.then(async () => {
      if (failure) return;
      signal.throwIfAborted();
      const path = `${temporary}/frame${String(index).padStart(8, "0")}.rgb`;
      const content = new Uint8Array(await workspace.read(path));
      signal.throwIfAborted();
      if (!frameBytes || !content.byteLength || content.byteLength % frameBytes) throw new Error("解码帧文件不完整，已停止分析");
      for (let offset = 0; offset < content.byteLength; offset += frameBytes) {
        const time = timestamps[frameCount];
        if (time === undefined) throw new Error("视频帧与时间戳无法对应，已停止分析");
        cuts.push(...detector.processFrame(content.subarray(offset, offset + frameBytes), time));
        frameCount++;
        // ACT: 每 12 帧让出主线程，保证长视频处理中仍能响应取消和画布操作。
        if (frameCount % 12 === 0) {
          onProgress(Math.min(55, 5 + time / estimatedDuration * 50), `检测分镜 · ${frameCount} 帧`);
          await new Promise<void>(resolve => setTimeout(resolve, 0));
          signal.throwIfAborted();
        }
      }
      await workspace.remove(path);
    }).catch(fail);
  }

  command.on("stderr", line => {
    if (failure || signal.aborted) return;
    try {
      if (line.includes("showinfo") && /\bn:\s*\d+/.test(line)) {
        const index = Number(line.match(/\bn:\s*(\d+)/)?.[1]);
        const time = Number(line.match(/\bpts_time:\s*([-\d.e+]+)/)?.[1]);
        const size = line.match(/\bs:(\d+)x(\d+)/);
        const bytes = Number(size?.[1]) * Number(size?.[2]) * 3;
        const duration = Number(line.match(/\bduration_time:\s*([-\d.e+]+)/)?.[1]);
        if (index !== decodedCount || !Number.isFinite(time) || time < 0 || (index && time < lastTime)
          || !bytes || (frameBytes && bytes !== frameBytes)) throw new Error("视频时间戳或画面尺寸发生异常，无法可靠切分");
        frameBytes = bytes;
        if (index && time > lastTime) lastDelta = time - lastTime;
        lastTime = time;
        lastDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
        timestamps.push(time);
        decodedCount++;
      }
      const opening = line.match(/Opening '.*[\\/]frame(\d+)\.rgb' for writing/);
      if (opening) {
        const index = Number(opening[1]);
        if (index !== openedChunk + 1) throw new Error("解码分块顺序异常");
        // segment 在打开下一文件前关闭上一文件；只读取已经写完的分块。
        if (openedChunk >= 0) enqueueChunk(openedChunk);
        openedChunk = index;
      }
    } catch (error) {
      fail(error);
    }
  });

  let commandFailure: unknown;
  try {
    await runCommand(command, signal);
  } catch (error) {
    commandFailure = error;
  }
  if (!commandFailure && !failure) {
    // 完成后用目录补齐最后一块，也兼容 FFmpeg 没有输出 Opening 日志的版本。
    try {
      const { entries } = await workspace.list(temporary);
      const remaining = entries.filter(entry => /^frame\d{8}\.rgb$/.test(entry.name)).sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of remaining) enqueueChunk(Number(entry.name.slice(5, 13)));
    } catch (error) {
      failure ??= error;
    }
  }
  await queue;
  try {
    signal.throwIfAborted();
    if (failure) throw failure;
    if (commandFailure) throw commandFailure;
    if (!decodedCount || frameCount !== decodedCount) throw new Error("视频帧数与解码结果不一致，已停止分析");
    cuts.push(...detector.finish());
  } catch (cause) {
    // 单网页版面板独占创建了临时目录。等 FFmpeg 和读帧队列停下，只清理本次解码分块。
    if (cleanBrowserFrames) {
      try {
        const { entries } = await workspace.list(temporary);
        for (const { name, type } of entries) {
          if (type === "file" && /^frame\d{8}\.rgb$/.test(name)) await workspace.remove(`${temporary}/${name}`);
        }
        await workspace.remove(temporary);
      } catch (error) { console.warn("清理浏览器解码分块失败", error); }
    }
    throw cause;
  }
  await workspace.remove(temporary, true);
  return { cuts, timestamps, duration: sceneDuration(lastTime, lastDuration, streamDuration, lastDelta) };
}

export async function analyzeVideoSamples(options: Pick<AnalysisOptions, "ffmpeg" | "workspace" | "source" | "signal" | "onProgress">) {
  const { ffmpeg, signal, onProgress } = options;
  const source = analysisPath(options.source);
  const directory = `assets/${crypto.randomUUID()}`;
  signal.throwIfAborted();
  onProgress(1, "读取视频信息");
  // 宿主只暂存一次原视频，解码数据不写入工作区，也不需要删除已提交的样本。
  if (typeof ffmpeg !== "function") {
    return runMediaJob<Awaited<ReturnType<typeof renderSceneSamples>>>(mediaEndpoint, {
      directory: ffmpeg.directory, source, output: directory, options: { action: "sceneSamples" },
    }, signal, (done, total) => onProgress(done / total * 100, done / total < 0.55 ? "检测分镜" : "提取参考画面"));
  }
  const info = await probeVideo(ffmpeg, source, signal);
  await options.workspace.mkdir("assets").catch(error => { if (error?.response?.data?.data?.code !== "EEXIST") throw error; });
  await options.workspace.mkdir(directory);
  const detected = await detectScenes({ ...options, ...defaultSceneOptions, source, directory },
    info.video.index, info.estimatedDuration, info.fallbackFrameDuration, info.videoDuration, true);
  return renderSceneSamples(ffmpeg, source, directory, info, detected, signal,
    (done, total) => onProgress(55 + done / total * 44, `提取参考画面 · ${done}/${total}`));
}

/** 文件创建在调用方的独立目录中；未提交时由调用方清理整次操作。 */
export async function analyzeVideo(options: AnalysisOptions): Promise<AnalysisResult> {
  const { ffmpeg, workspace, signal, onProgress } = options;
  const source = analysisPath(options.source);
  const directory = analysisPath(options.directory);
  if (source.toLowerCase().startsWith(`${directory.toLowerCase()}/`)) throw new Error("输出目录不能包含输入视频");
  if (!options.frames && !options.clips && !options.audio) throw new Error("请至少勾选一种要提取的素材");
  createSceneDetector(options);
  signal.throwIfAborted();
  onProgress(1, "读取视频信息");
  const info = await probeVideo(ffmpeg, source, signal);
  const { media, video, offset, videoDuration, estimatedDuration, fallbackFrameDuration } = info;
  const audioPresent = media.streams.some(stream => stream.codec_type === "audio");
  const detected = options.frames || options.clips
    ? await detectScenes({ ...options, source, directory }, video.index, estimatedDuration, fallbackFrameDuration, videoDuration)
    : undefined;
  const frameTimes = detected?.timestamps ?? [];
  const result: AnalysisResult = {
    ...sceneTimeline(info, detected),
    manifest: `${directory}/sceneManifest.json`,
    sourceVideoOffset: offset,
    sourceVideoStreamIndex: video.index,
  };
  if (options.audio && !audioPresent) result.warning = "视频没有音轨，已跳过原音轨提取";
  if (!options.frames && !options.clips && !audioPresent) throw new Error("该视频没有音轨可提取");
  const total = result.scenes.length * (Number(options.frames) + Number(options.clips)) + Number(options.audio && audioPresent);
  let completed = 0;
  function progress(label: string) {
    onProgress(60 + (completed++ / Math.max(1, total)) * 37, label);
  }
  for (const scene of result.scenes) {
    signal.throwIfAborted();
    const name = String(scene.index).padStart(3, "0");
    if (options.frames) {
      progress(`提取关键帧 · ${scene.index}/${result.scenes.length}`);
      scene.image = `${directory}/shot${name}.jpg`;
      const midpoint = (scene.start + scene.end) / 2;
      let left = 0;
      let right = frameTimes.length;
      while (left < right) {
        const middle = Math.floor((left + right) / 2);
        if (frameTimes[middle] <= midpoint) left = middle + 1;
        else right = middle;
      }
      const frameTime = frameTimes[Math.max(0, left - 1)];
      await saveSceneAsset(ffmpeg, source, scene.image, { action: "sceneFrame", time: offset + frameTime }, signal, video.index);
    }
    if (options.clips) {
      progress(`切割视频 · ${scene.index}/${result.scenes.length}`);
      scene.video = `${directory}/shot${name}.mp4`;
      await saveSceneAsset(ffmpeg, source, scene.video, { action: "sceneClip", start: offset + scene.start, end: offset + scene.end }, signal, video.index);
    }
  }
  if (options.audio && audioPresent) {
    progress("提取原音轨");
    result.audio = `${directory}/originalAudio.mp3`;
    await saveSceneAsset(ffmpeg, source, result.audio, { action: "sceneAudio" }, signal, video.index);
  }
  signal.throwIfAborted();
  await workspace.writeJson(result.manifest, {
    version: 1, source, ...result,
    detection: { algorithm: "rgbHistogramV1", method: options.method, threshold: options.threshold, minSceneSeconds: options.minSceneSeconds, timeOrigin: "firstVideoFrame", sourceVideoOffset: offset },
  }, true);
  onProgress(98, "生成画布素材");
  return result;
}

/**
 * 只检测分镜切点、不提取素材，参数同新建逐帧拉片节点的默认值。仅单机需要新目录存放临时解码分块。
 * 切点按原片时间轴返回，取切点帧与前一帧的中点：按此截取时切点帧归入后一段，不受时间戳显示精度影响。
 */
export async function detectSceneCuts(options: Pick<AnalysisOptions, "ffmpeg" | "workspace" | "source" | "directory" | "signal">) {
  const { ffmpeg, workspace, signal } = options;
  const source = analysisPath(options.source);
  const directory = analysisPath(options.directory);
  const { video, offset, videoDuration, estimatedDuration, fallbackFrameDuration } = await probeVideo(ffmpeg, source, signal);
  const local = typeof ffmpeg === "function";
  if (local) await workspace.mkdir(directory);
  let cuts: number[];
  try {
    const { cuts: detected, duration, timestamps } = await detectScenes({ ...options, source, directory, ...defaultSceneOptions, onProgress: () => undefined },
      video.index, estimatedDuration, fallbackFrameDuration, videoDuration);
    cuts = [...new Set(detected)].filter(time => time > 0 && time < duration).sort((left, right) => left - right)
      .map(time => offset + ((timestamps[timestamps.indexOf(time) - 1] ?? time) + time) / 2);
  } catch (error) {
    // 清理失败时仍抛出检测本身的错误。
    if (local) await workspace.remove(directory, true).catch(() => undefined);
    throw error;
  }
  if (local) await workspace.remove(directory, true);
  return cuts;
}
