import type { Request, Response } from "express";
import type { BrowserStreamEvent } from "@toonflow/tool-browser/protocol";
import { errorFromCause } from "@/lib/responseFormat";

type Subscribe = (listener: (event: BrowserStreamEvent) => void) => () => void;

export function streamBrowser(req: Request, res: Response, subscribe: Subscribe) {
  if (req.aborted || res.destroyed) return;
  res.set({ "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" });
  res.flushHeaders();
  let blocked = false;
  let disposed = false;
  let pendingState: BrowserStreamEvent | undefined;
  let pendingFrame: BrowserStreamEvent | undefined;
  let unsubscribe: (() => void) | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  const close = () => {
    if (disposed) return;
    disposed = true;
    clearInterval(heartbeat);
    unsubscribe?.();
    pendingState = pendingFrame = undefined;
    res.off("drain", drain);
    res.off("close", close);
    req.off("aborted", close);
    req.socket.off("close", close);
  };
  const write = (event: BrowserStreamEvent) => {
    if (disposed) return;
    if (res.destroyed) return close();
    if (blocked) {
      // ACT: 慢客户端只保留最新状态和一帧，避免浏览器画面无限积压。
      if (event.type === "frame") pendingFrame = event;
      else {
        pendingState = event;
        pendingFrame = undefined;
      }
      return;
    }
    blocked = !res.write(`${JSON.stringify(event)}\n`);
    if (event.type === "closed" || event.type === "error") {
      close();
      res.end();
    }
  };
  const drain = () => {
    blocked = false;
    const state = pendingState;
    const frame = pendingFrame;
    pendingState = pendingFrame = undefined;
    if (state) write(state);
    if (frame) write(frame);
  };
  res.on("drain", drain);
  // Bun 的客户端断连不一定触发 res.close，保留请求和 socket 的清理入口。
  res.once("close", close);
  req.once("aborted", close);
  req.socket.once("close", close);
  try {
    unsubscribe = subscribe(write);
    if (disposed) unsubscribe();
    else heartbeat = setInterval(() => {
      if (res.destroyed) return close();
      if (!blocked) blocked = !res.write("\n");
    }, 1000);
  } catch (error) {
    write({ type: "error", message: error instanceof Error ? errorFromCause(error).message : "浏览器画面连接失败" });
    if (!res.writableEnded) res.end();
    close();
  }
}
