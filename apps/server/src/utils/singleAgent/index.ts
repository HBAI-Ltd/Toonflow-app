import { dirname, join } from "node:path";
import { mkdir, rm } from "@toonflow/file";
import { t } from "@/lib/i18n";
import { errorFromCause } from "@/lib/responseFormat";
import { createAgentSession, DefaultResourceLoader, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import type { AgentSession, ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { ImageContent } from "@earendil-works/pi-ai";
import type { QuestionContext } from "@toonflow/tools-scaffold/runtime";
import { createAgentToolContext } from "@/agent/tools";
import { createAgentModel } from "@/agent/runtime/model";
import { configureAgentRequests } from "@/agent/runtime/requests";
import { getToolResultText } from "@/agent/runtime/sessions";
import { createQuestionContext, answerQuestion } from "@/agent/bridge/question";
import { listTools, loadTool, validateToolConfig } from "@/utils/plugins/tools";
import { listNodeServerTools, loadNodeServerTool } from "@/utils/plugins/nodes";
import { browserRuntime, createBrowserContext } from "@/utils/browser";
import { currentIdentity } from "@/utils/multiTenant/context";
import { getCapability } from "@/utils/multiTenant/registry";
import { isEnabled as isMultiTenantEnabled } from "@/utils/multiTenant/mode";
import { getRuntimePlatform } from "@/lib/platform";
import conf from "@/utils/conf";
import { providerDocument } from "./providerDocument";
import type { ThinkingLevel } from "@/lib/modelReasoning";
import type { SingleAgentEvent, SingleAgentResult, SingleAgentStatus, SingleAgentToolDescriptor, SingleAgentToolReference, SingleAgentToolResult } from "./types";

type ClientCall = {
  finish(result: SingleAgentToolResult | Error): void;
  onUpdate?: Parameters<ToolDefinition["execute"]>[3];
};
type RunState = {
  id: string;
  controller: AbortController;
  session?: AgentSession;
  status: SingleAgentStatus;
  pauseRequested: boolean;
  activeActions: number;
  gate?: ReturnType<typeof Promise.withResolvers<void>>;
  finished: ReturnType<typeof Promise.withResolvers<void>>;
  send(event: SingleAgentEvent): void;
  questions?: ReturnType<typeof createQuestionContext>;
  questionIds: Set<string>;
  clientCalls: Map<string, ClientCall>;
};
type SingleSession = {
  id: string;
  adminId?: string;
  paymentAssistant: boolean;
  idleTimer?: ReturnType<typeof setTimeout>;
  cwd: string;
  workspaceAvailable: boolean;
  history: SessionManager;
  systemPrompt: string;
  tools: ToolDefinition[];
  active?: RunState;
  closed: boolean;
  closing?: Promise<void>;
};

// ACT: 临时对话只在当前进程内保存，多实例依赖部署入口的会话保持，切换实例后需重开助手。
const sessions = new Map<string, SingleSession>();

function assistantOwner() {
  if (!isMultiTenantEnabled()) return;
  const actor = currentIdentity();
  if (actor?.role !== "admin") throw Object.assign(new Error("仅管理员可使用后台助手"), { status: 403 });
  return actor.id;
}

function validatePaymentText(text: string) {
  const billing = getCapability<{ validatePaymentAssistantText?(text: string): void }>("wallet.service");
  if (!billing?.validatePaymentAssistantText) throw Object.assign(new Error("当前站点未启用支付助手"), { status: 403 });
  billing.validatePaymentAssistantText(text);
}

function getSession(sessionId: string) {
  const session = sessions.get(sessionId);
  if (!session || session.closed || session.adminId !== assistantOwner()) throw Object.assign(new Error("临时对话不存在或已关闭，请重新打开助手"), { status: 404 });
  return session;
}

export function modelPurpose(sessionId: string) {
  return getSession(sessionId).adminId ? "providerAssistant" : undefined;
}

function expireWhenIdle(session: SingleSession) {
  if (!session.adminId || session.closed) return;
  // 直接关闭网页时可能收不到 close，空闲半小时后释放临时目录和浏览器。
  session.idleTimer = setTimeout(() => {
    void disposeSession(session).catch(error => console.error("清理后台助手失败", error));
  }, 30 * 60 * 1000);
  session.idleTimer.unref();
}

function setStatus(active: RunState, status: SingleAgentStatus) {
  if (active.status === status) return;
  active.status = status;
  active.send({ type: "status", status });
}

function finishAction(active: RunState) {
  active.activeActions--;
  if (active.pauseRequested && !active.activeActions && !active.controller.signal.aborted) setStatus(active, "paused");
}

async function waitForResume(active: RunState) {
  const signal = active.controller.signal;
  signal.throwIfAborted();
  if (!active.pauseRequested) return;
  if (!active.activeActions) setStatus(active, "paused");
  active.gate ??= Promise.withResolvers<void>();
  const gate = active.gate;
  const abort = () => gate.reject(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  try { await gate.promise; signal.throwIfAborted(); }
  finally { signal.removeEventListener("abort", abort); }
}

function createClientTool(session: SingleSession, descriptor: SingleAgentToolDescriptor): ToolDefinition {
  return {
    ...descriptor,
    label: descriptor.label || descriptor.name,
    executionMode: descriptor.executionMode ?? "sequential",
    async execute(toolCallId, args, signal, onUpdate) {
      const active = session.active;
      if (!active || session.closed) throw new Error("临时对话已结束");
      signal?.throwIfAborted();
      const callId = crypto.randomUUID();
      return new Promise<SingleAgentToolResult>((resolve, reject) => {
        const finish = (result: SingleAgentToolResult | Error) => {
          if (!active.clientCalls.delete(callId)) return;
          signal?.removeEventListener("abort", abort);
          if (result instanceof Error) reject(result);
          else resolve(result);
        };
        const abort = () => finish(new Error("工具调用已取消"));
        active.clientCalls.set(callId, { finish, onUpdate });
        signal?.addEventListener("abort", abort, { once: true });
        active.send({ type: "clientTool", callId, toolCallId, name: descriptor.name, args: args as Record<string, unknown> });
      });
    },
  };
}

export async function create(options: {
  tools: (SingleAgentToolReference | SingleAgentToolDescriptor)[];
  directory?: string;
  systemPrompt?: string;
}, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const adminId = assistantOwner();
  const paymentAssistant = !!adminId && options.tools.some(tool => typeof tool === "object" && "name" in tool && tool.name === "readPaymentSource");
  if (adminId) {
    // 各助手只允许自己的一对前端工具，不能混用、指定节点或打开工作目录。
    const clientTools = new Set(paymentAssistant ? ["readPaymentSource", "submitPayment"] : ["readProviderSource", "submitProvider"]);
    const valid = options.tools.every(tool => typeof tool === "string"
      ? tool === "askUser" || tool === "browser" && getRuntimePlatform().browserSupported
      : "name" in tool && clientTools.delete(tool.name));
    if (options.directory || !valid || clientTools.size) throw Object.assign(new Error("仅可创建媒体供应商或支付方式助手"), { status: 403 });
    if (paymentAssistant) validatePaymentText(options.systemPrompt ?? "");
  }
  const id = crypto.randomUUID();
  const cwd = options.directory ?? join(dirname(conf.path), adminId ? "multiTenant" : "", "singleAgent", id);
  if (!options.directory) await mkdir(cwd, { recursive: true });
  const session: SingleSession = {
    id, adminId, paymentAssistant, cwd, workspaceAvailable: !!options.directory, history: SessionManager.inMemory(cwd),
    systemPrompt: options.systemPrompt ?? "", tools: [], closed: false,
  };
  sessions.set(id, session);
  try {
    const question: QuestionContext = { ask: (...args) => {
      const active = session.active;
      if (!active?.questions) throw new Error("临时对话未在运行");
      return active.questions.context.ask(...args);
    } };
    const context = createAgentToolContext(cwd, {}, undefined, question, session.workspaceAvailable);
    if (adminId) context.browser = createBrowserContext(cwd);
    const available = new Map((await listTools()).map(tool => [tool.name, tool]));
    let nodeServices: Awaited<ReturnType<typeof listNodeServerTools>> | undefined;
    // 记录工具来源，重名时报出两个插件。
    const names = new Map<string, string>();
    for (const input of options.tools) {
      // 指定插件和工具名，防止同名节点服务抢先匹配或插件额外导出其他工具。
      const reference = adminId && typeof input === "string" ? { plugin: input, names: [input] } : input;
      signal?.throwIfAborted();
      let definitions: ToolDefinition[];
      const label = typeof reference === "string" ? reference : "node" in reference ? reference.node : "plugin" in reference ? reference.plugin : "client";
      if (typeof reference !== "string" && "name" in reference) definitions = [createClientTool(session, reference)];
      else {
        const pluginName = typeof reference === "string" ? reference : "node" in reference ? reference.node : reference.plugin;
        let loaded: Awaited<ReturnType<typeof loadNodeServerTool>>;
        if ((typeof reference !== "string" && "node" in reference)
          || (typeof reference === "string" && (nodeServices ??= await listNodeServerTools()).some(service => service.name === pluginName))) loaded = await loadNodeServerTool(pluginName);
        else {
          const info = available.get(pluginName);
          if (!info?.enabled) throw Object.assign(new Error(t`工具插件 ${pluginName} 未安装或未启用`), { status: 400 });
          if (info.loadError) throw new Error(info.loadError);
          const tool = await loadTool(pluginName);
          loaded = { ...tool, config: validateToolConfig(tool.plugin, info.config) };
        }
        const { plugin, metadata } = loaded;
        definitions = await plugin.createTools({ ...context, config: loaded.config });
        const selected = typeof reference === "string" ? undefined : reference.names;
        if (selected?.some(name => !definitions.some(tool => tool.name === name))) throw Object.assign(new Error(t`插件 ${pluginName} 未提供所选工具`), { status: 400 });
        definitions = definitions.filter(tool => !selected || selected.includes(tool.name)).map(tool => ({
          ...tool, promptGuidelines: [...(metadata.prompt ? [metadata.prompt] : []), ...(tool.promptGuidelines ?? [])],
        }));
      }
      for (const tool of definitions) {
        if (!tool.name || typeof tool.execute !== "function") throw new Error("插件返回了无效的工具");
        const owner = names.get(tool.name);
        const duplicate = `${tool.name} ("${owner}", "${label}")`;
        if (owner) throw Object.assign(new Error(t`工具名称重复：${duplicate}`), { status: 400 });
        names.set(tool.name, label);
        session.tools.push(tool);
      }
    }
    signal?.throwIfAborted();
    expireWhenIdle(session);
    return { sessionId: id };
  } catch (error) {
    await close(id);
    throw error;
  }
}

export async function run(options: {
  sessionId: string;
  runId: string;
  prompt: string;
  images?: ImageContent[];
  providerId: string;
  modelId: string;
  thinkingLevel?: ThinkingLevel;
  includeToolResults?: boolean;
  /** 单轮内工具调用很多的调用方可以打开：接近模型上下文上限时由 SDK 自动压缩较早的内容，默认关闭。 */
  compaction?: boolean;
}, send: (event: SingleAgentEvent) => void, signal?: AbortSignal, onStart?: () => void) {
  const state = getSession(options.sessionId);
  if (state.active) throw Object.assign(new Error("此对话正在运行，请等待当前回复完成"), { status: 409 });
  if (state.paymentAssistant) {
    if (options.images?.length || options.prompt.length > 16000) throw Object.assign(new Error("支付助手每轮仅接收 16000 字以内的文字"), { status: 400 });
    validatePaymentText(options.prompt);
  }
  clearTimeout(state.idleTimer);
  const active: RunState = {
    id: options.runId, controller: new AbortController(), status: "idle", pauseRequested: false, activeActions: 0,
    finished: Promise.withResolvers<void>(), send, questionIds: new Set(), clientCalls: new Map(),
  };
  state.active = active;
  const abort = () => { active.controller.abort(signal?.reason); };
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  const stopSdk = () => { void active.session?.abort(); };
  active.controller.signal.addEventListener("abort", stopSdk, { once: true });
  const toolResults: SingleAgentResult["toolResults"] = [];
  const imageToolResults = new Map<string, SingleAgentToolResult>();
  try {
    onStart?.();
    setStatus(active, "running");
    active.controller.signal.throwIfAborted();
    active.questions = createQuestionContext(state.id, event => {
      active.questionIds.add(event.callId);
      send(event);
    }, () => active.controller.abort(new Error("用户取消了提问")));
    const turnTools = state.adminId && !state.tools.some(tool => tool.name === "browser")
      ? [...state.tools, providerDocument(options.prompt)] : state.tools;
    const tools = turnTools.map(tool => ({
      ...tool,
      async execute(...args: Parameters<ToolDefinition["execute"]>) {
        await waitForResume(active);
        active.activeActions++;
        const signal = args[2] ? AbortSignal.any([args[2], active.controller.signal]) : active.controller.signal;
        try {
          const result = await tool.execute(args[0], args[1], signal, args[3], args[4]);
          // 对外工具结果保留图片；会话内部由共享图片入口保存附件引用。
          if (result.content.some(part => part.type === "image")) imageToolResults.set(args[0], result);
          return result;
        }
        finally { finishAction(active); }
      },
    }));
    const { runtime, runtimeModel, effectiveThinkingLevel } = await createAgentModel(options.providerId, options.modelId, options.thinkingLevel, state.adminId ? "providerAssistant" : undefined);
    if (options.images?.length && !runtimeModel.input.includes("image")) throw new Error(t`所选模型不支持图片输入，请选择支持视觉的模型`);
    active.controller.signal.throwIfAborted();
    const settingsManager = SettingsManager.inMemory({
      compaction: { enabled: options.compaction === true },
      retry: { enabled: true, maxRetries: 3, baseDelayMs: 2000, provider: { maxRetries: 0 } },
    });
    const agentDir = join(state.cwd, ".agent");
    const systemPrompt = [...new Set([state.systemPrompt || "请根据用户要求完成当前任务，按需使用提供的工具。", ...tools.flatMap(tool => tool.promptGuidelines ?? [])])].filter(Boolean).join("\n\n");
    const resourceLoader = new DefaultResourceLoader({
      cwd: state.cwd, agentDir, settingsManager,
      noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
      systemPrompt: "", systemPromptOverride: () => systemPrompt, appendSystemPrompt: [],
    });
    await resourceLoader.reload();
    active.controller.signal.throwIfAborted();
    const { session } = await createAgentSession({
      cwd: state.cwd, agentDir, modelRuntime: runtime, model: runtimeModel,
      thinkingLevel: effectiveThinkingLevel, sessionManager: state.history, settingsManager, resourceLoader,
      tools: tools.map(tool => tool.name), customTools: tools,
    });
    let messageIndex = 0;
    configureAgentRequests(session, undefined, active.controller.signal, replyTo => send({ type: "retry", blockPrefix: `${messageIndex}:`, replyTo }));
    active.session = session;
    active.controller.signal.throwIfAborted();
    const streamFunction = session.agent.streamFunction;
    session.agent.streamFunction = async (...args) => {
      const compacting = session.isCompacting;
      await waitForResume(active);
      active.activeActions++;
      let stream: Awaited<ReturnType<typeof streamFunction>>;
      try { stream = await streamFunction(...args); }
      catch (error) { finishAction(active); throw error; }
      const result = stream.result();
      void result.then(() => finishAction(active), () => finishAction(active));
      // 与主 Agent 一致：摘要落进会话前拒绝空正文，否则压缩会把上下文换成一段空摘要。
      if (compacting) {
        const response = await result;
        if (response.stopReason === "stop" && !response.content.some(part => part.type === "text" && part.text.trim())) {
          throw new Error("模型返回了空摘要，已保留原上下文");
        }
      }
      return stream;
    };
    const toolBlocks = new Map<string, string>();
    // 阈值压缩失败不让本轮作废（上下文可能仍装得下）；只有模型请求随后也失败时，把压缩失败原因一并报出。
    let compactionError: string | undefined;
    session.subscribe(event => {
      if (event.type === "compaction_start" || event.type === "compaction_end") {
        send({ type: "compaction", active: event.type === "compaction_start" });
        if (event.type === "compaction_end") compactionError = event.errorMessage ? t`上下文压缩失败：${event.errorMessage}` : undefined;
      }
      if (event.type === "message_start" && event.message.role === "assistant") messageIndex++;
      if (event.type === "message_update") {
        const update = event.assistantMessageEvent;
        if ("contentIndex" in update) {
          const blockId = `${messageIndex}:${update.contentIndex}`;
          if (update.type === "text_start" || update.type === "thinking_start") send({ type: update.type === "text_start" ? "text" : "thinking", blockId, content: "" });
          if (update.type === "text_delta" || update.type === "thinking_delta") send({ type: update.type === "text_delta" ? "text" : "thinking", blockId, delta: update.delta });
          if (update.type === "text_end" || update.type === "thinking_end") send({ type: update.type === "text_end" ? "text" : "thinking", blockId, content: update.content, done: true });
          if (update.type === "toolcall_start" || update.type === "toolcall_end") {
            const part = update.type === "toolcall_end" ? update.toolCall : update.partial.content[update.contentIndex];
            if (part?.type === "toolCall") {
              toolBlocks.set(part.id, blockId);
              send({ type: "tool", blockId, tool: { id: part.id, name: part.name, args: part.arguments, status: "running" } });
            }
          }
        }
      }
      if (event.type === "message_end" && event.message.role === "assistant") {
        const toolStatus = event.message.stopReason === "error" || event.message.stopReason === "aborted" ? "interrupted" : "running";
        event.message.content.forEach((part, index) => {
          const blockId = `${messageIndex}:${index}`;
          if (part.type === "text" || part.type === "thinking") send({ type: part.type, blockId, content: part.type === "text" ? part.text : part.thinking, done: true });
          if (part.type === "toolCall") {
            toolBlocks.set(part.id, blockId);
            send({ type: "tool", blockId, tool: { id: part.id, name: part.name, args: part.arguments, status: toolStatus } });
          }
        });
      }
      if (event.type === "tool_execution_start" || event.type === "tool_execution_end" || event.type === "tool_execution_update") {
        const result = event.type === "tool_execution_end" ? event.result : event.type === "tool_execution_update" ? event.partialResult : undefined;
        send({ type: "tool", blockId: toolBlocks.get(event.toolCallId) ?? event.toolCallId, tool: {
          id: event.toolCallId, name: event.toolName, status: event.type === "tool_execution_end" ? active.controller.signal.aborted ? "interrupted" : event.isError ? "error" : "success" : "running",
          ...(event.type === "tool_execution_start" ? { args: event.args } : { result: getToolResultText(result!.content) }),
        } });
        if (event.type === "tool_execution_end") {
          const result = { id: event.toolCallId, name: event.toolName, result: event.isError ? event.result : imageToolResults.get(event.toolCallId) ?? event.result };
          imageToolResults.delete(event.toolCallId);
          if (options.includeToolResults !== false) toolResults.push(result);
          send({ type: "toolResult", ...result });
        }
      }
    });
    await session.prompt(options.prompt, { expandPromptTemplates: false, images: options.images });
    active.controller.signal.throwIfAborted();
    const reply = session.messages.findLast(message => message.role === "assistant");
    if (!reply || reply.role !== "assistant") throw new Error("模型未返回回复");
    const withCompactionError = (message: string) => compactionError ? `${message}（${compactionError}）` : message;
    if (reply.stopReason === "error" || reply.stopReason === "aborted") throw new Error(withCompactionError(reply.errorMessage || "模型请求失败"));
    if (reply.stopReason === "length") throw new Error(withCompactionError("模型回复因长度限制被截断，未能完整生成回答。"));
    send({ type: "complete", text: reply.content.filter(part => part.type === "text").map(part => part.text).join("\n"), toolResults });
  } catch (error) {
    send({ type: "error", message: active.controller.signal.aborted ? "本次回复已停止" : error instanceof Error ? errorFromCause(error).message : "临时对话执行失败" });
  } finally {
    active.controller.signal.removeEventListener("abort", stopSdk);
    signal?.removeEventListener("abort", abort);
    active.questions?.dispose();
    for (const call of active.clientCalls.values()) call.finish(new Error("临时对话已结束"));
    try {
      if (active.session) {
        try { await active.session.abort(); }
        finally { active.session.dispose(); }
      }
    } finally {
      state.active = undefined;
      expireWhenIdle(state);
      try { setStatus(active, "idle"); send({ type: "done" }); }
      finally { active.finished.resolve(); }
    }
  }
}

export async function control(sessionId: string, action: "pause" | "resume" | "stop" | "close", runId?: string) {
  if (action === "close") { await close(sessionId); return { status: "idle" as const }; }
  const active = getSession(sessionId).active;
  if (!active) return { status: "idle" as const };
  if (active.id !== runId) throw Object.assign(new Error("当前回复已变化，控制请求已失效"), { status: 409 });
  if (action === "pause") {
    active.pauseRequested = true;
    setStatus(active, active.activeActions ? "pausing" : "paused");
  } else if (action === "resume") {
    active.pauseRequested = false;
    active.gate?.resolve();
    active.gate = undefined;
    setStatus(active, "running");
  } else {
    active.controller.abort(new Error("本次回复已停止"));
    await active.finished.promise;
    return { status: "idle" as const };
  }
  return { status: active.status };
}

export function toolResult(sessionId: string, callId: string, response: { result?: SingleAgentToolResult; error?: string; partial?: boolean }) {
  const session = getSession(sessionId);
  const call = session.active?.clientCalls.get(callId);
  if (!call) throw Object.assign(new Error("工具调用不存在或已结束"), { status: 404 });
  if (session.paymentAssistant) {
    if (response.error) validatePaymentText(response.error);
    for (const part of response.result?.content ?? []) {
      if (part.type !== "text") throw Object.assign(new Error("支付助手只接受文本工具结果"), { status: 400 });
      validatePaymentText(part.text);
    }
  }
  if (response.partial) { if (response.result) call.onUpdate?.(response.result); return; }
  call.finish(response.error !== undefined ? new Error(response.error) : response.result!);
}

export function answer(sessionId: string, callId: string, response: Parameters<typeof answerQuestion>[2]) {
  const session = getSession(sessionId);
  if (!session.active?.questionIds.has(callId)) throw Object.assign(new Error("提问不属于此对话或已结束"), { status: 404 });
  if (session.paymentAssistant) {
    validatePaymentText(response.answer ?? "");
    if (response.values !== undefined) validatePaymentText(JSON.stringify(response.values));
  }
  const result = answerQuestion(session.id, callId, response);
  session.active.questionIds.delete(callId);
  return result;
}

export function getBrowserScope(sessionId: string, browserSessionId: string): string {
  const session = getSession(sessionId);
  if (!browserRuntime.hasOwner(session.cwd, session.history.getSessionId(), browserSessionId)) throw Object.assign(new Error("浏览器会话不属于此临时对话"), { status: 404 });
  return session.cwd;
}

export function assertWorkspaceBrowserAccess(browserSessionId: string) {
  if (isMultiTenantEnabled()) throw Object.assign(new Error("只能操作供应商助手的浏览器"), { status: 403 });
  // ACT: 临时对话数量由打开的弹窗决定；若未来支持大量常驻任务，改用浏览器会话到任务的索引。
  for (const session of sessions.values()) {
    if (browserRuntime.hasOwner(session.cwd, session.history.getSessionId(), browserSessionId)) throw Object.assign(new Error("请通过临时对话身份访问此浏览器"), { status: 403 });
  }
}

export async function close(sessionId: string) {
  const session = sessions.get(sessionId);
  if (!session || session.adminId !== assistantOwner()) return;
  return disposeSession(session);
}

async function disposeSession(session: SingleSession) {
  if (session.closing) return session.closing;
  clearTimeout(session.idleTimer);
  session.closed = true;
  const active = session.active;
  active?.controller.abort(new Error("临时对话已关闭"));
  active?.questions?.dispose();
  if (active) for (const call of active.clientCalls.values()) call.finish(new Error("临时对话已关闭"));
  session.closing = (async () => {
    try {
      try { await browserRuntime.closeOwner(session.cwd, session.history.getSessionId()); }
      finally { await active?.finished.promise; }
    } finally {
      sessions.delete(session.id);
      // 仅清理 create 分配的私有目录，用户提供的工作区由用户管理。
      if (!session.workspaceAvailable) await rm(session.cwd, { recursive: true, force: true });
    }
  })();
  return session.closing;
}
