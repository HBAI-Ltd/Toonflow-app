import { homedir } from "node:os";
import { join } from "node:path";
import type { Tool } from "@earendil-works/pi-ai";
import { t } from "@/lib/i18n";
import { thinkingLevels, type ReasoningEfforts } from "@/lib/modelReasoning";
import type { CliAdapter, PromptBlock, SessionUpdate } from "@/utils/ai/cli/adapters";

export type Transport = {
  request<T>(method: string, params: unknown): Promise<T>;
  send(message: Record<string, unknown>): void;
};
type ModelEntry = { id: string; displayName: string; supportedReasoningEfforts: { reasoningEffort: string }[] };
type ThreadStart = { thread: { id: string }; isolatedDynamicTools?: boolean };
type Turn = { id: string; status: string; error?: { message: string } };
export type CodexEvent = {
  threadId?: string; turn?: Turn; delta?: string; tokenUsage?: { last: { totalTokens: number } };
  tool?: string; namespace?: string | null; arguments?: Record<string, unknown>;
};
type Session = {
  tools: Map<string, string>;
  call(name: string, args: Record<string, unknown>): void;
  turnId?: string;
  cancelled?: boolean;
  update?: (update: SessionUpdate) => void;
  done?: (result: { stopReason?: string }) => void;
  fail?: (error: Error) => void;
};

const toolName = (name: string) => "toonflow_" + name;
const basePrompt = "按照用户消息中的系统指令与对话记录继续完成对话。";
const toolPrompt = "需要操作时仅使用本次请求提供的 Toonflow 工具。";

