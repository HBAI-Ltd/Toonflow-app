import { createHash, randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { createAssistantMessageEventStream, type Api, type AssistantMessage, type Context, type Model, type SimpleStreamOptions, type Tool } from "@earendil-works/pi-ai";
import { mkdir, rm, writeAtomic } from "@toonflow/file";
import { getRuntimePlatform } from "@/lib/platform";
import conf from "@/utils/conf";
import { stopProcessTree } from "@/utils/media/provider";
import { isEnabled } from "@/utils/multiTenant/mode";

type WirePart = {
  type: string; text?: string; id?: string; name?: string; input?: unknown;
  source?: { type?: string; media_type?: string; data?: string };
  tool_use_id?: string; is_error?: boolean; content?: WirePart[];
};
type WireBody = { system?: string; messages: { role: string; content: WirePart[] | string }[] };
type PromptBlock = { type: "text"; text: string } | { type: "image"; mimeType: string; data: string };
type SessionUpdate = { sessionUpdate?: string; content?: { type?: string; text?: string }; used?: number };
type CliProcess = {
  workspace: string;
  images: boolean;
  updates: Map<string, (update: SessionUpdate) => void>;
  request<T = Record<string, unknown>>(method: string, params: unknown): Promise<T>;
  notify(method: string, params: unknown): void;
  hold(): void;
  release(): void;
  stop(): void;
};
type BridgeRun = { token: string; tools: Tool[]; call(name: string, input: Record<string, unknown>): void };

// 模型看到的工具名带 MCP 服务前缀；历史记录与说明使用同一写法，避免模型按旧名称调用。
const toolPrefix = "mcp__toonflow__";
// ACT: 针对 dsh 0.2.x 的 acp 组合关闭自带工具与提示词贡献，让它只充当模型通道；dsh 调整内置条目时同步此表。
const disabledEntries = [
  "tool-plugin-manager", "tool-working-directory", "tool-bash", "tool-pwsh", "tool-jobs", "tool-fs", "tool-fs-search", "tool-skill",
  "tool-agent-team", "tool-subagent-control", "tool-subagent", "tool-subagent-fork", "tool-workflow", "tool-todo", "tool-goal", "tool-web",
  "mcp-resources", "agent-instructions", "session-title-llm",
];
const idleTimeout = 10 * 60 * 1000;

function fail(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status });
}

// 请求体沿用 Anthropic Messages 的结构，现有的附件注入、图片卸载与字节预算钩子无需区分 CLI。
function wireBody(context: Context): WireBody {
  return {
    system: context.systemPrompt,
    messages: context.messages.map(message => {
      if (message.role === "assistant") {
        return { role: "assistant", content: message.content.flatMap<WirePart>(part => part.type === "text" ? [{ type: "text", text: part.text }]
          : part.type === "toolCall" ? [{ type: "tool_use", id: part.id, name: part.name, input: part.arguments }] : []) };
      }
      const content = (typeof message.content === "string" ? [{ type: "text" as const, text: message.content }] : message.content)
        .map<WirePart>(part => part.type === "text" ? { type: "text", text: part.text }
          : { type: "image", source: { type: "base64", media_type: part.mimeType, data: part.data } });
      return message.role === "toolResult"
        ? { role: "user", content: [{ type: "tool_result", tool_use_id: message.toolCallId, name: message.toolName, is_error: message.isError, content }] }
        : { role: "user", content };
    }),
  };
}

