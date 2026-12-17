import { locale } from "@toonflow/i18n/vue";
import { ref, shallowRef } from "vue";
import { publicWeb } from "@/stores/multiTenant";

// 页面的公共事件流（服务端 /api/events），一个页面一条：连上后服务端先发 ready 给出流编号，之后按频道推送，
// 协同、FFmpeg、素材库、余额、MCP 控制各收自己的频道。要订阅的功能（协同、余额、MCP 控制）带着流编号去订阅，编号换了就重新订阅。
// ACT: 浏览器对同一地址最多 6 条 HTTP/1.1 连接，原先各功能各开一条，开到第 3 个标签页就占满，之后所有请求都在排队。
// 新增推送走这里的频道，不再另开长连接。
export type PageStream = { stream: string; collab: boolean };
/** 当前连着的事件流；连接中或断开期间为 undefined，重连后换成新的编号。 */
export const pageStream = shallowRef<PageStream>();
/** 连接失败或断开过；重新连上后恢复。 */
export const pageStreamError = ref(false);
const listeners = new Map<string, Set<(data: unknown) => void>>();
let started = false;

/** 收一个频道的消息，返回取消函数；第一次调用时连上事件流，之后随页面常驻。 */
export function onPageEvent<T>(channel: string, listener: (data: T) => void) {
  const channelListeners = listeners.get(channel) ?? new Set();
  listeners.set(channel, channelListeners);
  const entry = listener as (data: unknown) => void;
  channelListeners.add(entry);
  // 多租户仅由协作频道开启事件流，其他单机功能不主动连接。
  if (!publicWeb.value || channel === "collab") start();
  return () => { channelListeners.delete(entry); };
}

function dispatch(channel: string, data: unknown) {
  if (channel === "ready") {
    pageStream.value = data as PageStream;
    pageStreamError.value = false;
  }
  for (const listener of listeners.get(channel) ?? []) {
    try { listener(data); } catch (error) { console.error(`页面事件处理失败（${channel}）`, error); }
  }
}

// 返回 false 表示服务端不开放，不再重试。
async function listen() {
  const response = await fetch("/api/events", { headers: { "x-toonflow-workspace": "1", "Accept-Language": locale.value } });
  if (response.status >= 400 && response.status < 500) return false;
  if (!response.ok || !response.body) throw new Error(`页面事件流连接失败（${response.status}）`);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  let channel = "";
  let data: string[] = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return true;
      pending += value;
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const rawLine of lines) {
        const line = rawLine.replace(/\r$/, "");
        if (line.startsWith("event:")) channel = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
        else if (!line) {
          if (data.length) dispatch(channel, JSON.parse(data.join("\n")));
          channel = "";
          data = [];
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function start() {
  if (started) return;
  started = true;
  void (async () => {
    while (true) {
      let retry = true;
      try {
        retry = await listen();
      } catch (error) {
        console.warn("页面事件流已中断", error);
      } finally {
        pageStream.value = undefined;
        pageStreamError.value = true;
      }
      if (!retry) break;
      await new Promise(resolve => setTimeout(resolve, 3000));
    }
  })();
}