function connect({ request, send }: Transport, cwd: string, model: string) {
  const sessions = new Map<string, Session>();
  const unsubscribe = (threadId: string) => void request("thread/unsubscribe", { threadId }).catch(() => undefined);
  async function checkAccount() {
    const status = await request<{ requiresOpenaiAuth: boolean; account: unknown }>("account/read", { refreshToken: false });
    if (status.requiresOpenaiAuth && !status.account) throw Object.assign(new Error("CLI 未登录"), { detail: "codex" });
  }
  function interrupt(threadId: string, session: Session) {
    if (session.turnId) void request("turn/interrupt", { threadId, turnId: session.turnId }).catch(() => undefined);
  }
  return {
    async initialize() {
      await request("initialize", { clientInfo: { name: "toonflow", version: "1" }, capabilities: { experimentalApi: true } });
      send({ method: "initialized", params: {} });
    },
    async models(ids: string[]) {
      await checkAccount();
      const models: { id: string; label: string; reasoningEfforts: ReasoningEfforts }[] = [];
      let cursor: string | null = null;
      do {
        const page: { data: ModelEntry[]; nextCursor?: string } = await request("model/list", { cursor });
        for (const entry of page.data) {
          if (ids.length && !ids.includes(entry.id)) continue;
          const levels = thinkingLevels.filter(level => entry.supportedReasoningEfforts.some(item => item.reasoningEffort === level));
          models.push({ id: entry.id, label: entry.displayName || entry.id, reasoningEfforts: levels.length ? Object.fromEntries(levels.map(level => [level, level])) : false });
        }
        cursor = page.nextCursor ?? null;
      } while (cursor);
      return models;
    },
    async open(tools: Tool[], call: Session["call"]) {
      // 仅使用线程级动态工具。旧版本可能忽略请求字段，必须在发送提示词前核对服务端确认。
      await checkAccount();
      const opened = await request<ThreadStart>("thread/start", {
        cwd, ephemeral: true, environments: [], approvalPolicy: "never", sandbox: "read-only",
        ...(model === "default" ? {} : { model }),
        baseInstructions: basePrompt, developerInstructions: toolPrompt, isolatedDynamicTools: true,
        dynamicTools: tools.map(tool => ({ type: "function", name: toolName(tool.name), description: tool.description, inputSchema: tool.parameters })),
      });
      const sessionId = opened.thread?.id;
      if (!sessionId || opened.isolatedDynamicTools !== true) {
        if (sessionId) unsubscribe(sessionId);
        throw new Error(t`Codex 未确认工具隔离，未发送提示词。请升级 Codex CLI 后重试。`);
      }
      sessions.set(sessionId, { tools: new Map(tools.map(tool => [toolName(tool.name), tool.name])), call });
      return { sessionId };
    },
    async prompt(threadId: string, blocks: PromptBlock[], effort: string | undefined, update: (update: SessionUpdate) => void) {
      const session = sessions.get(threadId)!;
      if (session.cancelled) return { stopReason: "cancelled" };
      session.update = update;
      const input = blocks.map(block => block.type === "text" ? { ...block, text_elements: [] } : { type: "image", url: `data:${block.mimeType};base64,${block.data}` });
      return new Promise<{ stopReason?: string }>((resolve, reject) => {
        session.done = resolve;
        session.fail = reject;
        void request<{ turn: Turn }>("turn/start", { threadId, input, effort }).then(({ turn }) => {
          session.turnId = turn.id;
          if (session.cancelled) interrupt(threadId, session);
        }).catch(reject);
      });
    },
    receive(method: string, id: number | string | undefined, params: CodexEvent) {
      const session = params.threadId && sessions.get(params.threadId);
      if (id !== undefined) {
        const name = session && params.tool && session.tools.get(params.tool);
        if (method !== "item/tool/call" || !session || !session.done || session.cancelled || !name || params.namespace != null ||
          !params.arguments || typeof params.arguments !== "object" || Array.isArray(params.arguments)) {
          send({ id, error: { code: -32601, message: "Tool unavailable" } });
          return;
        }
        session.call(name, params.arguments);
        send({ id, result: { success: true, contentItems: [{ type: "inputText", text: "调用已交由 Toonflow 执行，结果稍后提供" }] } });
        return;
      }
      if (!session || session.cancelled) return;
      if (method === "item/agentMessage/delta" || method === "item/reasoning/summaryTextDelta") {
        session.update?.({ sessionUpdate: method === "item/agentMessage/delta" ? "agent_message_chunk" : "agent_thought_chunk", content: { type: "text", text: params.delta } });
      } else if (method === "thread/tokenUsage/updated") {
        session.update?.({ sessionUpdate: "usage_update", used: params.tokenUsage?.last.totalTokens });
      } else if (method === "turn/completed" && params.turn) {
        if (params.turn.status === "failed") session.fail?.(new Error(params.turn.error?.message || "CLI 请求失败"));
        else session.done?.({ stopReason: params.turn.status === "interrupted" ? "cancelled" : "end_turn" });
      }
    },
    cancel(threadId: string) {
      const session = sessions.get(threadId);
      if (!session || session.cancelled) return;
      session.cancelled = true;
      session.done?.({ stopReason: "cancelled" });
      interrupt(threadId, session);
    },
    close(threadId: string) {
      sessions.delete(threadId);
      unsubscribe(threadId);
    },
    stop(error: Error) {
      for (const session of sessions.values()) session.fail?.(error);
      sessions.clear();
    },
  };
}

const codex: CliAdapter = {
  id: "codex",
  label: "Codex",
  command: "codex",
  npmEntry: "@openai/codex/bin/codex.js",
  catalogModel: "default",
  loginHint: "在终端运行 codex login",
  modelHint: "模型 ID 填 Codex 的模型名，例如 gpt-5.4；填 default 使用 Codex 的默认模型。",
  extraPaths: ["/opt/homebrew/bin", "/usr/local/bin", join(homedir(), ".bun/bin"), join(homedir(), ".npm-global/bin"), join(homedir(), ".local/bin")],
  checkVersion(version) {
    const match = /^codex-cli (\d+)\.(\d+)\./.exec(version);
    if (!match || (Number(match[1]) === 0 && Number(match[2]) < 180)) throw new Error(t`Codex 未确认工具隔离，未发送提示词。请升级 Codex CLI 后重试。`);
  },
  connect,
  args: ["app-server"],
  toolName,
  exitReason: stderr => stderr.split("\n").filter(line => /error/i.test(line)).pop()?.trim(),
};

export default codex;
export type CodexSession = ReturnType<typeof connect>;
