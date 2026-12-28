import { z } from "zod";
import type { QuestionAnswer, QuestionContext, QuestionRequest } from "@toonflow/tools-scaffold/runtime";
import type { AgentEvent } from "@/agent/runtime/types";
import { currentIdentity } from "@/utils/multiTenant/context";

// 只由服务端面板工具标记。普通提问、表单和浏览器回传的 JSON 都不能自行开启认领。
export const canClaimPanelQuestion = Symbol("canClaimPanelQuestion");
type PendingQuestion = {
  cwd: string;
  userId?: string;
  request: QuestionRequest & { requiresLocalApproval?: boolean; [canClaimPanelQuestion]?: () => boolean };
  claimed?: boolean;
  cancel(): void;
  finish(result: QuestionAnswer | Error): void;
};

// ACT: 提问随当前流存活，不设用户答题超时；断开或停止时取消，多进程时需共享通道。
const pendingQuestions = new Map<string, PendingQuestion>();

export function createQuestionContext(cwd: string, send: (event: Extract<AgentEvent, { type: "question" }>) => void, onCancel?: () => void) {
  const userId = currentIdentity()?.id;
  const activeQuestions = new Set<string>();
  let disposed = false;
  const context: QuestionContext = {
    async ask(toolCallId, request, signal) {
      if (disposed) throw new Error("提问所属对话已结束");
      signal?.throwIfAborted();
      const callId = crypto.randomUUID();
      return new Promise((resolve, reject) => {
        const finish = (result: QuestionAnswer | Error) => {
          if (!pendingQuestions.delete(callId)) return;
          activeQuestions.delete(callId);
          signal?.removeEventListener("abort", abort);
          if (result instanceof Error) reject(result);
          else resolve(result);
        };
        const abort = () => finish(signal?.reason instanceof Error ? signal.reason : new Error("提问已取消"));
        pendingQuestions.set(callId, { cwd, userId, request, finish, cancel() { onCancel?.(); abort(); } });
        activeQuestions.add(callId);
        signal?.addEventListener("abort", abort, { once: true });
        try { send({ ...request, type: "question", toolCallId, callId }); }
        catch (error) { finish(error instanceof Error ? error : new Error("发送提问失败")); }
      });
    },
  };
  return {
    context,
    dispose() {
      disposed = true;
      for (const callId of activeQuestions) pendingQuestions.get(callId)?.finish(new Error("提问所属对话已结束"));
    },
  };
}

export function answerQuestion(cwd: string, callId: string, response: { answer?: string; values?: unknown; cancelled?: boolean; skipped?: boolean; claim?: true }, local = false) {
  const pending = pendingQuestions.get(callId);
  if (!pending || pending.cwd !== cwd || pending.userId !== currentIdentity()?.id) throw Object.assign(new Error("提问不存在或已结束"), { status: 404 });
  if (response.claim) {
    const canClaim = pending.request[canClaimPanelQuestion];
    if (!canClaim || response.answer !== undefined || response.values !== undefined || response.cancelled || response.skipped) {
      throw Object.assign(new Error("只能单独认领待确认的面板操作"), { status: 400 });
    }
    if (pending.claimed) throw Object.assign(new Error("此面板操作已认领，请勿重复提交"), { status: 409 });
    if (!canClaim()) throw Object.assign(new Error("计划模式中不能执行面板工具"), { status: 409 });
    pending.claimed = true;
    return { claimed: true };
  }
  if (response.cancelled) {
    pending.cancel();
    return;
  }
  if (response.skipped) {
    const result: QuestionAnswer = { answer: "用户跳过了本次提问", skipped: true };
    pending.finish(result);
    return result;
  }
  const fields = pending.request.fields;
  let result: QuestionAnswer;
  if (fields?.length) {
    const shape = Object.fromEntries(fields.map(field => {
      let schema: z.ZodType = z.string().trim().max(8000);
      if (field.type === "inputNumber") schema = z.number();
      else if (field.type === "switch") schema = z.boolean();
      else if (["radio", "select"].includes(field.type)) schema = z.enum(field.options!);
      else if (field.type === "checkbox") schema = z.array(z.enum(field.options!)).max(field.options!.length)
        .refine(value => new Set(value).size === value.length, "选项不能重复");
      if (field.required) schema = schema.refine(value => value !== "" && (!Array.isArray(value) || value.length > 0), `${field.title}不能为空`);
      else schema = z.preprocess(value => value === "" || value === null ? undefined : value, schema.optional());
      return [field.field, schema];
    }));
    const parsed = z.strictObject(shape).safeParse(response.values);
    if (!parsed.success) throw Object.assign(new Error("请按要求填写表单"), { status: 400 });
    const values = parsed.data as NonNullable<QuestionAnswer["values"]>;
    if (pending.request.requiresLocalApproval && values.approved === true && !local) {
      throw Object.assign(new Error("请在桌面端或服务器本机确认安装插件"), { status: 403 });
    }
    const answer = fields.filter(field => values[field.field] !== undefined).map(field => {
      const value = values[field.field];
      return `${field.title}：${Array.isArray(value) ? value.join("、") : typeof value === "boolean" ? value ? "是" : "否" : value}`;
    }).join("\n");
    result = { answer: answer || "未填写可选项", values };
  } else {
    const parsed = z.string().trim().min(1).max(8000).safeParse(response.answer);
    if (!parsed.success) throw Object.assign(new Error("请输入回答"), { status: 400 });
    result = { answer: parsed.data };
  }
  pending.finish(result);
  return result;
}
