import { createHash, randomUUID } from "node:crypto";
import { hostname, networkInterfaces, userInfo } from "node:os";
import { dirname, join } from "node:path";
import type { Server } from "bun";
import type { Request } from "express";
import { z } from "zod";
import { mkdir, readFile, readdir, rm, writeAtomic } from "@toonflow/file";
import conf from "@/utils/conf";
import * as pageEvents from "@/utils/pageEvents";
import { requestIdentity } from "@/utils/multiTenant/context";
import { isEnabled } from "@/utils/multiTenant/mode";
import { modules } from "@/utils/multiTenant/modules";
import { cloudStorageRoot } from "@/utils/storage";
import { fileTreeRevisions, isLocalWorkspaceRequest, projectRegistry, resolveWorkspace } from "@/utils/workspace";
import { commitCanvas } from "@/utils/workspace/canvasWrites";
import { applyDelta, type CanvasDelta } from "./delta";

export { canvasDelta } from "./delta";

type Link = { initiator: string; peer?: string; name?: string; since?: number; lastSeen: number; closed?: boolean; send(text: string): void; close(code: number): void };
// 页面上打开的各个项目经页面的公共事件流加入各自的房间；key 由页面给出，事件带上它，页面据此分给对应的项目。
type Stream = { page: pageEvents.PageStream; clients: Set<string>; owner?: Request };
type Subscriber = { stream: Stream; key: string };
type Room = {
  directory: string; card: string; token: string; createdAt: number;
  clients: Map<string, Subscriber>; peers: Map<string, Link>; dialing: Set<string>; retryAt: Map<string, number>;
  timer?: ReturnType<typeof setInterval>; idle?: ReturnType<typeof setTimeout>;
  checking?: Promise<void>;
  fileTreeRevision?: string;
};
type SocketData = { room: Room; link?: Link };

const presenceDirectory = ".toonflowPresence";
// ACT: 本机标识取主机名与数据目录，重启后不变，同一项目里每台电脑只保留一张名片。
const peerId = createHash("sha256").update(`${hostname()}\0${dirname(conf.path)}`).digest("hex").slice(0, 16);
const peerName = (() => {
  try { return userInfo().username || hostname(); } catch { return hostname(); }
})();
const rooms = new Map<string, Room>();
const tokens = new Map<string, Room>();
const clients = new Map<string, Room>();
const streams = new Map<string, Stream>();
const commits = new Map<string, ReturnType<typeof commitCanvas>>();
let gateway: Server<SocketData> | undefined;

const peerSchema = z.string().regex(/^[a-f0-9]{16}$/);
const cardSchema = z.object({ peer: peerSchema, name: z.string().max(200), port: z.number().int().min(1).max(65535), addresses: z.array(z.string().max(64)).max(32), token: z.uuid() });
const frameSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("hello"), peer: peerSchema, name: z.string().max(200), uptime: z.number().nonnegative() }),
  z.object({ type: z.literal("message"), client: z.uuid(), payload: z.json() }),
  z.object({ type: z.literal("leave"), client: z.uuid() }),
  z.object({ type: z.literal("ping") }),
]);
const ping = JSON.stringify({ type: "ping" });
const canvas = z.string().min(1).max(4096);
const elementId = z.string().min(1).max(1024);
const point = z.object({ x: z.number(), y: z.number() });
const canvasMessages = z.array(z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("presence"), canvas: z.string().max(4096),
    cursor: point.strict().nullable(), selected: z.array(elementId),
    connecting: z.strictObject({ node: elementId, handle: z.string(), type: z.enum(["source", "target"]) }).nullable(),
  }),
  z.strictObject({ type: z.literal("node"), canvas, node: elementId, payload: z.json() }),
]));

function write({ stream, key }: Subscriber, event: object) {
  stream.page.send("collab", { ...event, key });
}

function emit(room: Room, event: object, except?: string) {
  for (const [id, subscriber] of room.clients) if (id !== except) write(subscriber, event);
}

function hello(room: Room) {
  return JSON.stringify({ type: "hello", peer: peerId, name: peerName, uptime: Date.now() - room.createdAt });
}

