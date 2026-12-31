#!/usr/bin/env node
import { readFile, stat } from "@toonflow/file";
import { parseArgs } from "node:util";
import { Client, SdkError, SdkErrorCode, SdkHttpError, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { detectLocale, msg, translate } from "@toonflow/i18n";
import { useMcpCatalogs } from "./i18n";

useMcpCatalogs();
const locale = detectLocale([Intl.DateTimeFormat().resolvedOptions().locale]);
function t(strings: TemplateStringsArray, ...values: unknown[]) { return translate(msg(strings, ...values), undefined, locale); }

type Connection = { client: Client; transport: StreamableHTTPClientTransport; inFlight: number };

class BridgeTransport extends StreamableHTTPClientTransport {
  private pending = new Map<string | number, () => void>();

  override onmessage: StreamableHTTPClientTransport["onmessage"] = message => {
    if ("id" in message && !("method" in message) && message.id != null) this.pending.get(message.id)?.();
  };

  override async send(...[message, options]: Parameters<StreamableHTTPClientTransport["send"]>) {
    if (Array.isArray(message) || !("id" in message) || !("method" in message) || message.method === "server/discover") return super.send(message, options);
    const id = message.id;
    const cancel = () => this.pending.get(id)?.();
    try {
      // 只让提前结束的 SSE 请求失败，其他响应仍由同一个客户端接收。
      await new Promise<void>((resolve, reject) => {
        this.pending.set(id, resolve);
        options?.requestSignal?.addEventListener("abort", cancel, { once: true });
        super.send(message, {
          ...options,
          onRequestStreamEnd: () => {
            reject(new SdkError(SdkErrorCode.SendFailed, "MCP 响应流提前结束"));
            options?.onRequestStreamEnd?.();
          },
        }).catch(reject);
      });
    } catch (error) {
      if (error instanceof SdkError || (error instanceof Error && error.name === "AbortError")) throw error;
      throw new SdkError(SdkErrorCode.SendFailed, error instanceof Error ? error.message : String(error));
    } finally {
      this.pending.delete(id);
      options?.requestSignal?.removeEventListener("abort", cancel);
    }
  }
}

function connectionFailure(error: unknown, hasRuntimeFile: boolean): "rejected" | "unknown" | undefined {
  if (error instanceof SdkHttpError) {
    // 只有 Toonflow 路由在分发前返回的会话和凭证错误能证明工具未执行。
    const code = error.status === 404 ? -32000 : hasRuntimeFile && error.status === 401 ? -32001 : undefined;
    if (code === undefined) return error.status >= 500 ? "unknown" : undefined;
    if (typeof error.data.text !== "string") return "unknown";
    try {
      const body = JSON.parse(error.data.text);
      if (body?.jsonrpc === "2.0" && body.id === null && body.error?.code === code) return "rejected";
    } catch {
      return "unknown";
    }
    return "unknown";
  }
  if (error instanceof SdkError && [
    SdkErrorCode.NotConnected, SdkErrorCode.ConnectionClosed, SdkErrorCode.SendFailed,
    SdkErrorCode.ClientHttpUnexpectedContent, SdkErrorCode.RequestTimeout,
  ].includes(error.code)) return "unknown";
}

async function main() {
  const { values } = parseArgs({ options: {
    url: { type: "string" },
    "token-env": { type: "string", default: "TOONFLOW_MCP_TOKEN" },
    runtime: { type: "string" },
    help: { type: "boolean" },
  } });
  if (values.help) {
    process.stderr.write(t`toonflow-mcp --url <MCP URL> --token-env <环境变量名>\ntoonflow-mcp --runtime <运行信息文件>\n`);
    return;
  }
  if (Boolean(values.url) === Boolean(values.runtime)) throw new Error("请指定 --url 或 --runtime，二者只能选择一个");

  async function resolveTarget() {
    let endpoint = values.url;
    let token = process.env[values["token-env"]];
    if (values.runtime) {
      const info = await stat(values.runtime);
      if (process.platform !== "win32" && ((info.mode & 0o077) !== 0 || info.uid !== process.getuid?.())) {
        throw new Error("运行信息文件必须属于当前用户，且仅允许当前用户访问（chmod 600）");
      }
      const runtime = z.object({ pid: z.number().int().positive(), url: z.url(), token: z.string().min(1) }).parse(JSON.parse(await readFile(values.runtime, "utf8")));
      process.kill(runtime.pid, 0);
      endpoint = runtime.url;
      token = runtime.token;
    }
    if (!token) throw new Error(t`未找到 MCP 访问凭证，请设置 ${values["token-env"]}`);
    const url = new URL(endpoint!);
    const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    if (!(["http:", "https:"].includes(url.protocol)) || (url.protocol === "http:" && !local)) {
      throw new Error("远程 MCP 必须使用 HTTPS；本机连接允许 HTTP");
    }
    if (values.runtime && !local) throw new Error("运行信息文件只允许指向本机 Toonflow");
    if (url.username || url.password) throw new Error("MCP URL 不允许包含账号或密码");
    return { url, token };
  }

  async function connectClient(): Promise<Connection> {
    const { url, token } = await resolveTarget();
    const transport = new BridgeTransport(url, {
      requestInit: { headers: { Authorization: `Bearer ${token}`, "Accept-Language": locale } },
    });
    const client = new Client({ name: "toonflow-stdio", version: "0.0.0" });
    await client.connect(transport);
    if (!client.getServerCapabilities()?.tools) {
      await client.close();
      throw new Error("目标服务未提供 MCP 工具");
    }
    return { client, transport, inFlight: 0 };
  }

  let active = await connectClient();
  let reconnecting: Promise<Connection> | undefined;
  let closing = false;

  function closeIfDrained(connection: Connection) {
    if (connection !== active && connection.inFlight === 0) void connection.client.close().catch(() => undefined);
  }

  async function reconnect(failed: Connection): Promise<Connection> {
    if (closing) throw new Error("MCP 连接已关闭");
    if (active !== failed) return active;
    if (!reconnecting) {
      reconnecting = (async () => {
        const next = await connectClient();
        active = next;
        closeIfDrained(failed);
        return next;
      })().finally(() => { reconnecting = undefined; });
    }
    return reconnecting;
  }

  async function withReconnect<T>(run: (client: Client) => Promise<T>, signal: AbortSignal, operation: "read" | "call"): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      if (reconnecting) await reconnecting;
      else if (!active.client.transport) await reconnect(active);
      signal.throwIfAborted();
      const current = active;
      current.inFlight++;
      try {
        return await run(current.client);
      } catch (error) {
        const failure = connectionFailure(error, Boolean(values.runtime));
        if (closing || signal.aborted || !failure) throw error;
        if (operation === "call" && failure === "unknown") {
          void reconnect(current).catch(() => undefined);
          throw new Error(t`工具调用结果未知，请先核实操作是否已执行再重试`, { cause: error });
        }
        if (attempt > 0) throw error;
        await reconnect(current);
      } finally {
        current.inFlight--;
        closeIfDrained(current);
      }
    }
  }

  const bridge = serveStdio(() => {
    const resources = active.client.getServerCapabilities()?.resources;
    const server = new McpServer({ name: "toonflow", version: "0.0.0" }, {
      capabilities: { tools: { listChanged: false }, ...(resources ? { resources: { subscribe: false, listChanged: false } } : {}) },
      instructions: active.client.getInstructions(),
    });
    server.server.setRequestHandler("tools/list", (request, context) =>
      withReconnect(client => client.listTools(request.params, { signal: context.mcpReq.signal, cacheMode: "refresh" }), context.mcpReq.signal, "read"));
    server.server.setRequestHandler("tools/call", (request, context) =>
      withReconnect(client => client.callTool(request.params, { signal: context.mcpReq.signal, timeout: 30 * 60_000 }), context.mcpReq.signal, "call"));
    if (resources) {
      server.server.setRequestHandler("resources/list", (request, context) =>
        withReconnect(client => client.listResources(request.params, { signal: context.mcpReq.signal, cacheMode: "refresh" }), context.mcpReq.signal, "read"));
      server.server.setRequestHandler("resources/read", (request, context) =>
        withReconnect(client => client.readResource(request.params, { signal: context.mcpReq.signal, cacheMode: "refresh" }), context.mcpReq.signal, "read"));
      server.server.setRequestHandler("resources/templates/list", (request, context) =>
        withReconnect(client => client.listResourceTemplates(request.params, { signal: context.mcpReq.signal, cacheMode: "refresh" }), context.mcpReq.signal, "read"));
    }
    return server;
  }, { onerror: error => console.error(error.message) });

  const close = async () => {
    if (closing) return;
    closing = true;
    await reconnecting?.catch(() => undefined);
    await bridge.close();
    await active.transport.terminateSession().catch(error => console.error(error instanceof Error ? error.message : String(error)));
    await active.client.close();
  };
  process.stdin.once("end", () => void close());
  process.once("SIGINT", () => void close());
  process.once("SIGTERM", () => void close());
}

main().catch(error => {
  console.error(translate(error instanceof Error ? error.message : String(error), undefined, locale));
  process.exitCode = 1;
});
