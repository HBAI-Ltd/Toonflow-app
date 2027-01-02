import { randomUUID } from "node:crypto";

const sensitiveKey = /(api[-_]?key|token|password|secret|authorization|cookie|credential|private[-_]?key)/i;
const maxDepth = 4;

export function sanitizeTraceValue(value: unknown, depth = 0): unknown {
  if (depth > maxDepth) return "[truncated]";
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Error) return { name: value.name, message: value.message };
  if (Array.isArray(value)) return value.map(item => sanitizeTraceValue(item, depth + 1));
  const sanitized: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    sanitized[key] = sensitiveKey.test(key) ? "[redacted]" : sanitizeTraceValue(item, depth + 1);
  }
  return sanitized;
}

export interface TraceInput {
  domain: string;
  action: string;
  outcome: "ok" | "failed" | "blocked";
  project?: string;
  episode?: number;
  shot?: string;
  errorCode?: string;
  durationMs?: number;
  detail?: Record<string, unknown>;
  traceId?: string;
}

export function createTraceId(): string {
  return randomUUID();
}

export function trace(input: TraceInput): string {
  const traceId = input.traceId ?? createTraceId();
  const entry = {
    ts: new Date().toISOString(),
    traceId,
    domain: input.domain,
    action: input.action,
    outcome: input.outcome,
    ...(input.project ? { project: input.project } : {}),
    ...(input.episode === undefined ? {} : { episode: input.episode }),
    ...(input.shot ? { shot: input.shot } : {}),
    ...(input.errorCode ? { errorCode: input.errorCode } : {}),
    ...(input.durationMs === undefined ? {} : { durationMs: input.durationMs }),
    ...(input.detail ? { detail: sanitizeTraceValue(input.detail) } : {}),
  };
  console.log(JSON.stringify(entry));
  return traceId;
}