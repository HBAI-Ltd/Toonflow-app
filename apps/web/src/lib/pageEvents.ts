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
export const pageStreamDenied = ref(false);
const listeners = new Map<string, Set<(data: unknown) => void>>();
let started = false;
let connection: AbortController | undefined;

/** 上传链路可能先于事件流中断。只结束当前连接，由原循环统一重连。 */
export function requestPageReconnect() {
  if (!publicWeb.value || !connection) return;
  pageStream.value = undefined;
  pageStreamError.value = true;
  connection.abort();
}

/** 收一个频道的消息，返回取消函数；第一次调用时连上事件流，之后随页面常驻。 */
export function onPageEvent<T>(channel: string, listener: (data: T) => void) {
  const channelListeners = listeners.get(channel) ?? new Set();
  listeners.set(channel, channelListeners);
  const entry = listener as (data: unknown) => void;
  channelListeners.add(entry);
  // 多租户仅由协作和素材库开启事件流，其他单机功能不主动连接。
  if (!publicWeb.value || channel === "collab" || channel === "assets") start();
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
async function listen(signal: AbortSignal) {
  const connecting = publicWeb.value ? setTimeout(requestPageReconnect, 15000) : undefined;
  const response = await fetch("/api/events", { signal, headers: { "x-toonflow-workspace": "1", "Accept-Language": locale.value } })
    .finally(() => clearTimeout(connecting));
  if (response.status >= 400 && response.status < 500 && ![408, 429].includes(response.status)) return false;
  if (!response.ok || !response.body) throw new Error(`页面事件流连接失败（${response.status}）`);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  // 服务端每 20 秒发送心跳。代理或网络静默中断时浏览器未必触发 offline。
  let idle: ReturnType<typeof setTimeout> | undefined;
  let pending = "";
  let channel = "";
  let data: string[] = [];
  try {
    while (true) {
      if (publicWeb.value) idle = setTimeout(requestPageReconnect, 45000);
      const { value, done } = await reader.read();
      clearTimeout(idle);
      if (done || signal.aborted) return true;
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
    clearTimeout(idle);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function start() {
  if (started) return;
  started = true;
  if (publicWeb.value) {
    window.addEventListener("offline", requestPageReconnect);
    window.addEventListener("pageshow", event => { if (event.persisted) requestPageReconnect(); });
  }
  void (async () => {
    while (true) {
      let retry = true;
      connection = new AbortController();
      try {
        retry = await listen(connection.signal);
      } catch (error) {
        if (!connection.signal.aborted) console.warn("页面事件流已中断", error);
      } finally {
        connection = undefined;
        pageStreamDenied.value = !retry;
        pageStream.value = undefined;
        pageStreamError.value = true;
      }
      if (!retry) break;
      await new Promise<void>(resolve => {
        const resume = () => {
          clearTimeout(timer);
          window.removeEventListener("online", resume);
          resolve();
        };
        const timer = setTimeout(resume, 3000);
        if (publicWeb.value) window.addEventListener("online", resume);
      });
    }
  })();
}
