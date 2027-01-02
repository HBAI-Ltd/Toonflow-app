import { describe, expect, test } from "bun:test";
import { agentCommandWorkflows, buildOptimizePrompt, buildStepPrompt, workflowByKey } from "./workflows";

describe("agentCommandWorkflows", () => {
  test("提供 7 个预置 Agent 工作流", () => {
    expect(agentCommandWorkflows).toHaveLength(7);
    expect(agentCommandWorkflows.every(item => item.steps.length >= 2)).toBe(true);
    expect(workflowByKey("storyboardDirector")?.steps).toHaveLength(3);
    expect(workflowByKey("businessAdvisor")?.steps).toHaveLength(2);
    expect(workflowByKey("missing")).toBeUndefined();
  });

  test("步骤提示词自动带入前置输出与业务快照", () => {
    const workflow = workflowByKey("businessAdvisor")!;
    const prompt = buildStepPrompt(workflow, 1, "步骤 1「解读经营快照」：当前卡点", "业务模块计数：经营分析 2 条");
    expect(prompt).toContain("经营参谋");
    expect(prompt).toContain("业务模块计数：经营分析 2 条");
    expect(prompt).toContain("步骤 1「解读经营快照」");
  });

  test("AI 优化提示词保留原输出", () => {
    const workflow = workflowByKey("freeTask")!;
    const prompt = buildOptimizePrompt(workflow, "理解任务并给方案", "原方案内容");
    expect(prompt).toContain("原方案内容");
    expect(prompt).toContain("只输出优化后的内容");
  });
});