// 房间建立更早的一方保存着更完整的画布，后加入的一方向它请求快照。
function isOlder(room: Room, link: Link) {
  return link.since! < room.createdAt || (link.since === room.createdAt && link.peer! < peerId);
}

function drop(room: Room, link: Link, code: number) {
  if (link.closed) return;
  link.closed = true;
  try { link.close(code); } catch {}
  if (!link.peer || room.peers.get(link.peer) !== link) return;
  room.peers.delete(link.peer);
  // 4001 是双方互连时淘汰的重复连接，另一条连接会重新登记，不算对方离开。
  if (code !== 4001) emit(room, { type: "leave", peer: link.peer, graceful: code === 4000 });
}

function receive(room: Room, link: Link, text: string) {
  if (link.closed) return;
  if (rooms.get(room.directory) !== room) return drop(room, link, 4000);
  link.lastSeen = Date.now();
  let frame: z.infer<typeof frameSchema>;
  try { frame = frameSchema.parse(JSON.parse(text)); }
  catch { return drop(room, link, 4003); }
  if (frame.type === "hello") {
    if (link.peer || frame.peer === peerId) return drop(room, link, 4003);
    Object.assign(link, { peer: frame.peer, name: frame.name, since: Date.now() - frame.uptime });
    link.initiator ||= frame.peer;
    const existing = room.peers.get(frame.peer);
    if (existing) {
      // ACT: 双方同时互连时保留编号较小一方发起的连接，两端规则一致，各自只关闭多余的一条。
      const keep = link.initiator === (peerId < frame.peer ? peerId : frame.peer) ? link : existing;
      room.peers.set(frame.peer, keep);
      const extra = keep === link ? existing : link;
      extra.closed = true;
      try { extra.close(4001); } catch {}
      return;
    }
    room.peers.set(frame.peer, link);
    emit(room, { type: "join", peer: frame.peer, name: frame.name, older: isOlder(room, link) });
    return;
  }
  if (!link.peer || room.peers.get(link.peer) !== link) return;
  if (frame.type === "message") emit(room, { type: "message", peer: link.peer, name: link.name, client: frame.client, payload: frame.payload });
  else if (frame.type === "leave") emit(room, { type: "leave", client: frame.client });
}

function dial(room: Room, card: z.infer<typeof cardSchema>) {
  let chosen: WebSocket | undefined;
  const sockets = card.addresses.map(address => new WebSocket(`ws://${address}:${card.port}/?token=${card.token}`));
  const finish = () => {
    clearTimeout(timer);
    room.dialing.delete(card.peer);
    for (const socket of sockets) if (socket !== chosen) socket.close();
    if (!chosen) room.retryAt.set(card.peer, Date.now() + 10000);
  };
  const timer = setTimeout(finish, 5000);
  for (const socket of sockets) socket.addEventListener("open", () => {
    if (chosen || rooms.get(room.directory) !== room) return socket.close();
    chosen = socket;
    const link: Link = { initiator: peerId, lastSeen: Date.now(), send: text => socket.send(text), close: code => socket.close(code) };
    socket.addEventListener("message", event => receive(room, link, String(event.data)));
    socket.addEventListener("close", event => drop(room, link, event.code));
    link.send(hello(room));
    finish();
  });
}

async function tick(room: Room) {
  const now = Date.now();
  for (const link of room.peers.values()) {
    // ACT: 双方每 2 秒互发心跳，10 秒无消息视为断线，不等待系统 TCP 超时。
    if (now - link.lastSeen > 10000) drop(room, link, 4002);
    else link.send(ping);
  }
  const directory = join(room.directory, presenceDirectory);
  const names = await readdir(directory).catch(() => [] as string[]);
  for (const name of names) {
    const id = name.slice(0, -5);
    if (!/^[a-f0-9]{16}\.json$/.test(name) || id === peerId || room.peers.has(id) || room.dialing.has(id) || (room.retryAt.get(id) ?? 0) > now) continue;
    room.dialing.add(id);
    const retry = () => {
      room.dialing.delete(id);
      room.retryAt.set(id, Date.now() + 10000);
    };
    // ACT: 名片不随对方异常退出清理，连不上的名片 10 秒后再试；名片能被读取即视为项目成员。
    void readFile(join(directory, name), "utf8").then(text => {
      const card = cardSchema.parse(JSON.parse(text));
      if (card.peer === id && rooms.get(room.directory) === room) dial(room, card);
      else retry();
    }).catch(retry);
  }
}

