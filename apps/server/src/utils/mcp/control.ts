import { timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import { z } from "zod";
import { canvasOperations } from "@toonflow/tool-canvas/runtime";
import conf from "@/utils/conf";
import { isMobileLinkRequest } from "@/utils/mobileLink";
import { getRuntimePlatform } from "@/lib/platform";
import { isEnabled } from "@/utils/multiTenant/mode";
import * as pageEvents from "@/utils/pageEvents";

export const controlStateSchema = z.object({
  directory: z.string().max(4096).nullable(),
  canvasId: z.string().max(256).nullable(),
  canvasIds: z.array(z.string().min(1).max(256)).max(10000).optional(),
  panel: z.string().max(32),
  projectList: z.array(z.object({ directory: z.string().max(4096), name: z.string().max(256), lastOpenedAt: z.number() })).max(1000),
  tools: z.array(z.object({
    nodeId: z.string().max(256), name: z.templateLiteral(["node:", z.string()]), nodeLabel: z.string().max(200).optional(),
    description: z.string().max(4000), parameters: z.record(z.string(), z.json()),
  })).max(10000),
}).passthrough();

type ControlState = z.infer<typeof controlStateSchema>;
type ControlResult = { result?: unknown; error?: string };
// local：页面是不是本机打开的（登记时按请求判断），安装插件只在本机页面上确认。
type Connection = { id: string; state: ControlState; revision: number; stream: pageEvents.PageStream; local: boolean; signal: AbortSignal; close(error: string): void; pending: Map<string, { parallel: boolean; finish(result: ControlResult): void }> };
// ACT: 控制连接只属于当前单进程，重连重新注册，不持久化运行中的命令。
const connections = new Map<string, Connection>();

export function getMcpSettings() {
  const value = conf.get("settings", {}).mcp as { enabled?: unknown; token?: unknown; port?: unknown } | undefined;
  return {
    enabled: value?.enabled === true,
    token: typeof value?.token === "string" ? value.token : "",
    port: typeof value?.port === "number" && Number.isInteger(value.port) && value.port >= 1 && value.port <= 65535 ? value.port : 10588,
  };
}

function allowedHost(req: Request) {
  return isEnabled() || isMobileLinkRequest(req) || !getRuntimePlatform().requiresLocalHost || ["localhost", "127.0.0.1", "[::1]"].includes(req.hostname);
}

export function getAppOrigin(req: Request) {
  const source = req.get("origin") ?? req.get("referer");
  if (!source || !allowedHost(req)) throw Object.assign(new Error("只允许 Toonflow 页面访问控制连接"), { status: 403 });
  let url: URL;
  try { url = new URL(source); }
  catch { throw Object.assign(new Error("页面来源无效"), { status: 403 }); }
  if (!["http:", "https:"].includes(url.protocol) || url.host !== req.get("host")) throw Object.assign(new Error("页面来源与服务地址不一致"), { status: 403 });
  return url.origin;
}

export function authorizeMcp(req: Request) {
  const { enabled, token } = getMcpSettings();
  if (!enabled || token.length < 32 || !allowedHost(req)) return false;
  const actual = Buffer.from(req.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${token}`);
  if (req.get("origin")) {
    try { getAppOrigin(req); } catch { return false; }
  }
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// 请求带着 Toonflow 页面的标记：单机模式要求页面自带的 x-toonflow-workspace 请求头（本机应用页面的标记）；多租户不要求，
// 多租户的跨站防护是入口 multiTenantAccess 对每个写请求核对同主机来源，加上 SameSite=Strict 的登录 Cookie，这个头不再多挡什么。
// 这个请求头的要求只在这里定义，assertAppRequest 与单机插件管理（workspace 的 isLocalWorkspaceRequest）都调用这里。
// 例外，各自另有规则：单机本机页面的只读请求改看浏览器的同源证明（workspace 的 isLocalPageRead）；设备互联的管理接口
// 认 x-toonflow-mobile-link 与这个头任一个（mobileLink 的 assertMobileLinkControl）；远程连接的本机网关在 remoteConnection.ts
// 里自己判断：移动端在设定数据目录之前就静态加载它，引入这里会连带按错误的目录初始化配置。
export function hasAppMarker(req: Request) {
  return isEnabled() || req.get("x-toonflow-workspace") === "1";
}

// 请求来自 Toonflow 页面：同主机的页面来源，加上上面的页面标记。
export function assertAppRequest(req: Request) {
  getAppOrigin(req);
  if (!hasAppMarker(req)) throw Object.assign(new Error("只允许 Toonflow 页面访问控制连接"), { status: 403 });
}

export function assertControlRequest(req: Request) {
  assertAppRequest(req);
  if (!authorizeMcp(req)) throw Object.assign(new Error("MCP 未开启或访问凭证无效"), { status: 403 });
}

export function listConnections() {
  return [...connections.values()].map(({ id, state }) => ({ id, state }));
}

export function getConnection(id?: string, directory?: string) {
  if (id) {
    const connection = connections.get(id);
    if (!connection) throw new Error("Toonflow 页面已断开，请重新调用 getAppState");
    return connection;
  }
  const matches = [...connections.values()].filter(item => !directory || item.state.directory === directory);
  if (matches.length > 1) throw new Error("存在多个 Toonflow 页面，请用 target.connectionId 指定操作目标");
  return matches[0];
}

// 页面经它的公共事件流接收控制命令（频道 mcp，带上连接编号）；事件流断开或 MCP 设置修改时注销连接。
export function connectControl(id: string, streamId: string, local: boolean) {
  if (connections.has(id)) throw Object.assign(new Error("控制连接已存在"), { status: 409 });
  const stream = pageEvents.get(streamId);
  const lifetime = new AbortController();
  const connection: Connection = {
    id, stream, local, signal: lifetime.signal, revision: 0, pending: new Map(), state: { directory: null, canvasId: null, panel: "home", projectList: [], tools: [] },
    close(error) {
      if (connections.get(id) !== connection) return;
      connections.delete(id);
      for (const call of connection.pending.values()) call.finish({ error });
      lifetime.abort(new Error(error));
    },
  };
  connections.set(id, connection);
  stream.onClose(() => connection.close("Toonflow 页面已断开，操作已取消"));
}

export function updateControlState(id: string, revision: number, state: ControlState) {
  const connection = getConnection(id)!;
  if (revision <= connection.revision) return;
  connection.revision = revision;
  connection.state = state;
}

export function finishControlCall(connectionId: string, callId: string, result: ControlResult) {
  const connection = getConnection(connectionId)!;
  const call = connection.pending.get(callId);
  if (!call) throw Object.assign(new Error("控制命令已取消或不存在"), { status: 404 });
  call.finish(result);
}

export function callControl(connectionId: string, name: string, args: Record<string, unknown>, signal: AbortSignal, directory?: string, canvasId?: string) {
  signal.throwIfAborted();
  const connection = getConnection(connectionId)!;
  const canvasOperation = canvasOperations.some(operation => operation.name === name);
  const parallel = canvasOperation && !["addCanvas", "switchCanvas", "renameCanvas"].includes(name);
  // ACT: 画布实例负责各自排队；切换、重命名及应用操作仍独占页面，避免改变并行调用的工作环境。
  if (connection.pending.size && (!parallel || [...connection.pending.values()].some(call => !call.parallel))) throw new Error("此页面正在执行另一条控制命令，请等待完成");
  if (directory && connection.state.directory !== directory) throw new Error("工作区已切换，请重新调用 getAppState");
  if (canvasOperation) canvasId = name !== "switchCanvas" && typeof args.canvasId === "string" ? args.canvasId : canvasId ?? connection.state.canvasId ?? undefined;
  const callId = crypto.randomUUID();
  return new Promise<unknown>((resolve, reject) => {
    const finish = ({ result, error }: ControlResult) => {
      if (!connection.pending.delete(callId)) return;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      if (error !== undefined) reject(new Error(error));
      else resolve(result);
    };
    const abort = () => {
      try { connection.stream.send("mcp", { type: "cancel", connectionId: connection.id, callId }); }
      catch (error) { finish({ error: error instanceof Error ? error.message : "发送取消命令失败" }); return; }
      finish({ error: "控制命令已取消或超时" });
    };
    // ACT: A2A/MCP 的转写与 Agent 共用浏览器 ASR 超时，避免长音频在两分钟时被截断。
    const timer = name === "transcribeAudio" ? undefined : setTimeout(abort, name === "developPlugin" ? 360000 : 120000);
    connection.pending.set(callId, { parallel, finish });
    signal.addEventListener("abort", abort, { once: true });
    try { connection.stream.send("mcp", { type: "call", connectionId: connection.id, callId, name, args, directory, canvasId }); }
    catch (error) { finish({ error: error instanceof Error ? error.message : "发送控制命令失败" }); }
  });
}

for (const key of ["settings.mcp.enabled", "settings.mcp.token"] as const) conf.onDidChange(key, () => {
  // 页面收到 closed 后带着新的设置重新登记。
  for (const connection of [...connections.values()]) {
    connection.stream.send("mcp", { type: "closed", connectionId: connection.id });
    connection.close("MCP 设置已修改，控制命令已取消");
  }
});
