import { Router } from "express";
import { z } from "zod";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { appendFile, mkdir } from "@toonflow/file";
import type { CanvasInfo } from "@toonflow/tools-scaffold/runtime";
import type { AgentEvent } from "@/agent/runtime/types";
import { buildIntentContract, evaluateIntentGate } from "@/agent/runtime/intent";
import type { IntentGateAdapter } from "@/agent/tools";
import { validateFields } from "@/lib/middleware";
import u from "@/utils";
import { translateError, translateMessage } from "@/lib/i18n";
import { thinkingLevels } from "@/lib/modelReasoning";
import { getAgentModelConfiguration } from "@/agent/runtime/model";

const inputSchema = z.object({
  prompt: z.string().trim(), directory: z.string().min(1),
  runId: z.uuid().optional(),
  expectedRunId: z.uuid().optional(),
  attachments: u.agent.agentAttachmentsSchema.optional(),
  mentions: u.agent.agentMentionsSchema.optional(),
  providerId: z.string().min(1), modelId: z.string().min(1),
  thinkingLevel: z.enum(thinkingLevels).optional(),
  sessionFile: z.string().regex(/^[\w-]+\.jsonl$/).optional(),
  resendFrom: z.string().min(1).max(128).optional(),
  streamingBehavior: z.enum(["steer", "followUp"]).optional(),
  canvas: z.strictObject({
    // 允许空 id：尚未打开画布时前端仍会带上画布上下文，Agent 可据此调用 addCanvas/getCanvas。
    id: z.string().max(256),
    tools: z.array(z.strictObject({
      nodeId: z.string().min(1).max(256),
      name: z.string().max(101).regex(/^node:[a-z][a-zA-Z0-9]*$/),
      nodeLabel: z.string().max(200).optional(),
      description: z.string().max(4000),
      parameters: z.record(z.string(), z.json()).refine(value => value.type === "object", "函数参数必须是 object JSON Schema"),
    })).max(1000),
  }).optional(),
  context: z.strictObject({
    panel: z.string().max(80).optional(),
    recentAction: z.string().max(200).optional(),
  }).optional(),
});

export default Router().post("/", validateFields(inputSchema.shape), async (req, res) => {
  const { directory, canvas, context, runId = crypto.randomUUID(), ...options } = req.body as z.infer<typeof inputSchema>;
  if (options.streamingBehavior && !options.expectedRunId) {
    throw Object.assign(new Error("排队或引导需要指定当前任务标识，请刷新对话后重试"), { status: 400 });
  }
  const controller = new AbortController();
  let bridge: ReturnType<typeof u.canvas.createCanvasContext> | undefined;
  let questions: ReturnType<typeof u.question.createQuestionContext> | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let send: ((event: AgentEvent) => void) | undefined;
  let intentGate: IntentGateAdapter | undefined;
  let unregister = () => {};
  const finished = Promise.withResolvers<void>();
  const close = () => { clearInterval(heartbeat); bridge?.dispose(); questions?.dispose(); controller.abort(new DOMException("连接已中断", "AbortError")); };
  const stop = () => { controller.abort(new DOMException("已停止生成", "AbortError")); close(); };
  res.once("close", close);
  req.once("aborted", close);
  req.socket.once("close", close);
  try {
    if (req.aborted || res.destroyed || req.socket.destroyed) close();
    controller.signal.throwIfAborted();
    const workspace = u.workspace.resolveWorkspace(req, directory);
    const run = { runId, directory: workspace.then(cwd => cwd, () => undefined), abort: stop, finished: finished.promise };
    unregister = u.agent.registerAgentRun(run);
    const cwd = await workspace;
    controller.signal.throwIfAborted();
    await getAgentModelConfiguration(options.providerId, options.modelId, options.thinkingLevel);
    res.set({ "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" });
    res.flushHeaders();
    send = (event: AgentEvent) => {
      if (event.type === "error") event = { ...event, message: translateMessage(event.message) };
      if (event.type === "session") options.sessionFile = event.file;
      u.agent.trackAgentEvent(cwd, options.sessionFile, event);
      if (!res.destroyed && !res.writableEnded) res.write(`${JSON.stringify(event)}\n`);
    };
    // 意图契约：只记录分类结果与哈希，不落用户原文；审计失败不阻断问答。
    const intentSettings = (u.conf.get("settings", {}) as {
      agent?: { intent?: { enabled?: unknown; audit?: unknown; writeGate?: unknown } };
    }).agent?.intent;
    if (intentSettings?.enabled !== false) {
      const sessionHash = createHash("sha256").update(options.sessionFile ?? runId).digest("hex").slice(0, 16);
      const contract = buildIntentContract({ text: options.prompt, runId, sessionHash, context });
      send({ type: "intent", intent: contract });
      if (intentSettings?.writeGate !== false) {
        // ACT: 当前无前端确认通道，写动作一律拒绝；前端补齐确认交互后再放开。
        intentGate = {
          evaluate: (kind, actionId) => kind === "read"
            ? "allow"
            : evaluateIntentGate(contract, { kind, id: actionId }),
          // 复用既有提问通道做人工确认；用户拒绝或提问失败时按拒绝处理。
          confirm: async actionId => {
            const questionContext = questions;
            if (!questionContext) return false;
            try {
              const answer = await questionContext.context.ask(
                `intent-gate-${actionId}`,
                {
                  title: "确认写操作",
                  question: `意图「${contract.category}」将执行 ${actionId}，是否允许？`,
                  options: ["允许", "取消"],
                },
                controller.signal,
              );
              return answer.answer === "允许";
            } catch {
              return false;
            }
          },
        };
      }
      if (intentSettings?.audit !== false) {
        const auditDirectory = join(cwd, ".agent", "intents");
        const promptHash = createHash("sha256").update(options.prompt).digest("hex");
        void mkdir(auditDirectory, { recursive: true })
          .then(() => appendFile(join(auditDirectory, `${sessionHash}.jsonl`), `${JSON.stringify({ sessionHash, promptHash, intent: contract })}\n`, "utf8"))
          .catch(() => undefined);
      }
    }
    bridge = canvas ? u.canvas.createCanvasContext(cwd, canvas as CanvasInfo, send, reason => controller.abort(reason)) : undefined;
    questions = u.question.createQuestionContext(cwd, send, stop);
    heartbeat = setInterval(() => {
      if (!res.destroyed && !res.writableEnded && !res.writableNeedDrain) res.write("\n");
    }, 20000);
    await u.agent.run({ ...options, runId, cwd, canvas: bridge?.context, question: questions.context, signal: controller.signal, onCancel: stop, intentGate }, send);
    send({ type: "done" });
  } catch (error) {
    if (!res.headersSent) throw error;
    send?.({ type: "error", message: error instanceof Error ? translateError(error) : translateMessage("Agent 运行失败") });
  } finally {
    clearInterval(heartbeat);
    res.off("close", close);
    req.off("aborted", close);
    req.socket.off("close", close);
    bridge?.dispose();
    questions?.dispose();
    unregister();
    finished.resolve();
    if (res.headersSent && !res.writableEnded) res.end();
  }
});
