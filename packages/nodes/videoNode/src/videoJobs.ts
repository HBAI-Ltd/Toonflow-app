import type { MediaTool } from "@toonflow/node-shared/mediaToolTypes";
import { pictureTools, runPicture } from "./videoPicture";
import { runSound, soundTools } from "./videoSound";
import { runTimeline, timelineTools } from "./videoTimeline";
import { prepareJob, type VideoRunner, type VideoToolContext } from "./videoToolJob";
import { productionVideoTools, runProductionTool } from "./videoProductionTools";

export { composeVideo, maxComposeClips, validCompositionPaths } from "./videoTimeline";

const sections: [MediaTool[], VideoRunner][] = [
  [timelineTools, runTimeline], [pictureTools, runPicture], [soundTools, runSound], [productionVideoTools, runProductionTool],
];
export const processingTools = sections.flatMap(([tools]) => tools);

export async function runVideoJob(id: string, context: VideoToolContext) {
  for (const [tools, run] of sections) {
    const tool = tools.find(tool => tool.id === id);
    if (!tool) continue;
    if (!context.workspace) {
      const textLayer = id === "add-text-to-video";
      const count = context.attachments.length;
      const maximum = tool.multiple ? 63 : tool.accept || textLayer ? 1 : 0;
      if (id === "alignSubtitleTiming" || count > maximum || (textLayer && count !== 1)
        || Object.keys(context.values).some(key => !tool.fields?.some(field => field.key === key))) {
        throw new Error("视频处理参数无效");
      }
    }
    const job = await prepareJob(tool, context);
    if (!context.workspace) {
      if (id === "resize-video" && job.n("width") * job.n("height") > 33554432) throw new Error("输出画面尺寸过大");
    }
    return run(id, job);
  }
  throw new Error("未知的视频处理工具");
}
