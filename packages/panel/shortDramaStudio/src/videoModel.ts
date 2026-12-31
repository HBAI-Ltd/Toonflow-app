import type { PanelAi } from "@toonflow/panel-scaffold/runtime";
import { referenceLimit } from "./mentions";
import type { StudioContext } from "./studioTypes";

type Model = Awaited<ReturnType<PanelAi["getMediaModels"]>>[number];
type Mode = NonNullable<Model["mode"]>[number];
type Request = Parameters<PanelAi["generateVideo"]>[0];

export async function videoModel(ctx: StudioContext) {
  const selected = ctx.models.video;
  if (!selected) return;
  const models = await ctx.ai.getMediaModels(ctx.signal);
  const model = models.find(item => item.type === "video" && item.providerId === selected.providerId
    && (item.providerId === "multiTenant" ? item.routeId ?? item.modelId : item.modelId) === selected.modelId);
  if (!model) throw new Error("视频模型不可用，请重新选择");
  return model;
}

function referenceLimits(mode: Mode) {
  if (Array.isArray(mode)) {
    const count = (type: string) => Number(mode.find(item => item.startsWith(type + "Reference:"))?.split(":")[1] ?? 0);
    return { images: count("image"), audios: count("audio") };
  }
  if (mode === "singleImage") return { images: 1, audios: 0 };
  if (["startEndRequired", "endFrameOptional", "startFrameOptional"].includes(mode)) return { images: 2, audios: 0 };
  return { images: 0, audios: 0 };
}

export function promptLimits(model?: Model) {
  // 取同一个模式的配额，避免把互斥模式的图片和声音上限拼在一起。
  const limits = model?.mode?.map(mode => ({ mode, ...referenceLimits(mode) }))
    .sort((a, b) => b.images - a.images || b.audios - a.audios || Number(Array.isArray(b.mode)) - Number(Array.isArray(a.mode)))[0];
  const mode = limits?.mode;
  let hint = "";
  if (mode === "startEndRequired") hint = "使用图片时必须恰好两张，按首次引用顺序分别作为首帧和尾帧。";
  if (mode === "endFrameOptional") hint = "第一张图作为首帧，第二张图可选，作为尾帧。";
  if (mode === "startFrameOptional") hint = "只用一张图时作为尾帧。两张图按首帧、尾帧顺序引用。";
  return {
    maxImageCount: String(Math.min(limits?.images ?? referenceLimit, referenceLimit)),
    maxAudioCount: String(Math.min(limits?.audios ?? 3, referenceLimit)),
    maxVideoCount: "0",
    maxReferenceCount: String(referenceLimit), referenceMode: hint,
  };
}

export function referenceMode(model: Model, images: number, audios: number): Request["mode"] {
  const modes = model.mode;
  if (!modes?.length) {
    if (images > 9 || audios > 3) throw new Error("最多支持 9 张参考图和 3 段音色");
    return;
  }
  const matches = modes.filter(mode => {
    if (mode === "text") return images + audios === 0;
    const limits = referenceLimits(mode);
    if (!images && !audios || images > limits.images || audios > limits.audios) return false;
    return mode !== "startEndRequired" || images === 2;
  });
  const mode = matches.find(Array.isArray) ?? matches.find(item => item === "singleImage") ?? matches[0];
  if (!mode) throw new Error("当前视频模型不支持 " + images + " 张参考图和 " + audios + " 段音色，请调整引用或更换模型");
  return mode as Request["mode"];
}
