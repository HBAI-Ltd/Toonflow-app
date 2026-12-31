import type { PanelAi } from "@toonflow/panel-scaffold/runtime";
import { episodeAssets, isAssetImage, type AssetImage } from "./assets";
import { replaceMentions } from "./mentions";
import { saveClip } from "./storyboard";
import { referenceMode, videoModel } from "./videoModel";
import { videoModelHint, type Clip, type Episode, type StudioContext } from "./studioTypes";

export type Screenshot = AssetImage & { id: number; name: string };
type Request = Parameters<PanelAi["generateVideo"]>[0];
type VideoTask = {
  taskId: string;
  createdAt: number;
  model: string;
  prompt: string;
  duration: number;
  resolution?: string;
  ratio?: string;
};
type VideoVersion = VideoTask & ({ path: string; error?: never } | { path?: never; error: string });
export type ClipMedia = {
  path?: string;
  pending?: VideoTask;
  error?: string;
  history: VideoVersion[];
};

function validText(text: unknown): text is string {
  return typeof text === "string" && !!text.trim();
}

function validTask(task: VideoTask) {
  return task && typeof task.taskId === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(task.taskId)
    && Number.isSafeInteger(task.createdAt) && task.createdAt > 0 && validText(task.model) && validText(task.prompt)
    && Number.isFinite(task.duration) && task.duration > 0 && (task.resolution === undefined || validText(task.resolution))
    && (task.ratio === undefined || validText(task.ratio));
}

function validVideo(path: unknown): path is string {
  return validText(path) && /^assets\/videos\/[\w-]+\.[a-z0-9]+$/i.test(path);
}

export function validateClipMedia(media: ClipMedia) {
  if (!media || !Array.isArray(media.history) || media.pending !== undefined && !validTask(media.pending)
    || media.error !== undefined && !validText(media.error)
    || media.path !== undefined && (!validVideo(media.path) || !media.history.some(item => item?.path === media.path))
    || !media.history.every(item => validTask(item) && (item.path === undefined ? validText(item.error) : validVideo(item.path) && item.error === undefined))) {
    throw new Error("分镜视频记录无效");
  }
}

export function validateScreenshots(list: Screenshot[]) {
  if (!Array.isArray(list) || !list.every(item => item && Number.isSafeInteger(item.id) && item.id > 0
    && validText(item.name) && isAssetImage(item)) || new Set(list.map(item => item.id)).size !== list.length) {
    throw new Error("截图库数据无效");
  }
}

function references(ctx: StudioContext, episode: Episode, html: string) {
  const images: AssetImage[] = [];
  const audios: AssetImage[] = [];
  const order: NonNullable<Request["referenceOrder"]> = [];
  const labels = new Map<string, string>();
  const assets = new Map(episodeAssets(ctx.pool, episode).map(item => [item.id, item]));
  const prompt = replaceMentions(html, id => {
    const label = labels.get(id);
    if (label) return label;
    if (/^V\d+$/.test(id)) throw new Error("暂不支持视频引用，请移除 " + id + " 后生成");
    if (!/^[AST][1-9]\d*$/.test(id)) throw new Error("分镜提示词中的引用无效，请检查 " + id);
    const number = Number(id.slice(1));
    const asset = assets.get(number);
    let text: string;
    if (id[0] === "T") {
      if (!asset?.audioPath || !asset.audioMimeType) throw new Error("请先为 " + (asset?.name || id) + " 设置音色");
      const index = audios.push({ path: asset.audioPath, mimeType: asset.audioMimeType }) - 1;
      order.push({ type: "audio", index });
      text = " 音频" + (index + 1) + " ";
    } else {
      const item = id[0] === "A" ? asset : ctx.pool.screenshots.find(image => image.id === number);
      if (!isAssetImage(item)) throw new Error("找不到 " + (item?.name || id) + " 的参考图，请检查分镜引用");
      const index = images.push({ path: item.path, mimeType: item.mimeType }) - 1;
      order.push({ type: "image", index });
      text = " 图片" + (index + 1) + " ";
    }
    labels.set(id, text);
    return text;
  });
  if (!prompt) throw new Error("请先填写分镜提示词");
  return { prompt, images, audios, order };
}

