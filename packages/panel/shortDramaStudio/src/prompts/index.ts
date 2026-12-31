// 基于 HBAI-Ltd/drama 01b8957c 的剧本转视频 V1，按工作室的工具参数和素材引用格式调整。
import episodeRegex from "./episodeRegex";
import extractRole from "./extractRole";
import extractScene from "./extractScene";
import extractProp from "./extractProp";
import extractAssetIds from "./extractAssetIds";
import splitScript from "./splitScript";
import assetImage from "./assetImage";
import videoPrompt from "./videoPrompt";
import refinePrompt from "./refinePrompt";

export const defaultPrompts = {
  episodeRegex,
  extractRole,
  extractScene,
  extractProp,
  extractAssetIds,
  splitScript,
  assetImage,
  videoPrompt,
  refinePrompt,
};
