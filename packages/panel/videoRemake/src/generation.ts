import type { PanelAi, PanelModelChoice } from "@toonflow/panel-scaffold/runtime";
import { changed, composePrompt, elementAnalysis, modeLabels, parseAnalysis } from "./elements";
import type { Shot } from "./projects";

export type ShotInput = { start: number; end: number; image: string; samples: { path: string; time: number }[] };
export type VideoTask = {
  taskId: string;
  model: string;
  prompt: string;
  duration: number;
  createdAt: number;
  resolution?: string;
  ratio?: string;
  reference?: string;
  inputKey?: string;
};
export type VideoVersion = VideoTask & { path: string };
type VideoRequest = Parameters<PanelAi["generateVideo"]>[0];
type VideoModel = Awaited<ReturnType<PanelAi["getMediaModels"]>>[number];

function imageFile(path: string) {
  if (typeof path !== "string" || !/^assets\/[\da-f-]{36}\/scene\d+Frame[123]\.jpg$/i.test(path)) {
    throw new Error("分镜图片路径无效，请重新拆解视频");
  }
  return { path, mimeType: "image/jpeg" };
}

function checkShot({ start, end, samples }: ShotInput) {
  if (!Number.isFinite(start) || start < 0 || !Number.isFinite(end) || end <= start) throw new Error("分镜起止时间无效");
  if (!Array.isArray(samples) || !samples.length || samples.length > 3 || samples.some((item, i) => !Number.isFinite(item?.time)
    || item.time < start || item.time >= end || (i > 0 && item.time <= samples[i - 1].time))) {
    throw new Error("分镜采样时间无效，请重新拆解视频");
  }
}

export async function reversePrompt(ai: PanelAi, directory: string, model: PanelModelChoice, shot: ShotInput, signal: AbortSignal, existing: string) {
  signal.throwIfAborted();
  checkShot(shot);
  const frames = existing ? [] : shot.samples.map(item => imageFile(item.path));
  const times = shot.samples.map(item => item.time - shot.start);
  const { text } = await ai.generate({
    directory, providerId: model.providerId, modelId: model.modelId, thinkingLevel: model.thinkingLevel, signal,
    references: frames.map(({ path, mimeType }) => ({ dataType: "IMAGE", value: { url: path, mimeType } })),
    ...elementAnalysis(shot.end - shot.start, times, existing),
  });
  signal.throwIfAborted();
  return parseAnalysis(text, existing);
}

function videoFormat(ai: PanelAi, model: VideoModel, choice: PanelModelChoice, seconds: number, targetDuration?: number) {
  const rows = model.durationResolutionMap ?? [];
  // ACT: 未声明时长档位时，按整秒提交，最终支持范围由供应商校验。
  const durations = rows.length ? [...new Set(rows.flatMap(row => row.duration))] : [targetDuration ?? Math.max(1, Math.round(seconds))];
  durations.sort((a, b) => Math.abs(a - seconds) - Math.abs(b - seconds) || a - b);
  const supported: number[] = [];
  for (const duration of durations) {
    if (!Number.isFinite(duration) || duration <= 0 || duration > 3600) continue;
    const sizes = rows.filter(row => row.duration.includes(duration)).flatMap(row => row.resolution);
    const resolutions = choice.size ? [choice.size] : sizes.length ? sizes : [undefined];
    for (const resolution of resolutions) {
      const ratios = ai.getVideoRatios(rows, duration, resolution);
      const ratio = choice.ratio || ratios[0];
      if (!ratio || !ratios.includes(ratio)) continue;
      if (targetDuration === undefined || duration === targetDuration) return { duration, resolution, ratio };
      supported.push(duration);
      break;
    }
  }
  if (supported.length) throw new Error(`当前规格支持 ${supported.sort((a, b) => a - b).join("、")} 秒，请修改生成时长或清空以自动匹配`);
  throw new Error("所选视频模型没有匹配的时长、分辨率和比例，请重新选择");
}