// 仅在总时长超限时按比例裁剪音色，原件保留，生成请求引用工作区中的新文件。
async function prepareVoices(ctx: StudioContext, audios: AssetImage[]) {
  if (!audios.length) return;
  const decoder = new OfflineAudioContext(1, 1, 24000);
  const buffers: AudioBuffer[] = [];
  for (const item of audios) {
    ctx.signal.throwIfAborted();
    const bytes = await ctx.files.read(item.path);
    const buffer = await decoder.decodeAudioData(bytes).catch(() => { throw new Error("无法解码音色文件，请检查格式和内容"); });
    if (!(buffer.duration > 0)) throw new Error("无法读取音色时长");
    buffers.push(buffer);
  }
  const total = buffers.reduce((sum, item) => sum + item.duration, 0);
  if (total <= 15) return;
  for (const [index, audio] of buffers.entries()) {
    ctx.signal.throwIfAborted();
    const path = "assets/voices/" + crypto.randomUUID() + ".wav";
    await ctx.files.writeWav(path, audio, Math.floor(audio.length * 15 / total));
    audios[index] = { path, mimeType: "audio/wav" };
  }
}

async function prepareVideo(ctx: StudioContext, episode: Episode, clip: Clip, model: NonNullable<Awaited<ReturnType<typeof videoModel>>>) {
  const selected = ctx.models.video;
  if (!selected) throw new Error(videoModelHint);
  const { duration } = clip;
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("请填写有效的分镜时长");
  const { prompt, images, audios, order } = references(ctx, episode, clip.prompt);
  const mode = referenceMode(model, images.length, audios.length);
  const mappings = model.durationResolutionMap ?? [];
  const durations = mappings.filter(row => row.duration.includes(duration));
  if (mappings.length && !durations.length) throw new Error("当前模型不支持 " + duration + " 秒，请调整分镜时长");
  const resolution = ctx.models.videoSize || durations[0]?.resolution[0];
  const rows = durations.filter(row => !resolution || row.resolution.includes(resolution));
  if (durations.length && !rows.length) throw new Error(duration + " 秒的视频不支持当前分辨率，请在顶栏重新选择视频分辨率");
  const ratios = ctx.ai.getVideoRatios(mappings, duration, resolution);
  const ratio = ctx.models.videoRatio || (ratios.includes("9:16") ? "9:16" : ratios[0]);
  if (ratio && !ratios.includes(ratio)) throw new Error("当前分镜时长和分辨率不支持比例 " + ratio);
  if (model.supportsPrice) await prepareVoices(ctx, audios);
  const frameMode = mode === "startEndRequired" || mode === "endFrameOptional" || mode === "startFrameOptional";
  const lastOnly = mode === "startFrameOptional" && images.length === 1;
  const request: Request = {
    providerId: selected.providerId, modelId: selected.modelId, directory: ctx.directory, outputDirectory: "assets/videos",
    prompt, mode, duration, resolution, ratio, generateAudio: model.audio === "optional" ? true : model.audio,
    images: frameMode ? undefined : images, audios,
    firstFrame: frameMode && !lastOnly ? images[0] : undefined,
    lastFrame: frameMode ? images[lastOnly ? 0 : 1] : undefined,
    referenceOrder: order.map(item => frameMode && item.type === "image"
      ? { type: item.index === 0 && !lastOnly ? "firstFrame" : "lastFrame" } : item),
  };
  const task: VideoTask = { taskId: crypto.randomUUID(), createdAt: Date.now(), model: model.label || model.modelId, prompt, duration, resolution, ratio };
  return { task, request, prepareAudio: !model.supportsPrice && audios.length > 0 };
}

