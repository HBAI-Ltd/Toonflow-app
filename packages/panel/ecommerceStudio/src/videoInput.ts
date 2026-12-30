import type { PanelAi, PanelModelChoice } from "@toonflow/panel-scaffold/runtime";
import type { VideoRequest } from "./videoTasks";

export type VideoModel = Awaited<ReturnType<PanelAi["getMediaModels"]>>[number];
type ImageReference = NonNullable<VideoRequest["firstFrame"]>;

function videoModelId(model: VideoModel) {
  return model.providerId === "multiTenant" ? model.routeId ?? model.modelId : model.modelId;
}

export async function selectedVideoModel(ai: PanelAi, choice: PanelModelChoice, signal: AbortSignal) {
  const models = await ai.getMediaModels(signal);
  const model = models.find(item => item.type === "video" && item.providerId === choice.providerId
    && videoModelId(item) === choice.modelId);
  if (!model) throw new Error("视频模型不可用，请重新选择");
  return model;
}

export function videoPreferences(prompt: string) {
  // ACT: 面板工具只传提示词，只读首行成片规格，避免把后续分镜的时间码当成总时长。
  const header = prompt.trim().split(/\r?\n/, 1)[0] ?? "";
  const aspect = /(?:^|[^\d])([1-9]\d?)\s*[:：]\s*([1-9]\d?)(?!\d)/.exec(header);
  const ratio = aspect ? aspect[1] + ":" + aspect[2] : header.includes("横屏") ? "16:9" : header.includes("竖屏") ? "9:16" : undefined;
  const seconds = /(?:总时长|时长|^|[，,、·\s])\s*[:：]?\s*(\d{1,4})\s*(?:秒|s\b)/i.exec(header);
  const size = /(?:^|[^\d])(\d{3,4}p|\d{1,2}k)(?![a-z\d])/i.exec(header)?.[1]?.toLowerCase();
  return { ratio, duration: Number(seconds?.[1]) || undefined, size };
}

export function matchVideoChoice(ai: PanelAi, models: VideoModel[], count: number, preferred: ReturnType<typeof videoPreferences>) {
  const videos = models.filter(model => model.type === "video");
  const compatible = videos.filter(model => !model.mode?.length || videoMode(model, count));
  let best: { model: VideoModel; choice: PanelModelChoice; matches: number } | undefined;
  // 同一行才是可同时使用的规格。匹配数相同保留目录顺序，均不支持时展示具体的素材限制。
  for (const model of compatible.length ? compatible : videos) {
    const rows = model.durationResolutionMap?.length ? model.durationResolutionMap : [undefined];
    for (const row of rows) {
      if (row && !row.duration.length) continue;
      const sizes = [...(row?.resolution ?? [])].sort((a, b) => Number.parseFloat(a) - Number.parseFloat(b));
      const ratios = ai.getVideoRatios(row ? [row] : undefined);
      const size = sizes.find(item => item.toLowerCase() === preferred.size) ?? sizes[0];
      const ratio = preferred.ratio && ratios.includes(preferred.ratio) ? preferred.ratio
        : ratios.includes("9:16") ? "9:16" : ratios[0];
      const matches = Number(!!preferred.duration && !!row?.duration.includes(preferred.duration))
        + Number(!!preferred.ratio && ratio === preferred.ratio)
        + Number(!!preferred.size && size?.toLowerCase() === preferred.size);
      if (!best || matches > best.matches) {
        best = { model, choice: { providerId: model.providerId, modelId: videoModelId(model), size, ratio }, matches };
      }
    }
  }
  return best;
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
