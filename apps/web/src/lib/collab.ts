import { locale } from "@toonflow/i18n/vue";
import { effectScope, shallowReactive, shallowRef, watch, type ShallowRef } from "vue";
import { onPageEvent, pageStream, requestPageReconnect } from "@/lib/pageEvents";
import type { CanvasCommit } from "./canvasDelta";

export type CollabPayload = { type: string; [key: string]: unknown };
export type CollabEvent =
  | ({ type: "commit" } & CanvasCommit)
  | { type: "fileTree"; revision: string }
  | { type: "hello"; client: string; peer: string; name: string }
  | { type: "message"; peer: string; name: string; client: string; payload: CollabPayload }
  | { type: "join"; peer: string; name: string; older: boolean }
  | { type: "leave"; client?: string; peer?: string; graceful?: boolean };
export type CollabConnecting = { node: string; handle: string; type: "source" | "target" };
export type CollabPresence = { canvas: string; cursor: { x: number; y: number } | null; selected: string[]; connecting: CollabConnecting | null };
export type CollabClient = { peer: string; name: string; color: string; presence: CollabPresence };
export type CollabRoom = NonNullable<ReturnType<typeof connectCollab>>;
// 页面公共事件流 collab 频道上的事件，带着项目加入房间时给的 key。
type StreamEvent = (CollabEvent | { type: "closed" }) & { key: string };
type Subscription = { directory: string; client: ShallowRef<string>; denied: ShallowRef<boolean>; receive(event: CollabEvent): void; reset(): void };

const headers = { "x-toonflow-workspace": "1" };
// ACT: 页面上所有打开的项目共用页面的公共事件流（lib/pageEvents），各项目带着流编号经 join 加入自己的房间。
// 原先每个项目各开一条，打开几个项目就占满浏览器对同一地址的 6 条连接，页面的所有请求都在排队。
const subscriptions = new Map<string, Subscription>();
let stream = "";
let streaming = false;

// 文件树只接收本项目服务端的变更通知。重新入房时补读断线期间的变动。
export function onFileTreeChange(directory: string, refresh: (revision?: string) => void) {
  return onPageEvent<StreamEvent>("collab", event => {
    if (event.type !== "fileTree" && event.type !== "hello") return;
    if (subscriptions.get(event.key)?.directory === directory) refresh(event.type === "fileTree" ? event.revision : undefined);
  });
}

function colorOf(id: string) {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return `hsl(${hash % 360} 75% 45%)`;
}

function readPresence(payload: CollabPayload): CollabPresence | undefined {
  const { canvas, cursor, selected } = payload;
  if (typeof canvas !== "string" || !Array.isArray(selected) || !selected.every(id => typeof id === "string")) return;
  const point = cursor as { x?: unknown; y?: unknown } | null;
  if (point !== null && !(Number.isFinite(point?.x) && Number.isFinite(point?.y))) return;
  const link = payload.connecting as Partial<CollabConnecting> | null | undefined;
  const connecting = link && typeof link.node === "string" && typeof link.handle === "string" && (link.type === "source" || link.type === "target")
    ? { node: link.node, handle: link.handle, type: link.type } : null;
  return { canvas, cursor: point && { x: point.x as number, y: point.y as number }, selected: selected as string[], connecting };
}

// 主动离开，对方按正常退出处理；keepalive 保证页面卸载时请求仍能发出。
function leaveClient(client: string) {
  void fetch("/api/collab/leave", {
    method: "POST", keepalive: true, headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ client }),
  }).catch(() => {});
}

async function join(key: string, subscription: Subscription) {
  const current = stream;
  try {
    const response = await fetch("/api/collab/join", {
      method: "POST", headers: { ...headers, "Content-Type": "application/json", "Accept-Language": locale.value },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ stream: current, key, directory: subscription.directory }),
    });
    if (response.ok || current !== stream || subscriptions.get(key) !== subscription || subscription.client.value) return;
    // 权限已撤销或项目已关闭时不再重试。
    if ([401, 403, 404].includes(response.status)) {
      subscription.denied.value = true;
      return;
    }
    if (response.status === 409) requestPageReconnect();
    console.warn("协同连接失败", response.status);
  } catch (error) {
    console.warn("协同连接失败", error);
  }
  rejoin(key, subscription, current);
}

// 3 秒后重新加入；期间事件流重连过的，新事件流会统一重新加入，这次作废。
function rejoin(key: string, subscription: Subscription, current = stream) {
  setTimeout(() => {
    if (current && stream === current && subscriptions.get(key) === subscription && !subscription.client.value) void join(key, subscription);
  }, 3000);
}

function receive(event: StreamEvent) {
  const subscription = subscriptions.get(event.key);
  if (!subscription) {
    // 项目关闭时加入请求还没返回，服务端随后为它建立的连接已经没人用，直接离开。
    if (event.type === "hello") leaveClient(event.client);
  } else if (event.type === "closed") {
    subscription.reset();
    rejoin(event.key, subscription);
  } else subscription.receive(event);
}

