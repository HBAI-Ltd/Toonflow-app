import { z } from "@toonflow/nodes-scaffold/runtime";

// 日期格式化只接受有效的毫秒时间戳。旧任务可能没有结束时间或请求记录。
const timestamp = z.number().int().nonnegative().max(8_640_000_000_000_000);
const logEntry = z.discriminatedUnion("type", [
  z.object({ type: z.literal("stage"), at: timestamp, stage: z.string() }),
  z.object({
    type: z.literal("request"), at: timestamp, method: z.string(), url: z.string(),
    status: z.number(), ms: z.number().nonnegative(), ids: z.record(z.string(), z.string()).optional(),
    repeat: z.number().int().positive().optional(), lastAt: timestamp.optional(),
  }),
]);

export const generationLogSchema = z.object({
  toonflowTaskLog: z.literal(true),
  taskId: z.string(),
  providerId: z.string(),
  modelId: z.string(),
  startedAt: timestamp,
  endedAt: timestamp.optional(),
  state: z.string(),
  message: z.string().optional(),
  providerTaskId: z.string().optional(),
  entries: z.array(logEntry),
});
export type GenerationLogEntry = z.infer<typeof logEntry>;
export type GenerationLog = z.infer<typeof generationLogSchema>;

/** 生成结果 `video<任务编号><序号>.<扩展名>` 的日志是同一文件夹里的 `video<任务编号>.log.json`；上传、替换或剪辑得到的视频没有日志。 */
export function getGenerationLogPath(url: string) {
  const match = /^(.*\/video[0-9a-f]{32})\d+\.[a-z0-9]+$/i.exec(url.replaceAll("\\", "/"));
  return match ? `${match[1]}.log.json` : undefined;
}

/** 按整秒显示的耗时：14s、2m05s、1h02m。 */
export function formatElapsed(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m${String(seconds % 60).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, "0")}m`;
}

/** 明细里的耗时，不到 10 秒时精确到毫秒或十分之一秒。 */
export function formatDuration(ms: number) {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
  if (ms < 10000) return `${(ms / 1000).toFixed(1)}s`;
  return formatElapsed(ms);
}