function openGateway() {
  // ACT: 只接受携带房间令牌的 WebSocket，只转发协同消息，不暴露主应用接口。
  return Bun.serve<SocketData>({
    hostname: "0.0.0.0", port: 0,
    fetch(request, server) {
      const room = tokens.get(new URL(request.url).searchParams.get("token") ?? "");
      if (room && request.headers.get("upgrade")?.toLowerCase() === "websocket" && server.upgrade(request, { data: { room } })) return;
      return new Response(null, { status: 404 });
    },
    websocket: {
      maxPayloadLength: 64 * 1024 * 1024,
      idleTimeout: 30,
      open(socket) {
        const link: Link = { initiator: "", lastSeen: Date.now(), send: text => socket.send(text), close: code => socket.close(code) };
        socket.data.link = link;
        link.send(hello(socket.data.room));
      },
      message(socket, message) {
        receive(socket.data.room, socket.data.link!, typeof message === "string" ? message : Buffer.from(message).toString("utf8"));
      },
      close(socket, code) {
        if (socket.data.link) drop(socket.data.room, socket.data.link, code);
      },
    },
  });
}

async function openRoom(directory: string) {
  const room: Room = {
    directory, card: join(directory, presenceDirectory, `${peerId}.json`), token: randomUUID(), createdAt: Date.now(),
    clients: new Map(), peers: new Map(), dialing: new Set(), retryAt: new Map(),
  };
  rooms.set(directory, room);
  // 团队用页面事件流转发画布协作消息，不启动局域网网关，也不在项目里读写连接名片。
  if (isEnabled()) {
    room.timer = setInterval(() => {
      if (room.clients.size > 1) void checkMembers(room).catch(() => closeRoom(room));
    }, 8000);
    return room;
  }
  tokens.set(room.token, room);
  try {
    gateway ??= openGateway();
    const addresses = Object.values(networkInterfaces()).flatMap(items => items ?? [])
      .filter(item => item.family === "IPv4" && !item.internal).map(item => item.address);
    await mkdir(join(directory, presenceDirectory), { recursive: true });
    // 共享盘上的其他账号也要能读取名片；回环地址供同一台电脑上的多个实例互连。
    await writeAtomic(room.card, JSON.stringify({ peer: peerId, name: peerName, port: gateway.port, addresses: [...addresses, "127.0.0.1"], token: room.token }), { mode: 0o644 });
  } catch (error) {
    closeRoom(room);
    throw error;
  }
  room.timer = setInterval(() => void tick(room), 2000);
  void tick(room);
  return room;
}

function closeRoom(room: Room) {
  if (rooms.get(room.directory) !== room) return;
  rooms.delete(room.directory);
  tokens.delete(room.token);
  clearInterval(room.timer);
  clearTimeout(room.idle);
  for (const link of room.peers.values()) {
    link.closed = true;
    try { link.close(4000); } catch {}
  }
  room.peers.clear();
  // 只有打开房间失败时，同时加入的页面还在里面；告诉它房间已关闭，由页面稍后重新加入。事件流是页面共用的，不能结束。
  for (const [client, subscriber] of room.clients) {
    subscriber.stream.clients.delete(client);
    write(subscriber, { type: "closed" });
  }
  room.clients.clear();
  for (const [client, value] of clients) if (value === room) clients.delete(client);
  if (!isEnabled()) void rm(room.card, { force: true }).catch(() => {});
  if (!rooms.size) {
    gateway?.stop(true);
    gateway = undefined;
  }
}

function removeClient(room: Room, client: string, immediate: boolean) {
  const subscriber = room.clients.get(client);
  if (!subscriber) return;
  room.clients.delete(client);
  subscriber.stream.clients.delete(client);
  if (subscriber.stream.owner) {
    clients.delete(client);
    emit(room, { type: "leave", peer: client, client, graceful: true });
    if (!room.clients.size) closeRoom(room);
    return;
  }
  const frame = JSON.stringify({ type: "leave", client });
  for (const link of room.peers.values()) link.send(frame);
  emit(room, { type: "leave", client });
  if (!room.clients.size) {
    // ACT: 主动离开立即关闭房间并通知对方；连接意外断开时保留 5 秒，等待页面重连。
    if (immediate) closeRoom(room);
    else room.idle = setTimeout(() => closeRoom(room), 5000);
  }
}

