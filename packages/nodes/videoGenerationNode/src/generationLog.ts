export type GenerationLogEntry =
  | { type: "stage"; at: number; stage: string }
  | { type: "request"; at: number; method: string; url: string; status: number; ms: number; ids?: Record<string, string>; repeat?: number; lastAt?: number };

/** 服务端写在节点文件夹里的生成日志。 */
export type GenerationLog = {
  toonflowTaskLog: true;
  taskId: string;
  providerId: string;
  modelId: string;
  startedAt: number;
  endedAt?: number;
  state: string;
  message?: string;
  providerTaskId?: string;
  entries: GenerationLogEntry[];
};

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
