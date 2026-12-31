import { z } from "zod";
import { maxComposeClips } from "@toonflow/node-video/videoJobs";
import { mediaJobFields, mediaJobRoute } from "@/lib/mediaModelRequest";
import u from "@/utils";

const time = z.number().min(0).max(86400);
const duration = z.int().min(4).max(30);
const path = z.string().min(1).max(4096);
const tool = {
  id: z.string().regex(/^[a-zA-Z][a-zA-Z0-9-]{0,63}$/),
  values: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,63}$/), z.union([z.number(), z.string().max(65536)])),
  attachments: z.array(path).max(63),
};
const pcm = z.strictObject({
  format: z.enum(["u8", "s16le", "s24le", "s32le", "f32le", "s16be", "s24be", "s32be", "f32be"]),
  sampleRate: z.int().min(1).max(384000), channels: z.int().min(1).max(32),
});
function validRetake(start: number, end: number, seconds?: number) {
  const length = Math.round((end - start) * 1000) / 1000;
  return length >= 4 && length <= 30 && (seconds === undefined || seconds === Math.round(length));
}

const options = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("probe") }),
  z.strictObject({ action: z.literal("subtitle") }),
  z.strictObject({ action: z.literal("video"), ...tool }),
  z.strictObject({ action: z.literal("compose"), attachments: z.array(path).max(maxComposeClips - 1) }),
  z.strictObject({ action: z.literal("audio"), ...tool, pcm: pcm.optional(), previewStart: time.optional() }),
  z.strictObject({ action: z.literal("slides"), count: z.int().min(1).max(300), duration: z.int().min(1).max(14400), sound: path.optional() }),
  z.strictObject({ action: z.literal("scenes"), method: z.enum(["adaptive", "content"]),
    threshold: z.number().positive().max(255), minSceneSeconds: z.number().min(0).max(60) }),
  z.strictObject({ action: z.literal("sceneFrame"), time }),
  z.strictObject({ action: z.literal("sceneSample"), time }),
  z.strictObject({ action: z.literal("sceneSamples") }),
  z.strictObject({ action: z.literal("sceneClip"), start: time, end: time }),
  z.strictObject({ action: z.literal("sceneReference"), start: time, end: time })
    .refine(({ start, end }) => end > start, "参考视频时间范围无效"),
  z.strictObject({ action: z.literal("sceneAudio") }),
  z.strictObject({ action: z.literal("retake"), start: time, end: time, stretchTo: duration })
    .refine(clip => validRetake(clip.start, clip.end, clip.stretchTo), "重拍选区应为 4–30 秒，生成时长须与选区匹配"),
  z.strictObject({ action: z.literal("splice"), replacements: z.array(z.strictObject({
    start: time, end: time, path, duration: duration.optional(),
  }).refine(clip => validRetake(clip.start, clip.end, clip.duration), "回拼片段时长与选区不匹配")).min(1).max(5) }),
]);
const projectId = z.uuid();
const input = z.strictObject({ ...mediaJobFields, output: z.string().max(512), options })
  .refine(value => u.multiTenant.isEnabled() ? projectId.safeParse(value.directory).success
    : value.options.action === "sceneSamples" || value.options.action === "sceneReference" || value.options.action === "compose",
    "当前项目或媒体处理操作无效");
export type MediaRequest = z.infer<typeof input>;

export default mediaJobRoute(input, (req, root, progress, signal) =>
  u.processWorkspaceMedia(req, root, req.body, progress, signal));
