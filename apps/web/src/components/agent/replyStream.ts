import { reactive, type Ref } from "vue";
import { throttle } from "lodash-es";
import type { AgentEvent } from "@toonflow/server/agent/types";
import type { AgentMessage, AgentMessagePart } from "./types";

export async function* readAgentEvents<T extends { type: string; message?: unknown } = AgentEvent>(response: Response, signal: AbortSignal) {
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const detail = typeof payload?.message === "string" ? payload.message : "";
    throw Object.assign(new Error(detail || `请求失败（${response.status}）`), {
      terminal: true,
      status: response.status,
      code: payload?.code,
    });
  }
  if (!response.body) throw new Error("未收到响应流");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const cancelReader = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancelReader, { once: true });
  let pending = "";
  try {
    signal.throwIfAborted();
    while (true) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      pending += value ?? "";
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      if (done) lines.push(pending);
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line) as T;
        if (event.type === "error") throw Object.assign(new Error(typeof event.message === "string" ? event.message : "请求失败"), { terminal: true });
        if (event.type === "done") return;
        yield event;
        signal.throwIfAborted();
      }
      if (done) throw new Error("连接已中断，请重试");
    }
  } finally {
    signal.removeEventListener("abort", cancelReader);
    cancelReader();
    reader.releaseLock();
  }
}

export type AgentErrorKind = "validation" | "config" | "balance" | "permission" | "network" | "safety" | "unknown";

export interface AgentErrorFeedback {
  kind: AgentErrorKind;
  message: string;
  nextStep: string;
}

const balancePattern = /余额不足|额度不足|积分不足|insufficient (?:balance|funds|credits)|payment required/i;
const permissionPattern = /未登录|请先登录|无权限|没有权限|权限不足|unauthorized|forbidden|登录状态/i;
const configPattern = /模型.*(?:不存在|不可用|不支持|未配置|初始化失败)|配置.*模型|模型供应商|provider|api key|请先选择模型|没有可用的 ?AI ?模型|模型目录/i;
const safetyPattern = /内容安全|安全审核|审核未通过|敏感内容|违规|content (?:policy|filter)|safety/i;
const networkPattern = /failed to fetch|fetch failed|load failed|networkerror|network request failed|network connection was lost|econnrefused|econnreset|enotfound|timed out|timeout|连接已中断|连接中断|服务端未确认|网络/i;
const validationPattern = /参数|校验|不能为空|无效|invalid|required/i;

export function isBalanceAgentMessage(message: string) {
  return balancePattern.test(message);
}

function errorDetail(error: unknown) {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "";
}

// ACT: 统一归类 Agent 失败反馈；只依据现有错误码/状态码与文案，不改变模型网关、权限和计费边界。
export function describeAgentError(error: unknown): AgentErrorFeedback {
  const response = (error as { response?: { status?: number; data?: { message?: unknown } } } | null)?.response;
  const responseMessage = typeof response?.data?.message === "string" ? response.data.message : "";
  const detail = (responseMessage || errorDetail(error)).trim();
  const status = (error as { status?: number } | null)?.status ?? response?.status;
  if (balancePattern.test(detail) || status === 402) {
    return { kind: "balance", message: detail || "账户余额或额度不足", nextStep: "请充值或切换可用模型后重新生成" };
  }
  if (status === 401 || status === 403 || permissionPattern.test(detail)) {
    return { kind: "permission", message: detail || "登录状态失效或没有访问权限", nextStep: "请检查登录状态与工作区访问权限后重试" };
  }
  if (safetyPattern.test(detail)) {
    return { kind: "safety", message: detail || "内容未通过安全审核", nextStep: "请调整输入内容后重新发送" };
  }
  if (configPattern.test(detail)) {
    return { kind: "config", message: detail, nextStep: "请在设置中检查模型供应商与模型配置后重试" };
  }
  if (networkPattern.test(detail)) {
    const message = /[\u4e00-\u9fa5]/.test(detail) ? detail : "网络连接失败，未收到服务端响应";
    return { kind: "network", message, nextStep: "请检查网络或服务状态后重试；若任务可能已提交，请先核对会话状态，避免重复发送" };
  }
  if (status === 400 || status === 409 || status === 422 || validationPattern.test(detail)) {
    return { kind: "validation", message: detail || "请求参数无效", nextStep: "请检查输入内容与工作区状态后重试" };
  }
  const fallback = status && status >= 500 ? `服务暂时不可用（${status}）` : "请求失败";
  return {
    kind: "unknown",
    message: detail || fallback,
    nextStep: "请稍后重试；若任务可能已提交，请先核对会话与任务状态，避免重复发送",
  };
}

