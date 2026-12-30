import type { PanelAi, PanelFiles, PanelModelChoice } from "@toonflow/panel-scaffold/runtime";
import type { Asset, AssetPool } from "./assets";
import type { ClipMedia } from "./video";
import type { PromptKey, StudioPrompts } from "./studioData";

export type NodeAiTool = NonNullable<Parameters<PanelAi["generate"]>[0]["tools"]>[number];
export function modelTool(name: string, description: string, properties: Record<string, unknown>,
  execute: NodeAiTool["execute"], required = Object.keys(properties)): NodeAiTool {
  return { name, description, parameters: { type: "object", properties, required, additionalProperties: false }, execute };
}
export const textModelHint = "请先在顶栏的「视频提示词」中选择文本模型";
export const imageModelHint = "请先在顶栏选择图像模型";
export const videoModelHint = "请先在顶栏选择视频模型";
export type ModelRef = { providerId: string; modelId: string };
export type StudioModels = {
  prompt?: ModelRef & Pick<PanelModelChoice, "thinkingLevel">;
  image?: ModelRef;
  video?: ModelRef;
  imageSize?: string;
  imageRatio?: string;
  videoSize?: string;
  videoRatio?: string;
  imageStyle?: string;
  videoStyle?: string;
};

export type Clip = {
  id: string;
  content: string;
  duration: number;
  prompt: string;
  promptHistory: string[];
  refinements?: { instruction: string; before: string; result?: string; error?: string; createdAt: number }[];
  media?: ClipMedia;
  error?: string;
};

export type Episode = {
  toonflowDramaEpisode: true;
  version: 1;
  projectId: string;
  id: string;
  name: string;
  content: string;
  assetIds: number[];
  assetsReady: boolean;
  runStep?: "assets" | "split" | "prompt";
  clips: Clip[];
  error?: string;
};

export type Manifest = {
  toonflowShortDrama: true;
  version: 1;
  id: string;
  name: string;
  createdAt: number;
  styleId: string | null;
  instruction: string;
  models: StudioModels;
  episodes: string[];
};

export type ClipJob = { clips: Clip[]; kind: "prompt" | "video" | "edit"; batch?: Episode; queued?: Set<Clip> };
export type ClipBatchResult = { clips: Clip[]; success: number; failed: Clip[]; pending: Clip[]; cancelled: number };
export type ImageJob = "queued" | "generating" | "checking" | "prompt";
export type ImageSlot = (work: () => Promise<void>) => Promise<void>;
export type MediaPriceItem = { name: string; input: Parameters<PanelAi["getMediaPrice"]>[0] };
export type GenerationReview = {
  title: string;
  target: string;
  warning?: string;
  model: Awaited<ReturnType<PanelAi["getModels"]>>[number] | Awaited<ReturnType<PanelAi["getMediaModels"]>>[number];
  items?: MediaPriceItem[];
};
type EpisodeJob = { episodes: Episode[]; kind: "run" | "split"; batch?: boolean };
export interface StudioContext {
  pool: AssetPool;
  episodes: Episode[];
  files: PanelFiles;
  directory: string;
  ai: PanelAi;
  signal: AbortSignal;
  models: StudioModels;
  instruction: string;
  prompts: StudioPrompts;
  busy: boolean;
  running: Map<Episode, EpisodeJob>;
  unsavedPrompts: WeakMap<Clip, { prompt: string; conflict: boolean }>;
  jobs: Record<ClipJob["kind"], Map<Clip, ClipJob>>;
  batchResults: Record<"prompt" | "video", WeakMap<Episode, ClipBatchResult>>;
  imageJobs: Map<number, ImageJob>;
  runImages(assets: Asset[], prepare: (job: StudioContext, batch: Asset[], inSlot: ImageSlot) =>
    Promise<((asset: Asset) => Promise<void>) | undefined>): Promise<void>;
  stopImages(): void;
  run(action: (job: StudioContext) => Promise<void>, scope?: "quiet" | "independent" | ClipJob | EpisodeJob): Promise<void>;
  stop(): void;
  stopEdit(): void;
  commitClip(action: () => Promise<void>): Promise<void>;
  savePool(change: () => Partial<AssetPool>): Promise<void>;
  saveEpisode(episode: Episode): Promise<void>;
  reloadDocument(episode?: Episode): Promise<void>;
  confirmText(title: string, target: string, warning?: string): Promise<boolean>;
  confirmMedia(review: GenerationReview & { items: MediaPriceItem[] }): Promise<boolean>;
  generate(key: PromptKey, prompt: string, tools?: NodeAiTool[], variables?: Record<string, string>): Promise<string>;
}