// 多租户建立事件流时就绑定登录请求；单机在第一次加入时登记。断开只清理这个页面的连接。
export function attachStream(id: string, owner?: Request) {
  const existing = streams.get(id);
  if (existing) return existing;
  const stream: Stream = { page: pageEvents.get(id), clients: new Set(), owner };
  streams.set(id, stream);
  stream.page.onClose(() => {
    streams.delete(id);
    for (const client of [...stream.clients]) {
      const room = clients.get(client);
      if (room) removeClient(room, client, false);
    }
  });
  return stream;
}

function assertAccess(req: Request, stream?: Stream) {
  if (!isEnabled()) {
    if (!isLocalWorkspaceRequest(req)) throw Object.assign(new Error("多人协同仅支持本机打开的项目"), { status: 403 });
    return;
  }
  const user = requestIdentity(req);
  if (user?.role !== "user") throw Object.assign(new Error("仅成员可以加入协作"), { status: 403 });
  const owner = stream?.owner;
  if (stream && (!owner || requestIdentity(owner)?.id !== user.id || !modules.identity.sameMemberSession(owner, req))) {
    throw Object.assign(new Error("协同连接不存在"), { status: 404 });
  }
  return user;
}

// 收发双方都要仍能进入这个项目。并行到达的协作消息复用正在进行的核对，不缓存通过结果。
function checkMembers(room: Room, sender?: Stream) {
  room.checking ??= Promise.all([...room.clients].map(async ([client, subscriber]) => {
    const owner = subscriber.stream.owner!;
    try {
      // 发送方的本次请求已经过登录中间件，并且核对过与页面是同一会话。
      const user = subscriber.stream === sender ? requestIdentity(owner) : await modules.identity.authenticate(owner);
      if (user?.role === "user" && user.id === requestIdentity(owner)?.id) {
        await projectRegistry().find(owner, room.directory);
        return;
      }
    } catch (cause) {
      if (![401, 403, 404].includes((cause as { status: number }).status)) throw cause;
    }
    if (room.clients.get(client) !== subscriber) return;
    write(subscriber, { type: "closed" });
    removeClient(room, client, true);
  })).then(() => {}).finally(() => { room.checking = undefined; });
  return room.checking;
}

// 协作实例批量检查在线项目。一次读到的多次变更只通知一次，不从文件存储轮询目录。
async function syncFileTrees() {
  const projects = [...rooms.keys()];
  for (let offset = 0; offset < projects.length; offset += 500) {
    const revisions = await fileTreeRevisions(projects.slice(offset, offset + 500));
    for (const { projectId, revision } of revisions) {
      const room = rooms.get(projectId);
      if (!room || room.fileTreeRevision === revision) continue;
      try {
        await checkMembers(room);
        if (rooms.get(projectId) !== room) continue;
        emit(room, { type: "fileTree", revision });
        room.fileTreeRevision = revision;
      } catch {
        // 核对暂时失败时不发送，也不推进标记，下一轮再试。
        console.warn("暂时无法通知项目文件树更新，稍后重试");
      }
    }
  }
}

if (isEnabled()) {
  let syncing = false;
  setInterval(() => {
    if (syncing || !rooms.size) return;
    syncing = true;
    void syncFileTrees().catch(() => console.warn("暂时无法同步项目文件树，稍后重试")).finally(() => { syncing = false; });
  }, 1000).unref();
}

