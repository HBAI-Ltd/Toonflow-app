import { Router } from "express";
import type { Request } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { errorFromCause, success } from "@/lib/responseFormat";
import { trackRouteWrite } from "@/utils/multiTenant/transfer";
import u from "@/utils";

export const mediaJobFields = {
  directory: z.string().min(1).max(4096),
  requestId: z.uuid(),
  source: z.string().min(1).max(4096),
  cancel: z.boolean().optional(),
};
type Progress = (completed: number, total: number) => void;
type Processor<T> = (root: string, source: string, output: string, options: T,
  onProgress: Progress, signal: AbortSignal) => Promise<void>;

export function mediaModelRoute<T>(optionsSchema: z.ZodType<T> | undefined, processMedia: Processor<T>) {
  const fields = { ...mediaJobFields, output: z.string().min(1).max(4096) };
  return mediaJobRoute(z.object(optionsSchema ? { ...fields, options: optionsSchema } : fields), (req, root, progress, signal) =>
    u.withModelFile(req, root, signal, (directory, source, active) =>
      processMedia(directory, source, req.body.output, req.body.options, progress, active), req.body.output));
}

type MediaJobSchema = z.ZodObject<{ directory: z.ZodType<string>; requestId: z.ZodType<string>; cancel: z.ZodType<boolean | undefined> }>;

export function mediaJobRoute(schema: MediaJobSchema, run: (req: Request, root: string, progress: Progress, signal: AbortSignal) => Promise<object | void>) {
  const requests = new Map<string, { controller: AbortController; finished: Promise<void> }>();
  return Router().post("/", validateFields(schema.shape), trackRouteWrite(async (req, res) => {
    u.mcpControl.assertAppRequest(req);
    const { directory, requestId, cancel } = schema.parse(req.body);
    const root = await u.workspace.resolveWorkspace(req, directory);
    const key = [u.multiTenant.requestIdentity(req)?.id, u.multiTenant.isEnabled() ? directory : root, requestId].join("\0");
    const active = requests.get(key);
    if (cancel) {
      active?.controller.abort();
      await active?.finished;
      res.json(success());
      return;
    }
    if (active) throw Object.assign(new Error("请求已在执行"), { status: 409 });
    const controller = new AbortController();
    const finished = Promise.withResolvers<void>();
    requests.set(key, { controller, finished: finished.promise });
    const abort = () => controller.abort();
    res.once("close", abort);
    req.once("aborted", abort);
    req.socket.once("close", abort);
    const send = (type: string, data: object) => {
      if (!res.destroyed && !res.writableEnded) res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    try {
      if (req.aborted || res.destroyed || req.socket.destroyed) return;
      res.set({ "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" });
      res.flushHeaders();
      heartbeat = setInterval(() => { if (!res.destroyed && !res.writableNeedDrain) res.write(": keepalive\n\n"); }, 10000);
      let previous = -1;
      let lastSent = 0;
      const result = await run(req, root, (completed, total) => {
        if (!total) return;
        const percent = Math.min(99, Math.floor(completed * 100 / total));
        const now = performance.now();
        if (percent <= previous || (previous >= 0 && completed < total && now - lastSent < 250) || res.writableNeedDrain) return;
        previous = percent;
        lastSent = now;
        send("progress", { completed, total });
      }, controller.signal);
      send("done", result ?? {});
    } catch (error) {
      if (!res.headersSent) throw error;
      send("error", { message: errorFromCause(error).message });
    } finally {
      clearInterval(heartbeat);
      res.off("close", abort);
      req.off("aborted", abort);
      req.socket.off("close", abort);
      requests.delete(key);
      finished.resolve();
      if (res.headersSent && !res.writableEnded) res.end();
    }
  }));
}