// ACT: CLI 每次只接收一条用户输入，系统指令与历史对话按标签拼成一条；历史里的工具调用只是文字记录，新的调用仍走原生工具。
function promptBlocks(body: WireBody, hasTools: boolean) {
  const blocks: PromptBlock[] = [];
  const text = (value: string) => {
    const last = blocks.at(-1);
    if (last?.type === "text") last.text += value;
    else blocks.push({ type: "text", text: value });
  };
  const write = (content: WirePart[] | string) => {
    for (const part of typeof content === "string" ? [{ type: "text", text: content }] : content) {
      if (part.type === "text") text(part.text ?? "");
      else if (part.type === "image" && part.source?.type === "base64" && part.source.data) {
        blocks.push({ type: "image", mimeType: part.source.media_type ?? "image/png", data: part.source.data });
      } else if (part.type === "tool_use") {
        text(`\n<tool_call id="${part.id}" name="${toolPrefix}${part.name}">${JSON.stringify(part.input ?? {})}</tool_call>`);
      } else if (part.type === "tool_result") {
        text(`<tool_result id="${part.tool_use_id}" name="${toolPrefix}${part.name}"${part.is_error ? ' status="error"' : ""}>\n`);
        write(part.content ?? []);
        text("\n</tool_result>\n");
      } else text(`[未发送的附件：CLI 供应商不支持 ${part.type} 类型的输入]`);
    }
  };
  const first = body.messages[0];
  // 单条输入且没有系统指令与工具时原样发送，不附加标签。
  if (!body.system?.trim() && !hasTools && body.messages.length === 1 && first?.role === "user") {
    write(first.content);
    return blocks;
  }
  if (body.system?.trim()) text(`<system>\n${body.system}\n</system>\n\n`);
  text("<conversation>\n");
  for (const message of body.messages) {
    const parts = typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content;
    if (!parts.length) continue;
    if (message.role === "user" && parts.every(part => part.type === "tool_result")) { write(parts); continue; }
    text(`<${message.role}>\n`);
    write(parts);
    text(`\n</${message.role}>\n`);
  }
  // 变量名带 Prompt 的文本是发给模型的提示词，多语言抽取会跳过。
  const continuePrompt = "</conversation>\n\n<system> 是你必须遵守的系统指令，<conversation> 是到目前为止的完整对话记录。请以助手身份继续完成下一步，直接输出内容，不要输出任何标签。";
  const toolPrompt = `需要操作时发起真实的工具调用：工具以 ${toolPrefix} 为前缀提供，指令中提到的工具 X 对应 ${toolPrefix}X。`
    + "不要用文字描述或模仿记录里的 tool_call 标签；互不依赖的操作可以在同一步里一起调用；不需要工具时直接回复用户。";
  text(hasTools ? continuePrompt + toolPrompt : continuePrompt);
  return blocks;
}

const runs = new Map<string, BridgeRun>();
let bridge: ReturnType<typeof Bun.serve> | undefined;

// 仅监听本机回环地址的 MCP 桥：向 CLI 提供本次请求的工具定义，并在模型发起调用时交还给 Toonflow 执行。
function bridgeUrl(runId: string) {
  bridge ??= Bun.serve({
    hostname: "127.0.0.1", port: 0, idleTimeout: 255,
    async fetch(request) {
      const run = runs.get(new URL(request.url).pathname.slice(1));
      if (!run || request.headers.get("authorization") !== `Bearer ${run.token}`) return new Response(null, { status: 401 });
      if (request.method !== "POST") return new Response(null, { status: 405 });
      const body = await request.json() as { id?: unknown; method?: string; params?: { protocolVersion?: string; name?: string; arguments?: Record<string, unknown> } };
      if (body.id === undefined) return new Response(null, { status: 202 });
      const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id: body.id, result });
      if (body.method === "initialize") {
        return reply({ protocolVersion: body.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "toonflow", version: "1" } });
      }
      if (body.method === "ping") return reply({});
      if (body.method === "tools/list") {
        return reply({ tools: run.tools.map(tool => ({ name: tool.name, description: tool.description, inputSchema: tool.parameters })) });
      }
      if (body.method === "tools/call") {
        run.call(body.params?.name ?? "", body.params?.arguments ?? {});
        // 立即回占位结果，让 dsh 接着发出同一步里的其余调用；收齐后会话即被取消，真实结果在下一次请求里提供。
        const handoffPrompt = "调用已交由 Toonflow 执行，结果稍后提供";
        return reply({ content: [{ type: "text", text: handoffPrompt }] });
      }
      return Response.json({ jsonrpc: "2.0", id: body.id, error: { code: -32601, message: "Method not found" } });
    },
  });
  bridge.unref();
  return `http://127.0.0.1:${bridge.port}/${runId}`;
}

const processes = new Map<string, Promise<CliProcess>>();
const children = new Set<Bun.Subprocess>();
// 宿主正常退出时结束仍在运行的 dsh；被强制结束时依靠标准输入关闭让它自行退出。
process.once("exit", () => { for (const child of children) stopProcessTree(child); });

