import type { PanelAi, PanelModelChoice } from "@toonflow/panel-scaffold/runtime";
import type { VideoRequest } from "./videoTasks";

export type VideoModel = Awaited<ReturnType<PanelAi["getMediaModels"]>>[number];
type ImageReference = NonNullable<VideoRequest["firstFrame"]>;

export async function selectedVideoModel(ai: PanelAi, choice: PanelModelChoice, signal: AbortSignal) {
  const models = await ai.getMediaModels(signal);
  const model = models.find(item => item.type === "video" && item.providerId === choice.providerId
    && (item.providerId === "multiTenant" ? item.routeId ?? item.modelId : item.modelId) === choice.modelId);
  if (!model) throw new Error("视频模型不可用，请重新选择");
  return model;
}

export function videoDurations(ai: PanelAi, model: VideoModel, choice: PanelModelChoice) {
  const mappings = model.durationResolutionMap ?? [];
  const durations = new Set(mappings.flatMap(row => row.duration));
  return [...durations].filter(duration => {
    const ratios = ai.getVideoRatios(mappings, duration, choice.size);
    return choice.ratio ? ratios.includes(choice.ratio) : ratios.length > 0;
  }).sort((a, b) => a - b);
}

// 商品图优先作为普通参考。仅在模型要求时按选择顺序传首帧和尾帧。
export function videoMode(model: VideoModel, count: number): VideoRequest["mode"] {
  if (!model.mode?.length) return;
  const matches = model.mode.filter(mode => {
    if (!count) return mode === "text";
    if (Array.isArray(mode)) return count <= Number(mode.find(item => item.startsWith("imageReference:"))?.split(":")[1] ?? 0);
    if (mode === "singleImage") return count === 1;
    if (mode === "startEndRequired") return count === 2;
    return (mode === "endFrameOptional" || mode === "startFrameOptional") && count <= 2;
  });
  return (matches.find(Array.isArray) ?? matches.find(mode => mode === "singleImage")
    ?? matches.find(mode => mode === "endFrameOptional") ?? matches[0]) as VideoRequest["mode"];
}

export function imageFields(mode: VideoRequest["mode"], images: ImageReference[]): Pick<VideoRequest, "firstFrame" | "lastFrame" | "images" | "referenceOrder"> {
  if (mode === "startFrameOptional" && images.length === 1) {
    return { lastFrame: images[0], referenceOrder: [{ type: "lastFrame" }] };
  }
  if (mode === "startEndRequired" || mode === "endFrameOptional" || mode === "startFrameOptional") {
    return { firstFrame: images[0], lastFrame: images[1], referenceOrder: images.map((_, i) => ({ type: i ? "lastFrame" : "firstFrame" })) };
  }
  return images.length ? { images, referenceOrder: images.map((_, index) => ({ type: "image", index })) } : {};
}
