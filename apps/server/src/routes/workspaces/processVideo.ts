import { z } from "zod";
import { mediaJobFields, mediaJobRoute } from "@/lib/mediaModelRequest";
import u from "@/utils";

const options = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("extractAudio"), audioId: z.uuidv4() }),
  z.strictObject({ action: z.literal("separate"), videoId: z.uuidv4(), audioId: z.uuidv4() }),
  z.strictObject({ action: z.literal("trim"), videoId: z.uuidv4(), start: z.number().nonnegative(), end: z.number().positive() }),
]).refine(value => value.action !== "trim" || value.start < value.end, "截取结束时间必须大于开始时间")
  .refine(value => value.action !== "separate" || value.audioId !== value.videoId, "输出节点不能相同");
export type VideoEditOptions = z.infer<typeof options>;

const input = z.strictObject({ ...mediaJobFields, directory: z.uuid(), options });
export default mediaJobRoute(input, (req, root, _, signal) =>
  u.editWorkspaceVideo(req, root, req.body.source, req.body.options, signal));