// ACT: 每个“路由 + 模型”常驻一个 dsh acp 进程（冷启动约 10 秒），空闲十分钟后退出；图片能力由进程的默认模型决定。
async function startProcess(key: string, provider: string, model: string, forget: () => void): Promise<CliProcess> {
  const directory = join(dirname(conf.path), "cli");
  // 命令行在独立的空目录内运行，不接触工作区文件；会话记录写入数据目录，不进入用户的 dsh 目录。
  const workspace = join(directory, "workspace");
  const sessions = join(directory, "sessions", key);
  await rm(sessions, { recursive: true, force: true });
  await mkdir(workspace, { recursive: true });
  // 覆盖层是合法 YAML 的 JSON 数组。
  const patchPath = join(directory, `${key}.yml`);
  await writeAtomic(patchPath, JSON.stringify([
    { id: "acp", config: { provider, model } },
    { id: "system-prompt", config: { includeHarnessIdentity: false, includeRuntimeContext: false, personaPrefix: "" } },
    { id: "session-persistence-jsonl", config: { root: sessions } },
    ...disabledEntries.map(id => ({ id, disabled: true })),
  ]));
  let child: Bun.Subprocess<"pipe", "pipe", "pipe">;
  try {
    child = Bun.spawn(["dsh", "acp", "--patch", patchPath], {
      cwd: workspace, stdin: "pipe", stdout: "pipe", stderr: "pipe", windowsHide: true, detached: process.platform !== "win32",
    });
  } catch { fail("未找到 dsh 命令，请先安装 DeepSeek Harness 并确认它在 PATH 中"); }
  children.add(child);
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  const updates = new Map<string, (update: SessionUpdate) => void>();
  let nextId = 1;
  let diagnostics = "";
  let closed = false;
  let active = 0;
  let idle: ReturnType<typeof setTimeout> | undefined;
  const send = (message: Record<string, unknown>) => {
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    child.stdin.flush();
  };
  const stop = () => {
    if (closed) return;
    closed = true;
    clearTimeout(idle);
    forget();
    children.delete(child);
    // 关闭标准输入让服务自行收尾；仍未退出时按进程树结束。
    try { child.stdin.end(); } catch { /* 进程已退出 */ }
    setTimeout(() => stopProcessTree(child), 3000).unref();
    // dsh 的错误行以“dsh:”开头，其余标准错误输出是普通日志，不当作退出原因。
    const reason = diagnostics.split("\n").filter(line => line.startsWith("dsh:")).pop()?.trim();
    for (const request of pending.values()) request.reject(new Error(reason ? `CLI 进程已退出：${reason}` : "CLI 进程已退出"));
    pending.clear();
  };
  void (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of child.stderr) diagnostics = (diagnostics + decoder.decode(chunk, { stream: true })).slice(-4096);
  })().catch(() => undefined);
  void (async () => {
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of child.stdout) {
      buffer += decoder.decode(chunk, { stream: true });
      for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
        const line = buffer.slice(0, end).trim();
        buffer = buffer.slice(end + 1);
        if (!line) continue;
        let message: { id?: number; method?: string; result?: unknown; error?: { message?: string; data?: unknown }; params?: { sessionId?: string; update?: SessionUpdate; options?: { optionId?: string; kind?: string }[] } };
        try { message = JSON.parse(line); } catch { continue; }
        if (message.method === "session/update") updates.get(message.params?.sessionId ?? "")?.(message.params?.update ?? {});
        else if (message.method === "session/request_permission") {
          // 自带工具已全部关闭，只剩 Toonflow 提供的工具，权限由 Toonflow 自己的流程把关。
          const option = message.params?.options?.find(item => item.kind?.startsWith("allow"));
          send({ id: message.id, result: { outcome: option ? { outcome: "selected", optionId: option.optionId } : { outcome: "cancelled" } } });
        } else if (message.method) {
          if (message.id !== undefined) send({ id: message.id, error: { code: -32601, message: "Method not found" } });
        } else if (message.id !== undefined) {
          const request = pending.get(message.id);
          pending.delete(message.id);
          // dsh 的报错正文常常只有“Internal error”，真正的原因在 data 里。
          if (message.error) request?.reject(new Error(`${message.error.message || "CLI 请求失败"}${message.error.data === undefined ? "" : `：${JSON.stringify(message.error.data).slice(0, 500)}`}`));
          else request?.resolve(message.result);
        }
      }
    }
  })().catch(() => undefined).finally(stop);
  const cli: CliProcess = {
    workspace, images: false, updates,
    request: (method, params) => new Promise((resolve, reject) => {
      if (closed) return reject(new Error("CLI 进程已退出"));
      const id = nextId++;
      pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      send({ id, method, params });
    }),
    notify(method, params) { if (!closed) send({ method, params }); },
    hold() { active++; clearTimeout(idle); },
    release() {
      if (--active > 0 || closed) return;
      idle = setTimeout(stop, idleTimeout);
      idle.unref();
    },
    stop,
  };
  const startup = setTimeout(stop, 60000);
  try {
    const result = await cli.request<{ agentCapabilities?: { promptCapabilities?: { image?: boolean } } }>("initialize", { protocolVersion: 1, clientCapabilities: {} });
    cli.images = result.agentCapabilities?.promptCapabilities?.image === true;
  } finally { clearTimeout(startup); }
  return cli;
}

