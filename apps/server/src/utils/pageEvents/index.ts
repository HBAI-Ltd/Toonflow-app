import { randomUUID } from "node:crypto";
import type { Response } from "express";

// 每个页面一条事件流：连上后先发 ready 给出流编号，各功能按频道往里写，页面按频道分给各功能。
// FFmpeg、素材库的通知由接口直接推送；协同、余额、MCP 控制由页面带着流编号去订阅，流断开时各自清理。
// ACT: 浏览器对同一地址最多 6 条 HTTP/1.1 连接，原先每个功能各开一条流，开到第 3 个标签页就占满，之后所有请求都在排队。
// 新增推送用这里的频道，不再另开长连接。
export type PageStream = { id: string; closed: boolean; send(channel: string, data: unknown): void; onClose(listener: () => void): void };
const streams = new Map<string, PageStream>();

export function open(response: Response, ready: Record<string, unknown>) {
  const listeners = new Set<() => void>();
  const stream: PageStream = {
    id: randomUUID(),
    closed: false,
    send(channel, data) {
      if (!response.destroyed && !response.writableEnded) response.write(`event: ${channel}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    onClose(listener) {
      if (stream.closed) listener();
      else listeners.add(listener);
    },
  };
  streams.set(stream.id, stream);
  const heartbeat = setInterval(() => { if (!response.destroyed && !response.writableNeedDrain) response.write(": keepalive\n\n"); }, 20000);
  const close = () => {
    if (stream.closed) return;
    stream.closed = true;
    clearInterval(heartbeat);
    streams.delete(stream.id);
    for (const listener of listeners) {
      try { listener(); } catch (error) { console.error("页面事件流清理失败", error); }
    }
  };
  response.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" });
  response.flushHeaders();
  stream.send("ready", { ...ready, stream: stream.id });
  response.once("close", close);
  response.socket?.once("close", close);
  if (response.destroyed) close();
  return stream;
}

export function get(id: string) {
  const stream = streams.get(id);
  if (!stream) throw Object.assign(new Error("页面事件流已断开，请等待重新连接"), { status: 409 });
  return stream;
}
