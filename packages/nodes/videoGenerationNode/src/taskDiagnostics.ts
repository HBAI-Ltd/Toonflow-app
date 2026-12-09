import type { NodeGenerationTask } from "@toonflow/node-shared/useNodeGeneration";

type Stage = "starting" | "prepare" | "submit" | "waitStatus" | "queued" | "running" | "download" | "save" | "paused";
type DiagnosticEvent = Record<string, unknown>;
type Phase = { stage: Stage; start: number; end?: number };

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function taskData(task: NodeGenerationTask) {
  return asRecord(task.providerData);
}

function eventsFor(task: NodeGenerationTask): DiagnosticEvent[] {
  const diagnostics = taskData(task)?.diagnostics;
  return Array.isArray(diagnostics) ? diagnostics.flatMap(value => {
    const record = asRecord(value);
    return record ? [record] : [];
  }) : [];
}

function timestamp(value: unknown) {
  return typeof value === "string" ? Date.parse(value) : NaN;
}

function isId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_.:-]{1,128}$/.test(value);
}

export function getVectronVideoTask(tasks: readonly NodeGenerationTask[]) {
  const task = tasks[0];
  return tasks.length === 1 && task?.mediaType === "video" && task.providerId === "vectronMiniMaxH3" ? task : undefined;
}

export function canKeepVectronTask(tasks: readonly NodeGenerationTask[], failure: unknown) {
  const task = getVectronVideoTask(tasks);
  const error = asRecord(failure);
  return !!task?.resumable && isId(taskData(task)?.taskId) && ["running", "interrupted"].includes(task.state)
    && (error?.mediaTaskDisconnected === true || (failure instanceof Error && failure.message.startsWith("[CLIENT_DEADLINE]")));
}

export function getVectronStage(task: NodeGenerationTask): string {
  for (const event of eventsFor(task).reverse()) {
    if (event.phase === "download" || event.upstreamStatus === "succeeded") return "下载中";
    if (event.upstreamStatus === "running" || event.upstreamStatus === "processing") return "生成中";
    if (event.upstreamStatus === "queued" || event.upstreamStatus === "pending") return "已提交 · 排队中";
  }
  return isId(taskData(task)?.taskId) ? "已提交 · 查询状态中" : "提交中";
}

export function getVectronTiming(task: NodeGenerationTask) {
  const phases: Phase[] = [];
  let downloadedAt: number | undefined;
  let endedAt: number | undefined;

  function advance(stage: Stage, time: number | undefined) {
    if (time === undefined || !Number.isFinite(time)) return;
    const previous = phases.at(-1);
    if (previous && (previous.stage === stage || time < previous.start)) return;
    if (previous) previous.end = time;
    phases.push({ stage, start: time });
  }

  advance("starting", task.startedAt);
  for (const event of eventsFor(task)) {
    const time = timestamp(event.at);
    if (!Number.isFinite(time)) continue;
    if (event.event === "start") advance("prepare", time);
    else if (event.event === "phase_start" && event.phase === "submit") advance("submit", time);
    else if (event.event === "http_response" && event.phase === "submit" && phases.at(-1)?.stage !== "submit" && typeof event.requestMs === "number") {
      advance("submit", time - event.requestMs);
    } else if (event.event === "submitted" || event.event === "resume") advance("waitStatus", time);
    else if (event.event === "upstream_status") {
      if (event.upstreamStatus === "queued" || event.upstreamStatus === "pending") advance("queued", time);
      else if (event.upstreamStatus === "running" || event.upstreamStatus === "processing") advance("running", time);
      else if (event.upstreamStatus === "succeeded") advance("download", time);
    } else if (event.event === "phase_start" && event.phase === "download") advance("download", time);
    else if (event.event === "completed") {
      downloadedAt = time;
      advance("save", time);
    } else if (event.event === "error") {
      if (task.state === "failed" || task.state === "cancelled") endedAt = time;
      else if (event.reason === "CLIENT_DEADLINE") advance("paused", time);
    }
  }

  const completedAt = task.appliedAt ?? (task.state === "succeeded" ? downloadedAt : undefined);
  const last = phases.at(-1);
  if (last?.stage === "save" && task.appliedAt === undefined && task.state === "succeeded") phases.pop();
  else if (last && (completedAt ?? endedAt) !== undefined) last.end = Math.max(last.start, (completedAt ?? endedAt)!);
  return { phases, startedAt: phases[0]?.start, completedAt, completionIsDownload: completedAt !== undefined && task.appliedAt === undefined };
}

export function getVectronIdentifiers(task: NodeGenerationTask) {
  const events = eventsFor(task);
  const taskId = taskData(task)?.taskId;
  return {
    taskId: isId(taskId) ? taskId : undefined,
    files: [...new Set(events.filter(event => event.event === "asset_uploaded").map(event => event.fileId).filter(isId))],
    requests: events.filter(event => event.event === "http_response").flatMap(event => {
      const ids = Object.entries({
        "Request ID": event.requestId, "Alternate Request ID": event.alternateRequestId,
        "Trace ID": event.traceId, Traceparent: event.traceparent,
      }).flatMap(([label, value]) => isId(value) ? [{ label, value }] : []);
      if (!ids.length) return [];
      return [{
        at: timestamp(event.at), stage: event.operation === "upload" ? "upload" : typeof event.phase === "string" ? event.phase : "",
        http: typeof event.httpStatus === "number" && Number.isInteger(event.httpStatus) ? event.httpStatus : undefined, ids,
      }];
    }),
  };
}