function errorText(cause: unknown) {
  return cause instanceof Error && cause.message.trim() ? cause.message : "视频生成失败";
}

type PreparedVideo = Awaited<ReturnType<typeof prepareVideo>>;

export async function confirmVideos(ctx: StudioContext, episode: Episode, clips: Clip[]) {
  const plans = new Map<Clip, PreparedVideo>();
  const fresh = clips.filter(clip => !clip.media?.pending);
  const number = (clip: Clip) => "片段 " + (episode.clips.indexOf(clip) + 1);
  if (fresh.length) {
    const model = await videoModel(ctx);
    if (!model) throw new Error(videoModelHint);
    for (const clip of fresh) {
      ctx.signal.throwIfAborted();
      try { plans.set(clip, await prepareVideo(ctx, episode, clip, model)); }
      catch (cause) { throw new Error(number(clip) + "：" + errorText(cause)); }
    }
    const specs = new Set<string>();
    let seconds = 0;
    const items = [...plans].map(([clip, { task, request }]) => {
      seconds += task.duration;
      const spec = [task.resolution, task.ratio].filter(Boolean).join(" · ");
      specs.add(spec);
      return { name: [number(clip), task.duration + " 秒", spec].filter(Boolean).join(" · "),
        input: { ...request, mediaType: "video" as const } };
    });
    const existing = fresh.filter(clip => clip.media?.path).length;
    const warning = [
      existing ? existing + " 个片段已有成片，重新生成会再次计费。" : "",
      clips.length > fresh.length ? "另有 " + (clips.length - fresh.length) + " 个任务仅查询原进度。" : "",
    ].join("");
    const target = [episode.name, fresh.length === 1 ? number(fresh[0]!) : fresh.length + " 个片段",
      "共 " + seconds + " 秒", [...specs].join("、")].filter(Boolean).join(" · ");
    if (!await ctx.confirmMedia({ title: fresh.length === 1 ? "生成视频" : "批量生成视频", model, items, target, warning })) return;
  }
  // 每份报价只消费一次，恢复中的任务即使已结束也不能转为新单。
  return (clip: Clip) => {
    const plan = plans.get(clip);
    plans.delete(clip);
    return generateVideo(ctx, episode, clip, plan);
  };
}

async function generateVideo(ctx: StudioContext, episode: Episode, clip: Clip, plan?: PreparedVideo) {
  const { signal, ai, directory } = ctx;
  const { path, history = [] } = clip.media ?? {};
  let task = clip.media?.pending;
  let request: Request | undefined;
  signal.throwIfAborted();
  if (!task) {
    if (!plan) throw new Error("视频任务已变更，请重新确认费用");
    ({ task, request } = plan);
    if (plan.prepareAudio && request.audios) await prepareVoices(ctx, request.audios);
    signal.throwIfAborted();
    // 提交前先持久化任务号。关闭标签或失去连接后只能查原任务，不能再次发单。
    const previous = clip.media;
    await saveClip(ctx, episode, clip, { media: { path, history, pending: task } });
    if (signal.aborted) {
      await saveClip(ctx, episode, clip, { media: previous });
      signal.throwIfAborted();
    }
  }
  const { taskId } = task;
  let settled = false;
  let cancelled = false;
  const options: NonNullable<Parameters<PanelAi["generateVideo"]>[2]> = {
    taskId, isCancelled: () => signal.reason === "stop",
    onStatus(status) {
      settled = !!status.result && !(status.state === "interrupted" && status.resumable);
      cancelled = status.state === "cancelled";
    },
  };
  let videos: VideoVersion[];
  try {
    signal.throwIfAborted();
    const results = request
      ? await ai.generateVideo(request, signal, options)
      : await ai.resumeMedia(directory, taskId, signal, options);
    settled = true;
    videos = results.map(result => {
      if (result.mediaType !== "video" || !validVideo(result.path)) throw new Error("视频生成结果无效");
      return { ...task, path: result.path };
    });
    if (!videos.length) throw new Error("模型未返回视频");
  } catch (cause) {
    if (cancelled && settled) {
      await saveClip(ctx, episode, clip, { media: { path, history } });
      return false;
    }
    if (signal.aborted && signal.reason !== "stop") throw cause;
    let error = errorText(cause);
    if (signal.reason === "stop" && !settled) {
      try {
        await ai.cancelMedia(directory, taskId);
        error = "已请求停止，请恢复查询确认最终结果";
      } catch (cancelError) {
        error = "未能确认停止，请核对任务状态。" + errorText(cancelError);
      }
    }
    if ((cause as { mediaTaskRejected?: boolean })?.mediaTaskRejected) settled = true;
    const media: ClipMedia = settled
      ? { path, error, history: [{ ...task, error }, ...history] }
      : { path, error, history, pending: task };
    await saveClip(ctx, episode, clip, { media });
    throw cause;
  }
  await saveClip(ctx, episode, clip, { media: { path: videos[0]!.path, history: [...videos, ...history] } });
  return true;
}