export function formatAgentError(feedback: AgentErrorFeedback) {
  const separator = /[。！？.!?]$/.test(feedback.message) ? "" : "。";
  return `${feedback.message}${separator}${feedback.nextStep}`;
}

export function createReplyStream(reply: AgentMessage) {
  const parts = reply.parts!;
  let thinkingPart: Extract<AgentMessagePart, { type: "thinking" }> | undefined;
  let thinkingStartedAt = 0;
  let thinkingDuration = 0;
  const pendingContent = new Map<Exclude<AgentMessagePart, { type: "tool" }>, string>();
  // ACT: 合并 50 ms 内的文本增量，避免 Markdown 每个 token 都重新解析全文；结束时立即补齐。
  const flushContent = throttle(() => {
    for (const [part, content] of pendingContent) part.content = content;
    pendingContent.clear();
    if (thinkingPart) thinkingPart.duration = thinkingDuration + (performance.now() - thinkingStartedAt) / 1000;
  }, 50);

  function finishThinking() {
    if (!thinkingPart) return;
    flushContent.flush();
    thinkingPart.duration = thinkingDuration + (performance.now() - thinkingStartedAt) / 1000;
    thinkingPart.collapsed = true;
    thinkingPart = undefined;
  }

  function receive(event: Extract<AgentEvent, { type: "text" | "thinking" | "tool" | "question" | "retry" }>) {
    if (event.type === "retry") {
      if (thinkingPart?.id.startsWith(event.blockPrefix)) thinkingPart = undefined;
      for (let index = parts.length - 1; index >= 0; index--) {
        const part = parts[index]!;
        if (!part.id.startsWith(event.blockPrefix)) continue;
        if (part.type !== "tool") pendingContent.delete(part);
        parts.splice(index, 1);
      }
      if (!pendingContent.size) flushContent.cancel();
      reply.content = parts.filter(part => part.type === "text").map(part => pendingContent.get(part) ?? part.content).join("\n\n");
      reply.error = undefined;
      return;
    }
    if (event.type === "question") {
      const part = parts.find(part => part.type === "tool" && part.tool.id === event.toolCallId);
      if (part?.type !== "tool") throw new Error("提问缺少对应的工具调用");
      part.tool.question = { callId: event.callId, title: event.title, question: event.question, options: event.options, fields: event.fields };
      return;
    }
    if (event.type === "tool") {
      const part = parts.find((part): part is Extract<AgentMessagePart, { type: "tool" }> => part.type === "tool" && part.id === event.blockId);
      if (part) Object.assign(part.tool, event.tool);
      else {
        finishThinking();
        parts.push({ id: event.blockId, type: "tool", tool: event.tool });
      }
      return;
    }
    const existing = parts.find((part): part is Exclude<AgentMessagePart, { type: "tool" }> => part.type !== "tool" && part.id === event.blockId);
    const part = existing ?? reactive<Exclude<AgentMessagePart, { type: "tool" }>>({ id: event.blockId, type: event.type, content: "" });
    if (!existing) parts.push(part);
    if (part.type === "thinking" && !event.done && thinkingPart !== part) {
      finishThinking();
      thinkingPart = part;
      thinkingStartedAt = performance.now();
      thinkingDuration = part.duration ?? 0;
      part.collapsed = false;
    }
    if (part.type === "text") finishThinking();
    pendingContent.set(part, event.content ?? (pendingContent.get(part) ?? part.content) + (event.delta ?? ""));
    flushContent();
    if (event.done) {
      flushContent.flush();
      if (part.type === "thinking" && thinkingPart === part) finishThinking();
    }
  }

  function finish() {
    flushContent.flush();
    flushContent.cancel();
    finishThinking();
    reply.content = parts.filter(part => part.type === "text").map(part => part.content).join("\n\n");
    reply.streaming = false;
    for (const part of parts) {
      if (part.type === "tool" && part.tool.status === "running") part.tool.status = "interrupted";
    }
  }

  return { receive, finish };
}