function getProcess(provider: string, model: string) {
  const key = createHash("sha256").update(`${provider}\0${model}`).digest("hex").slice(0, 16);
  const existing = processes.get(key);
  if (existing) return existing;
  // 启动失败或已退出的进程不保留，下次请求重新启动。
  const forget = () => { if (processes.get(key) === starting) processes.delete(key); };
  const starting: Promise<CliProcess> = startProcess(key, provider, model, forget);
  processes.set(key, starting);
  starting.catch(forget);
  return starting;
}

// 与内置协议相同的调用约定：返回事件流，错误以 error 事件交付而不是抛出。
export function streamCli(model: Model<Api>, context: Context, options?: SimpleStreamOptions) {
  const stream = createAssistantMessageEventStream();
  const signal = options?.signal;
  const message: AssistantMessage = {
    role: "assistant", content: [], api: model.api, provider: model.provider, model: model.id,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason: "stop", timestamp: Date.now(),
  };
  void (async () => {
    const runId = randomUUID();
    let cli: CliProcess | undefined;
    let sessionId: string | undefined;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => { if (cli && sessionId) cli.notify("session/cancel", { sessionId }); };
    try {
      // 与媒体供应商的 terminal 能力同一边界：只在本机单用户模式启动命令行。
      if (!getRuntimePlatform().local || isEnabled()) fail("只有桌面端或本机开发模式才能使用 CLI 供应商，多租户模式不可用", 403);
      signal?.throwIfAborted();
      const tools = context.tools ?? [];
      const payload = wireBody(context);
      const blocks = promptBlocks((await options?.onPayload?.(payload, model) ?? payload) as WireBody, tools.length > 0);
      signal?.throwIfAborted();
      // 模型 ID 可写成“dsh 路由/模型”；省略路由时使用已登录的 DeepSeek 账号。
      const separator = model.id.indexOf("/");
      const acquire = async () => {
        const next = await (separator > 0 ? getProcess(model.id.slice(0, separator), model.id.slice(separator + 1)) : getProcess("deepseek-account", model.id));
        next.hold();
        return next;
      };
      cli = await acquire();
      signal?.throwIfAborted();
      if (!cli.images && blocks.some(block => block.type === "image")) fail("所选模型不支持图片输入，请移除图片或更换模型");
      const toolCalls: { name: string; input: Record<string, unknown> }[] = [];
      let collect = () => {};
      const toolsCollected = new Promise<"tool">(resolve => { collect = () => resolve("tool"); });
      let announced = false;
      let settled = false;
      const token = randomUUID();
      if (tools.length) {
        runs.set(runId, { token, tools, call(name, input) {
          if (settled) return;
          toolCalls.push({ name, input });
          // ACT: dsh 逐个执行同一步里的工具调用，也不通知“这一步发完了”；它收到占位结果后会立刻发出下一个，
          // 因此 300 毫秒内没有新调用就视为收齐。窗口过短会漏掉后面的调用（模型下一轮会重新发起），过长则多耗一段已经开始的下一步请求。
          clearTimeout(quiet);
          quiet = setTimeout(collect, 300);
        } });
      }
      const open = (target: CliProcess) => target.request<{ sessionId: string; configOptions?: { id?: string; options?: { value?: string }[] }[] }>("session/new", {
        cwd: target.workspace,
        mcpServers: tools.length ? [{ type: "http", name: "toonflow", url: bridgeUrl(runId), headers: [{ name: "Authorization", value: `Bearer ${token}` }] }] : [],
      });
      // ACT: dsh 进程偶尔会进入“创建带工具的会话必定失败”的状态，重启后恢复；这里重启并重试一次，仍失败则如实上报。
      // 重启会中断同一进程上的其他请求，它们各自按普通错误处理。
      const created = await open(cli).catch(async () => {
        signal?.throwIfAborted();
        cli!.release();
        cli!.stop();
        cli = await acquire();
        signal?.throwIfAborted();
        return open(cli);
      });
      sessionId = created.sessionId;
      // ACT: 只在 dsh 公布了对应档位时设置推理强度；未设置或档位不匹配时沿用 dsh 的默认值。
      const effort = options?.reasoning && (model.thinkingLevelMap?.[options.reasoning] ?? options.reasoning);
      if (effort && created.configOptions?.find(item => item.id === "reasoning_effort")?.options?.some(item => item.value === effort)) {
        await cli.request("session/set_config_option", { sessionId, configId: "reasoning_effort", value: effort });
      }
      signal?.throwIfAborted();
      stream.push({ type: "start", partial: message });
      // ACT: dsh 按步骤提交文本，不提供逐 token 增量，这里每段到达即整段输出。
      cli.updates.set(sessionId, update => {
        if (settled) return;
        const text = update.content?.type === "text" ? update.content.text : undefined;
        const contentIndex = message.content.length;
        // 第一个工具调用开始执行之后到达的正文属于下一步（建立在占位结果之上），不采用。
        if (update.sessionUpdate === "tool_call") announced = true;
        else if (announced) return;
        else if (update.sessionUpdate === "agent_message_chunk" && text) {
          message.content.push({ type: "text", text });
          stream.push({ type: "text_start", contentIndex, partial: message });
          stream.push({ type: "text_delta", contentIndex, delta: text, partial: message });
          stream.push({ type: "text_end", contentIndex, content: text, partial: message });
        } else if (update.sessionUpdate === "agent_thought_chunk" && text) {
          message.content.push({ type: "thinking", thinking: text });
          stream.push({ type: "thinking_start", contentIndex, partial: message });
          stream.push({ type: "thinking_delta", contentIndex, delta: text, partial: message });
          stream.push({ type: "thinking_end", contentIndex, content: text, partial: message });
        } else if (update.sessionUpdate === "usage_update" && typeof update.used === "number") {
          // ACT: dsh 只报告上下文占用总量，不区分输入、输出与缓存；全部记为输入，供上下文用量估算使用。
          message.usage.input = message.usage.totalTokens = update.used;
        }
      });
      signal?.addEventListener("abort", cancel, { once: true });
      if (signal?.aborted) cancel();
      const prompting = cli.request<{ stopReason?: string }>("session/prompt", { sessionId, prompt: blocks });
      const outcome = await Promise.race([prompting, toolsCollected]);
      if (outcome === "tool" || toolCalls.length) {
        settled = true;
        for (const item of toolCalls) {
          const contentIndex = message.content.length;
          const call = { type: "toolCall" as const, id: `call_${randomUUID().replaceAll("-", "")}`, name: item.name, arguments: item.input };
          message.content.push(call);
          stream.push({ type: "toolcall_start", contentIndex, partial: message });
          stream.push({ type: "toolcall_delta", contentIndex, delta: JSON.stringify(call.arguments), partial: message });
          stream.push({ type: "toolcall_end", contentIndex, toolCall: call, partial: message });
        }
        // ACT: 工具由 Toonflow 执行，这里结束本次会话；下一次请求带着工具结果重新发起。
        // dsh 的 MCP 调用有 60 秒超时且逐个执行，不适合挂起等待耗时工具；要保留原生工具历史时改为限时挂起并续接同一会话。
        cancel();
        await prompting.catch(() => undefined);
        signal?.throwIfAborted();
        message.stopReason = "toolUse";
        stream.push({ type: "done", reason: "toolUse", message });
      } else {
        settled = true;
        signal?.throwIfAborted();
        if (outcome.stopReason === "refusal") throw new Error("模型拒绝了本次请求");
        if (outcome.stopReason === "cancelled") throw new Error("CLI 会话被取消");
        message.stopReason = outcome.stopReason === "max_tokens" ? "length" : "stop";
        stream.push({ type: "done", reason: message.stopReason, message });
      }
    } catch (cause) {
      message.stopReason = signal?.aborted ? "aborted" : "error";
      message.errorMessage = cause instanceof Error ? cause.message : String(cause);
      stream.push({ type: "error", reason: message.stopReason, error: message });
    } finally {
      signal?.removeEventListener("abort", cancel);
      runs.delete(runId);
      clearTimeout(quiet);
      if (cli) {
        if (sessionId) {
          cli.updates.delete(sessionId);
          void cli.request("session/close", { sessionId }).catch(() => undefined);
        }
        cli.release();
      }
      stream.end();
    }
  })();
  return stream;
}
