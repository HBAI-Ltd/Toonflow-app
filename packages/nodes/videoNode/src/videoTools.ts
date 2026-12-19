import type { MediaTool, MediaToolContext, MediaToolResult, MediaToolRunner } from "@toonflow/node-shared/mediaTools";
import { getPlatformName } from "@toonflow/node-shared/groupNodeModels";
import { runMediaJob } from "@toonflow/node-shared/mediaModelJob";
import { modelVideoTools, runVideoModel } from "./videoInterpolation";
import { processingTools, runVideoJob } from "./videoJobs";
import { prepareJob, type VideoToolContext } from "./videoToolJob";
import { renderText } from "./videoText";
import { runPicture } from "./videoPicture";
import { withControls } from "./videoToolMenu";

const videoProcessingTools = processingTools.filter(tool => !tool.sourceMimeTypes || tool.sourceMimeTypes.includes("video/*"));
export const audioSourceTools = processingTools.filter(tool => tool.sourceMimeTypes?.includes("audio/*")).map(withControls);
export const runAudioSourceTool: MediaToolRunner = (id, context) => {
  if (!context.source.mimeType.startsWith("audio/") || !audioSourceTools.some(tool => tool.id === id)) throw new Error("请选择音频素材");
  return runVideoTool(id, context);
};

const menuOrder = new Map([
  "split-video", "merge-video", "add-intro-image-to-video", "remove-silence", "fade-video",
  "speed-video", "reverse-video", "freeze-video", "stop-motion", "loop-video", "boomerang-video", "blendLoop",
  "crop-video", "reframe", "resize-video", "rotate-video",
  "adjust-video", "upscale", "rifeInterpolation", "video-stabilizer", "deflicker",
  "pixelate-video", "trackTarget", "eraseObject", "remove-video-watermark", "patchGoodFrame", "repairBadFrame",
  "green-screen-editor", "portraitMatting", "blurBackground", "cleanBackground", "add-text-to-video", "add-photo-to-video", "picture-in-picture", "split-screen-video",
  "add-subtitles", "readSubtitles", "restoreSubtitles", "cleanPlate", "alignSubtitleTiming",
  "change-volume", "add-audio-to-video", "audio-video-sync", "video-voice-changer",
].map((id, index) => [id, index]));
export const videoTools: MediaTool[] = [...videoProcessingTools, ...modelVideoTools].map(withControls)
  .sort((a, b) => (menuOrder.get(a.id) ?? menuOrder.size) - (menuOrder.get(b.id) ?? menuOrder.size));

export async function runVideoTool(toolId: string, context: MediaToolContext): Promise<MediaToolResult[]> {
  const modelTool = modelVideoTools.find(tool => tool.id === toolId);
  if (modelTool) return runVideoModel(modelTool, context);
  const platform = !!getPlatformName();
  const { directory, source, outputDirectory: output, values, signal, reportProgress } = context;
  const endpoint = "/api/workspaces/processMedia";
  let attachments = context.attachments;
  // 文字依赖浏览器字体，字幕校时直接写 VTT。这两步只从服务器获取媒体信息。
  if (toolId === "alignSubtitleTiming" || toolId === "add-text-to-video") {
    const local: VideoToolContext = platform ? { ...context, probe: path => runMediaJob(endpoint, {
      directory, source: path, output: "", options: { action: "probe" },
    }, signal) } : context;
    if (toolId === "alignSubtitleTiming") return runVideoJob(toolId, local);
    const job = await prepareJob(processingTools.find(tool => tool.id === toolId)!, local);
    attachments = [await renderText(job)];
    if (!platform) return runPicture(toolId, { ...job, attachments });
  }
  if (!platform) return runVideoJob(toolId, context);
  return runMediaJob<MediaToolResult[]>(endpoint, {
    directory, source: source.url, output, options: { action: "video", id: toolId, values, attachments },
  }, signal, reportProgress);
}