export async function resumeVideos(ctx: StudioContext, episode: Episode, clips: Clip[]) {
  const failures: string[] = [];
  for (const [index, clip] of episode.clips.entries()) {
    if (!clip.media?.pending || !clips.includes(clip)) continue;
    try {
      await generateVideo(ctx, episode, clip);
    } catch (cause) {
      ctx.signal.throwIfAborted();
      failures.push("分镜 " + (index + 1) + "：" + errorText(cause));
    } finally {
      ctx.jobs.video.delete(clip);
    }
  }
  if (failures.length) throw new Error(failures.join("\n"));
}

export async function selectVersion(ctx: StudioContext, episode: Episode, clip: Clip, path: string) {
  const media = clip.media;
  if (!media?.history.some(version => version.path === path)) throw new Error("找不到该视频版本");
  await saveClip(ctx, episode, clip, { media: { ...media, path, error: undefined } });
}

export async function saveFrame(ctx: StudioContext, video: HTMLVideoElement | undefined, name: string) {
  if (!video || video.seeking || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
    throw new Error("画面尚未就绪，请等待视频加载完成");
  }
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const surface = canvas.getContext("2d");
  if (!surface) throw new Error("当前环境无法截取画面");
  surface.drawImage(video, 0, 0);
  const time = video.currentTime.toFixed(2);
  const png = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("截图编码失败")), "image/png");
  });
  ctx.signal.throwIfAborted();
  const path = "assets/screenshots/" + crypto.randomUUID() + ".png";
  await ctx.files.write(path, png, true);
  await ctx.savePool(() => {
    const list = ctx.pool.screenshots;
    const id = list.reduce((next, item) => Math.max(next, item.id + 1), Date.now());
    return { screenshots: [{ id, name: name + " · " + time + " 秒", path, mimeType: "image/png" }, ...list] };
  });
}

function downloadName(title: string) {
  const name = title.replace(/[\\/:*?"<>|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "_").trim();
  return Array.from(name).slice(0, 56).join("").replace(/[. ]+$/, "") || "本集";
}

export function clipFileName(index: number, path: string, episodeName?: string) {
  if (!validVideo(path) || index < 0) throw new Error("分镜视频文件路径无效");
  const label = episodeName === undefined ? "片段" + (index + 1) : downloadName(episodeName) + "第" + (index + 1) + "个片段";
  return label + path.slice(path.lastIndexOf("."));
}

export async function downloadEpisode(ctx: StudioContext, episode: Episode) {
  const entries = episode.clips.flatMap(({ media }, index) =>
    media?.path ? [{ path: media.path, name: clipFileName(index, media.path) }] : []);
  if (!entries.length) throw new Error("本集还没有可下载的视频");
  return ctx.files.saveZip(entries, downloadName(episode.name) + "批量视频.zip", ctx.signal);
}