export function generationPlan(shot: Shot) {
  const mode = shot.mode ?? "edit";
  const elements = shot.elements ?? [];
  const modified = elements.filter(changed);
  const adapted = mode !== "edit" || modified.length > 0;
  const instruction = shot.instruction?.trim() ?? "";
  const targetVideo = mode === "video" ? shot.targetVideo : undefined;
  const videos = mode === "edit" ? 0 : targetVideo ? 2 : 1;
  const images: NonNullable<VideoRequest["images"]> = [];
  for (const { image } of elements) {
    if (!image) continue;
    const mimeType = image.endsWith(".jpg") ? "image/jpeg" : image.endsWith(".png") ? "image/png" : "image/webp";
    images.push({ path: image, mimeType });
  }
  // 原提示词和采样帧仅用于未改编的镜头，元素改动后不带回原外观。
  const prompt = adapted ? composePrompt(elements, mode, instruction, !!targetVideo) : shot.prompt.trim();
  const useFrames = !adapted && !!shot.useFrames;
  const reference = adapted
    ? [modeLabels[mode], videos && `${videos} 段视频`, images.length && `${images.length} 张图片`].filter(Boolean).join(" · ")
    : useFrames ? "原片采样帧" : "纯文本";
  let reason = "";
  if (!adapted && !prompt) reason = "请先反推、填写视频提示词或编辑元素";
  else if (mode === "motion" && !instruction && !modified.some(item => (item.kind === "character" || item.kind === "object")
    && (item.image || item.text.trim()))) {
    reason = "请替换动作主体的图片或描述，或在补充要求中写明目标主体";
  } else if (adapted && !instruction && !targetVideo && !modified.length) {
    reason = "请先修改元素、添加替换素材或填写补充要求";
  } else if (!prompt || prompt.length > 100000) reason = "生成提示词不能为空且不能超过 10 万字";
  else if (/\{\{ref\s+\d+\}\}/i.test(prompt)) reason = "请移除提示词中的内部引用标记，使用元素绑定素材";
  return { images, videos, targetVideo, prompt, reference, reason, adapted, useFrames, modified: modified.length };
}

export type AnalysisCache = Map<string, Awaited<ReturnType<typeof reversePrompt>>>;

export function needsReverse(shot: Shot) {
  return !shot.prompt.trim() && !shot.elements?.length && (shot.mode ?? "edit") === "edit";
}

// 参考图按实际发送顺序记录，同名元素换图后即使文字没变，也要提示重做。
function inputKey(shot: Shot, plan: ReturnType<typeof generationPlan>) {
  return JSON.stringify([shot.mode ?? "edit", plan.useFrames, shot.targetDuration, plan.targetVideo, ...plan.images.map(item => item.path)]);
}

export function isOutdated(shot: Shot) {
  const current = shot.versions.find(item => item.path === shot.selectedPath);
  if (!current || shot.pending) return false;
  const plan = generationPlan(shot);
  return !!shot.retry || current.prompt !== plan.prompt || (current.inputKey !== undefined && current.inputKey !== inputKey(shot, plan))
    || (shot.targetDuration !== undefined && current.duration !== shot.targetDuration);
}

function referenceMode(model: VideoModel, images: number, videos: number): VideoRequest["mode"] {
  const modes = model.mode ?? [];
  if (!videos && !images) {
    if (modes.includes("text")) return "text";
    if (!modes.length) return;
    throw new Error("当前模型不支持文生视频，请添加替换图或选择支持文生视频的模型");
  }
  // 素材数量必须同时满足同一档混合参考。替换图描述元素，不能自动拿来锁定首尾画面。
  const mixed = modes.find(mode => {
    if (!Array.isArray(mode)) return false;
    const limit = (kind: string) => Number(mode.find(entry => entry.startsWith(kind + "Reference:"))?.split(":")[1] ?? 0);
    return limit("image") >= images && limit("video") >= videos;
  });
  if (mixed) return mixed as VideoRequest["mode"];
  if (!videos && images === 1 && modes.includes("singleImage")) return "singleImage";
  const need = [videos && `${videos} 段视频`, images && `${images} 张图片`].filter(Boolean).join("和");
  throw new Error(`当前模型不支持${need}作为参考，请调整替换素材或选择支持对应参考的模型`);
}

// 只有手动勾选原片参考时，才按原有模型能力选择首尾帧或单图。
function sampleInput(model: VideoModel, shot: ShotInput): { reference: string; fields: Partial<VideoRequest> } {
  const modes = model.mode ?? [];
  const pair = modes.find(mode => mode === "startEndRequired" || mode === "endFrameOptional" || mode === "startFrameOptional");
  if (pair && shot.samples.length >= 2) {
    return { reference: "首尾帧", fields: {
      mode: pair, firstFrame: imageFile(shot.samples[0].path), lastFrame: imageFile(shot.samples[shot.samples.length - 1].path),
      referenceOrder: [{ type: "firstFrame" }, { type: "lastFrame" }],
    } };
  }
  const frame = imageFile(shot.image);
  if (modes.includes("endFrameOptional")) {
    return { reference: "首帧", fields: { mode: "endFrameOptional", firstFrame: frame, referenceOrder: [{ type: "firstFrame" }] } };
  }
  if (modes.includes("startFrameOptional")) {
    return { reference: "尾帧", fields: { mode: "startFrameOptional", lastFrame: frame, referenceOrder: [{ type: "lastFrame" }] } };
  }
  const mode = modes.length ? referenceMode(model, 1, 0) : undefined;
  return { reference: "分镜图", fields: { mode, images: [frame], referenceOrder: [{ type: "image", index: 0 }] } };
}