// 跟着页面的公共事件流：断开时各项目清掉加入状态，连上新的流后重新加入。
function openStream() {
  if (streaming) return;
  streaming = true;
  onPageEvent<StreamEvent>("collab", receive);
  // 第一次由组件里打开项目时调用，放进独立的作用域，组件卸载后仍跟着事件流。
  effectScope(true).run(() => watch(pageStream, info => {
    const next = info?.collab ? info.stream : "";
    if (next === stream) return;
    if (stream) for (const subscription of subscriptions.values()) subscription.reset();
    stream = next;
    if (stream) for (const [key, subscription] of subscriptions) void join(key, subscription);
  }, { immediate: true }));
}

// 每个打开的项目一个协同房间：经页面共用的事件流接收、POST 发送，局域网互连由服务端负责。
export function connectCollab(directory: string) {
  const key = crypto.randomUUID();
  const client = shallowRef("");
  // 单机使用本机标识，团队使用服务端分配的连接编号。
  const peer = shallowRef("");
  const peers = shallowReactive(new Map<string, string>());
  const clients = shallowReactive(new Map<string, CollabClient>());
  const listeners = new Set<(event: CollabEvent) => void>();
  const queue: CollabPayload[] = [];
  let sending: AbortController | undefined;
  // 页面卸载时事件流会先被中断并清空 client，离开请求使用最后一次加入的编号。
  let joined = "";

  function dispatch(event: CollabEvent) {
    if (event.type === "hello") {
      // 加入请求重试时，房间里可能有本项目的两个编号：保留新的，旧的离开。
      if (client.value && client.value !== event.client) {
        leaveClient(client.value);
        subscription.reset();
      }
      client.value = joined = event.client;
      peer.value = event.peer;
    } else if (event.type === "join") peers.set(event.peer, event.name);
    else if (event.type === "message" && event.payload.type === "presence") {
      const presence = readPresence(event.payload);
      // 对方页面带了名称（自定义或账号名称）就用它，否则用服务端给的电脑名称。
      const name = typeof event.payload.name === "string" && event.payload.name.trim() || event.name;
      if (presence) clients.set(event.client, { peer: event.peer, name, color: colorOf(event.client), presence });
    } else if (event.type === "leave") {
      if (event.peer) peers.delete(event.peer);
      for (const [id, item] of clients) if (id === event.client || item.peer === event.peer) clients.delete(id);
    }
    for (const listener of listeners) listener(event);
  }

  const subscription: Subscription = {
    directory,
    client,
    denied: shallowRef(false),
    receive: dispatch,
    // 事件流断开或房间关闭：清掉本次加入的状态，对方都按正常离开处理，重新加入后再合并。
    reset() {
      subscription.denied.value = false;
      client.value = "";
      sending?.abort();
      sending = undefined;
      queue.length = 0;
      for (const id of [...peers.keys()]) dispatch({ type: "leave", peer: id, graceful: true });
      clients.clear();
    },
  };
  subscriptions.set(key, subscription);
  if (stream) void join(key, subscription);
  openStream();

  function send(payload: CollabPayload) {
    const id = client.value;
    if (!id) return;
    // 只合并相邻的光标消息，节点、连线、正文和快照保持发送顺序。
    if (payload.type === "presence" && queue.at(-1)?.type === "presence") {
      queue[queue.length - 1] = payload;
      return;
    }
    queue.push(payload);
    if (sending) return;
    sending = new AbortController();
    void flush(id, sending.signal);
  }

  async function flush(id: string, signal: AbortSignal) {
    // 合并本轮同步入队的消息，按接口每批最多 1000 条串行发送。换连接时旧请求不能再取新队列。
    await Promise.resolve();
    while (!signal.aborted && queue.length) {
      let body: string;
      try { body = JSON.stringify({ client: id, messages: queue.splice(0, 1000) }); }
      catch (error) { console.warn("协同消息序列化失败", error); continue; }
      try {
        const response = await fetch("/api/collab/send", {
          method: "POST", headers: { ...headers, "Content-Type": "application/json", "Accept-Language": locale.value },
          body, signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
        });
        if (signal.aborted || response.ok) continue;
        console.warn("协同消息发送失败", response.status);
        if (![404, 408, 429].includes(response.status) && response.status < 500) continue;
      } catch (error) {
        if (signal.aborted) return;
        console.warn("协同消息发送失败", error);
      }
      requestPageReconnect();
      if (!pageStream.value) break;
    }
    if (!signal.aborted) sending = undefined;
  }

  function on(listener: (event: CollabEvent) => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }

  // 关闭页面或项目时主动离开。
  function leave() {
    subscription.reset();
    if (joined) leaveClient(joined);
    joined = "";
  }
  window.addEventListener("pagehide", leave);

  function close() {
    window.removeEventListener("pagehide", leave);
    subscriptions.delete(key);
    leave();
  }

  return { client, denied: subscription.denied, peer, peers, clients, send, on, close };
}