export async function joinRoom(req: Request, streamId: string, reference: string, key: string) {
  const connected = streams.get(streamId);
  const member = assertAccess(req, connected);
  const stream = member ? connected : attachStream(streamId);
  if (!stream) throw Object.assign(new Error("页面事件流已断开，请等待重新连接"), { status: 409 });
  // 多租户只需要有权访问的项目编号。项目改名不换房间，文件存储中不创建任何连接数据。
  const directory = member ? (await projectRegistry().find(req, reference)).id : await resolveWorkspace(req, reference);
  const existing = rooms.get(directory);
  if (member && existing) await checkMembers(existing);
  if (stream.page.closed) return;
  const room = rooms.get(directory) ?? await openRoom(directory);
  if (rooms.get(directory) !== room) throw Object.assign(new Error("协同连接已断开，请等待重新连接"), { status: 409 });
  clearTimeout(room.idle);
  const client = randomUUID();
  const subscriber = { stream, key };
  room.clients.set(client, subscriber);
  clients.set(client, room);
  stream.clients.add(client);
  if (member) {
    write(subscriber, { type: "hello", client, peer: client, name: member.userName });
    for (const [id, other] of room.clients) {
      const peer = requestIdentity(other.stream.owner!);
      if (!peer || id === client) continue;
      write(subscriber, { type: "join", peer: id, name: peer.userName, older: true });
      write(other, { type: "join", peer: client, name: member.userName, older: false });
    }
    if (stream.page.closed) removeClient(room, client, true);
    return;
  }
  write(subscriber, { type: "hello", client, peer: peerId, name: peerName });
  for (const link of room.peers.values()) write(subscriber, { type: "join", peer: link.peer, name: link.name, older: isOlder(room, link) });
  // 打开房间期间事件流已经断开，按断线处理。
  if (stream.page.closed) removeClient(room, client, false);
}

// 页面关闭或切换项目时调用，对方据此区分正常离开与断线。卸载页面的请求可能晚于事件流断开，
// 因此页面编号保留到房间关闭；房间已空时直接关闭，不再等待重连。
export function leaveRoom(req: Request, client: string) {
  const room = clients.get(client);
  assertAccess(req, room?.clients.get(client)?.stream);
  if (!room) return;
  if (room.clients.has(client)) removeClient(room, client, true);
  else if (!room.clients.size) closeRoom(room);
}

function roomClosed() {
  return Object.assign(new Error("协同连接已断开，请等待重新连接"), { status: 404, code: "EROOMCLOSED" });
}

function activeClient(req: Request, client: string) {
  const room = clients.get(client);
  const subscriber = room?.clients.get(client);
  const member = assertAccess(req, subscriber?.stream);
  if (!room || !subscriber) throw roomClosed();
  return { room, subscriber, member };
}

type Commit = { directory: string; client: string; canvas: string; operationId: string; identity: string; delta: CanvasDelta };

export async function commit(req: Request, { directory, client, canvas, operationId, identity, delta }: Commit) {
  const { room, member } = activeClient(req, client);
  if (!member || room.directory !== directory) throw Object.assign(new Error("无法确认协作项目"), { status: 403 });
  const local = !cloudStorageRoot() && (process.platform === "win32" || process.platform === "darwin");
  const key = JSON.stringify([directory, local ? canvas.normalize().toLowerCase() : canvas]);
  // 同一画布的落盘和广播一起排队，刷新重建房间也不能越过已开始的提交。
  const previous = commits.get(key) ?? Promise.resolve();
  const pending = previous.catch(() => {}).then(async () => {
    if (!room.clients.has(client)) throw roomClosed();
    const result = await commitCanvas(req, directory, canvas, operationId, identity, delta, document => applyDelta(document, delta));
    const current = rooms.get(directory);
    if (!result.duplicate && result.revision !== result.before && current) {
      await checkMembers(current).catch(() => closeRoom(current));
      emit(current, { type: "commit", canvas, client, operationId, identity, before: result.before, revision: result.revision, delta });
    }
    return result;
  });
  commits.set(key, pending);
  try { return await pending; }
  finally { if (commits.get(key) === pending) commits.delete(key); }
}

export async function sendMessages(req: Request, client: string, messages: unknown[]) {
  const { room, subscriber, member } = activeClient(req, client);
  if (member) {
    const batch = canvasMessages.parse(messages);
    await checkMembers(room, subscriber.stream);
    if (!room.clients.has(client)) throw roomClosed();
    for (const payload of batch) {
      emit(room, { type: "message", peer: client, name: member.userName, client, payload }, client);
    }
    return;
  }
  for (const payload of messages) {
    const frame = JSON.stringify({ type: "message", client, payload });
    for (const link of room.peers.values()) link.send(frame);
    emit(room, { type: "message", peer: peerId, name: peerName, client, payload }, client);
  }
}