async function videoReferences(model: VideoModel, shot: Shot, plan: ReturnType<typeof generationPlan>, getClip: () => Promise<string>) {
  if (plan.useFrames) return sampleInput(model, shot);
  const { images, targetVideo, reference } = plan;
  const mode = referenceMode(model, images.length, plan.videos);
  const videos: NonNullable<VideoRequest["videos"]> = [];
  if (plan.videos) videos.push({ path: await getClip(), mimeType: "video/mp4" });
  if (targetVideo) videos.push({ path: targetVideo, mimeType: "video/mp4" });
  return { reference, fields: {
    mode, images: images.length ? images : undefined, videos: videos.length ? videos : undefined,
    referenceOrder: [
      ...images.map((_, index) => ({ type: "image" as const, index })),
      ...videos.map((_, index) => ({ type: "video" as const, index })),
    ],
  } };
}

class SettledError extends Error {}

export function isShotSettled(error: unknown) {
  return error instanceof SettledError;
}

async function waitForShot(ai: PanelAi, directory: string, task: VideoTask, signal: AbortSignal, request?: VideoRequest): Promise<VideoVersion[]> {
  const { taskId } = task;
  let failed = false;
  const options: NonNullable<Parameters<PanelAi["generateVideo"]>[2]> = {
    taskId,
    onStatus(status) {
      if (status.taskId !== taskId || status.nodeId || status.canvasPath) throw new Error("视频任务归属不匹配");
      // 任务中断或查不到编号时可能已经计费，保留原编号待核实。
      failed = !!status.result && status.result.code !== 404 && (status.state === "failed" || status.state === "cancelled");
    },
  };
  try {
    const results = request ? await ai.generateVideo(request, signal, options) : await ai.resumeMedia(directory, taskId, signal, options);
    if (!results.length || results.some(item => item.mediaType !== "video" || !/^assets\/videos\/[\w-]+\.[a-z0-9]+$/i.test(item.path))) {
      throw new Error("模型未返回有效的项目视频，请核实任务结果");
    }
    return results.map(({ path }) => ({ ...task, path }));
  } catch (error) {
    if (failed || (error as { mediaTaskRejected?: boolean })?.mediaTaskRejected) {
      throw new SettledError(error instanceof Error ? error.message : "视频生成失败", { cause: error });
    }
    throw error;
  }
}

export async function resolveModel(ai: PanelAi, model: PanelModelChoice, signal: AbortSignal) {
  const { providerId, modelId } = model;
  const models = await ai.getMediaModels(signal);
  const selected = models.find(item => item.type === "video" && item.providerId === providerId
    && (providerId === "multiTenant" ? item.routeId ?? item.modelId : item.modelId) === modelId);
  if (!selected) throw new Error("视频模型不可用，请重新选择");
  return selected;
}

export async function prepareShot(ai: PanelAi, directory: string, model: PanelModelChoice, selected: VideoModel, shot: Shot,
  signal: AbortSignal, getClip: () => Promise<string>) {
  signal.throwIfAborted();
  checkShot(shot);
  const plan = generationPlan(shot);
  if (plan.reason) throw new Error(plan.reason);
  const { prompt } = plan;
  const { providerId, modelId } = model;
  const format = videoFormat(ai, selected, model, shot.end - shot.start, shot.targetDuration);
  const { reference, fields } = await videoReferences(selected, shot, plan, getClip);
  signal.throwIfAborted();
  const request: VideoRequest = {
    directory, outputDirectory: "assets/videos", providerId, modelId, prompt, ...format, ...fields,
    generateAudio: selected.audio === "optional" ? false : selected.audio,
  };
  const settings = { model: selected.label || modelId, prompt, ...format, reference, inputKey: inputKey(shot, plan) };
  return { request, settings };
}

export type PreparedShot = Awaited<ReturnType<typeof prepareShot>>;

export async function submitShot(ai: PanelAi, directory: string, prepared: PreparedShot, signal: AbortSignal,
  onPending: (task: VideoTask) => Promise<void>): Promise<VideoVersion[]> {
  signal.throwIfAborted();
  const task = { taskId: crypto.randomUUID(), createdAt: Date.now(), ...prepared.settings };
  await onPending(task);
  if (signal.aborted) throw new SettledError("视频任务已在提交前停止");
  return waitForShot(ai, directory, task, signal, prepared.request);
}

export function resumeShot(ai: PanelAi, directory: string, task: VideoTask, signal: AbortSignal): Promise<VideoVersion[]> {
  return waitForShot(ai, directory, task, signal);
}
