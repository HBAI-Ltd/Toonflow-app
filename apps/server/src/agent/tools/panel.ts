import { z } from "zod";
import type { SessionManager, ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { QuestionContext } from "@toonflow/tools-scaffold/runtime";
import { canClaimPanelQuestion } from "@/agent/bridge/question";
import { readAgentPlan } from "@/agent/runtime/plan";

export const panelToolSchema = z.strictObject({
  name: z.string().regex(/^panel[A-Z][a-zA-Z0-9]{0,54}$/),
  title: z.string().trim().min(1).max(80).regex(/^[^\r\n]+$/),
  description: z.string().trim().min(1).max(2000),
});
export type PanelTool = z.infer<typeof panelToolSchema>;

const parameters = z.strictObject({ prompt: z.string().trim().min(1).max(100000).describe("提交给面板供用户审阅的完整提示词") });

export function createPanelTool({ name, title, description }: PanelTool, question: QuestionContext, history: SessionManager): ToolDefinition {
  const canClaim = () => !readAgentPlan(history).active;
  return {
    name, label: title,
    description: description + "\n面板会展示用户确认卡片，由用户审阅并确认执行，不要改用 askUser 代为询问。",
    parameters: z.toJSONSchema(parameters, { io: "input", target: "draft-07" }),
    executionMode: "sequential",
    async execute(toolCallId, params, signal) {
      if (!canClaim()) throw new Error("计划模式中不能执行面板工具");
      const { prompt } = parameters.parse(params);
      const request = { title, question: prompt, [canClaimPanelQuestion]: canClaim };
      const result = await question.ask(toolCallId, request, signal);
      signal?.throwIfAborted();
      const text = result.skipped ? "用户跳过了面板确认，请勿自动重试。" : result.answer;
      return { content: [{ type: "text", text }], details: result };
    },
  };
}