// 父会话请求和转发的子会话事件共用消息归并，切换界面不改变正在接收的回复。
export function createConversationStream(messages: Ref<AgentMessage[]>) {
  let reply: AgentMessage | undefined;
  let stream: ReturnType<typeof createReplyStream> | undefined;

  function finish() {
    stream?.finish();
    if (reply && !reply.content.trim() && !reply.parts?.some(part => part.type === "tool" || part.content.trim()) && !reply.error) {
      messages.value = messages.value.filter(message => message !== reply);
    }
    stream = undefined;
    reply = undefined;
  }

  function begin(message: AgentMessage) {
    finish();
    reply = message;
    stream = createReplyStream(message);
  }

  function ensureReply(userId?: string) {
    if (reply && userId && reply.replyTo && reply.replyTo !== userId) finish();
    if (!reply) {
      const taskMessage = messages.value.findLast(message => message.agentMessage?.startsTurn
        ? !userId || message.id === userId
        : message.role === "user" && (userId ? message.entryId === userId : !message.queueId || !!message.entryId));
      let last = messages.value.findLast(message => message.role === "assistant" && message.streaming);
      if (last && userId && last.replyTo !== userId) {
        begin(last);
        finish();
        last = undefined;
      }
      const message = last ?? reactive<AgentMessage>({ id: crypto.randomUUID(), role: "assistant", content: "", parts: [], streaming: true,
        replyTo: userId ?? (taskMessage?.agentMessage ? taskMessage.id : taskMessage?.entryId), delivery: taskMessage?.delivery });
      if (!last) messages.value.push(message);
      begin(message);
    }
    if (userId) reply!.replyTo = userId;
    return stream!;
  }

  function receive(event: AgentEvent) {
    if (event.type === "retry" && event.replyTo && reply?.replyTo !== event.replyTo) {
      const previous = messages.value.findLast(message => message.role === "assistant" && message.replyTo === event.replyTo && !message.report && !message.agentMessage);
      if (previous) createReplyStream(previous).receive(event);
    } else if (event.type === "agentMessage" && event.startsTurn) {
      ensureReply(event.id);
      reply!.delivery = undefined;
    } else if (event.type === "userMessage") {
      const existing = messages.value.find(message => message.role === "user"
        && (message.entryId === event.id || (event.queueId && message.queueId === event.queueId)));
      if (existing) {
        existing.entryId = event.id;
        existing.queueId = event.queueId ?? existing.queueId;
        existing.content = event.content ?? existing.content;
        existing.attachments = event.attachments ?? existing.attachments;
        existing.error = undefined;
        existing.mentions = event.mentions;
        existing.delivery = event.delivery;
      } else messages.value.push({ id: event.id, entryId: event.id, queueId: event.queueId, role: "user", content: event.content ?? "", attachments: event.attachments, mentions: event.mentions, delivery: event.delivery });
      ensureReply(event.id);
      reply!.delivery = event.delivery;
    } else if (["text", "thinking", "tool", "question", "retry"].includes(event.type)) {
      ensureReply().receive(event as Extract<AgentEvent, { type: "text" | "thinking" | "tool" | "question" | "retry" }>);
    } else if (event.type === "error") {
      ensureReply();
      reply!.error = event.message;
      finish();
    } else if (event.type === "done") finish();
  }

  return { begin, receive, finish };
}
