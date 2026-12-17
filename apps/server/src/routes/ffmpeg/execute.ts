import { Router } from "express";
import { z } from "zod";
import type { BrowserFfmpegRequest, FfmpegRemoteEvent } from "@toonflow/ffmpeg";
import { validateFields } from "@/lib/middleware";
import { errorFromCause, success } from "@/lib/responseFormat";
import u from "@/utils";
import { validationOptions } from "@/lib/i18n";

const callSchema = z.object({
  method: z.string().min(1).max(64), args: z.array(z.json()).max(128),
  undefinedArgs: z.array(z.number().int().min(0).max(127)).max(128).optional(),
}).strict();
const inputSchema = z.object({
  requestId: z.uuid(),
  directory: z.string().min(1).max(4096),
  options: z.object({
    source: z.string().min(1).max(4096).optional(),
    cwd: z.string().min(1).max(4096).optional(),
    niceness: z.number().int().min(-20).max(20).optional(),
    priority: z.number().int().min(-20).max(20).optional(),
    stdoutLines: z.number().int().nonnegative().optional(),
    timeout: z.number().nonnegative().optional(),
  }).strict(),
  calls: z.array(callSchema).max(2048),
  operation: callSchema,
});
// ACT: Bun 的静默 SSE 不保证触发断开事件；显式取消复用本接口和单进程会话状态。
const requests = new Map<string, { controller: AbortController; finished: Promise<void> }>();

export default Router().post("/", validateFields(inputSchema.shape), async (req, res) => {
  u.mcpControl.assertAppRequest(req);
  const input = inputSchema.parse(req.body, validationOptions()) as BrowserFfmpegRequest;
  const cwd = await u.workspace.resolveWorkspace(req, input.directory);
  const requestKey = `${cwd}\0${input.requestId}`;
  if (input.operation.method === "cancel") {
    const active = requests.get(requestKey);
    active?.controller.abort();
    await active?.finished;
    res.json(success());
    return;
  }
  const controller = new AbortController();
  const finished = Promise.withResolvers<void>();
  if (input.operation.method !== "prepare") {
    if (requests.has(requestKey)) throw Object.assign(new Error("FFmpeg 请求已在执行"), { status: 409 });
    requests.set(requestKey, { controller, finished: finished.promise });
  }
  const close = () => controller.abort();
  res.once("close", close);
  req.once("aborted", close);
  req.socket.once("close", close);
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  const send = (event: FfmpegRemoteEvent) => {
    const failure = event.event === "error" ? event.args[0] as { name?: unknown; message?: unknown; code?: unknown } | undefined : undefined;
    if (failure && typeof failure.message === "string") {
      // 说明与 JSON 报错同一套（文件错误码换成中文，多租户下不带服务端路径）；只下发名称、说明和错误码，不带原错误上的路径等字段。
      const details = { name: typeof failure.name === "string" ? failure.name : "Error", message: errorFromCause(failure).message,
        ...(failure.code === undefined ? {} : { code: failure.code }) };
      event = { ...event, args: [details, ...event.args.slice(1)] };
    }
    if (!res.destroyed) res.write(`data: ${JSON.stringify(event)}\n\n`);
  };
  try {
    const paths = await u.ffmpeg.prepareWorkspaceFfmpeg(controller.signal);
    if (input.operation.method === "prepare") {
      res.json(success());
      return;
    }
    res.set({ "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" });
    res.flushHeaders();
    heartbeat = setInterval(() => { if (!res.destroyed) res.write(": keepalive\n\n"); }, 1000);
    await u.ffmpeg.executeWorkspaceFfmpeg(cwd, input, send, controller.signal, paths);
    res.end();
  } catch (error) {
    if (!res.headersSent) throw error;
    send({ event: "error", args: [error instanceof Error ? error : new Error(String(error))] });
    res.end();
  } finally {
    if (requests.get(requestKey)?.controller === controller) requests.delete(requestKey);
    clearInterval(heartbeat);
    res.off("close", close);
    req.off("aborted", close);
    req.socket.off("close", close);
    finished.resolve();
  }
});
