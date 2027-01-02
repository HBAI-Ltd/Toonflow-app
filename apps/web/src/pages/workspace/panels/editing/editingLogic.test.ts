import { describe, expect, test } from "bun:test";
import {
  buildEditingPrompt,
  combineEditingVerdict,
  normalizeEditingLevel,
  parseEditingReview,
  topEditingSuggestions,
  type EditingDimension,
} from "./editingLogic";

describe("editingLogic", () => {
  test("非 yellow/green 一律落 red", () => {
    expect(normalizeEditingLevel("green")).toBe("green");
    expect(normalizeEditingLevel("yellow")).toBe("yellow");
    expect(normalizeEditingLevel("red")).toBe("red");
    expect(normalizeEditingLevel("blue")).toBe("red");
    expect(normalizeEditingLevel("")).toBe("red");
    expect(normalizeEditingLevel(undefined)).toBe("red");
  });

  test("任一 red 则整体 red，否则有 yellow 为 yellow", () => {
    const dimensions = [
      { key: "continuity", label: "镜头衔接", level: "green", note: "" },
      { key: "transition", label: "转场逻辑", level: "yellow", note: "" },
      { key: "pacing", label: "整体节奏", level: "green", note: "" },
    ] as EditingDimension[];
    expect(combineEditingVerdict(dimensions)).toBe("yellow");
    dimensions[0]!.level = "red";
    expect(combineEditingVerdict(dimensions)).toBe("red");
  });

  test("解析缺失维度按 red 处理并排序修改清单", () => {
    const raw = JSON.stringify({
      dimensions: {
        continuity: { level: "green", note: "衔接顺畅" },
        transition: { level: "blue", note: "非法等级" },
      },
      suggestions: [
        { priority: "low", issue: "字幕略快", action: "延长 0.2 秒" },
        { priority: "high", issue: "跳轴", action: "补一个中性镜头" },
        { priority: "medium", issue: "转场生硬", action: "加动作匹配" },
        { priority: "high", issue: "节奏拖沓", action: "删减过场" },
        { priority: "low", issue: "音效偏大", action: "降低 2dB" },
        { priority: "low", issue: "留白过多", action: "压缩结尾" },
      ],
    });
    const result = parseEditingReview(raw);
    expect(result.dimensions.find(item => item.key === "continuity")?.level).toBe("green");
    expect(result.dimensions.find(item => item.key === "transition")?.level).toBe("red");
    expect(result.dimensions.find(item => item.key === "pacing")?.level).toBe("red");
    expect(result.verdict).toBe("red");
    expect(result.suggestions[0]?.priority).toBe("high");
    expect(result.suggestions[1]?.priority).toBe("high");
    expect(topEditingSuggestions(result)).toHaveLength(5);
  });

  test("三维度全部通过时 verdict 为 green", () => {
    const raw = JSON.stringify({
      dimensions: {
        continuity: { level: "green", note: "ok" },
        transition: { level: "green", note: "ok" },
        pacing: { level: "green", note: "ok" },
      },
      suggestions: [],
    });
    const result = parseEditingReview(raw);
    expect(result.verdict).toBe("green");
    expect(result.suggestions).toEqual([]);
  });

  test("提示词要求三维度与严格等级规则", () => {
    const prompt = buildEditingPrompt("分镜表内容");
    expect(prompt).toContain("continuity");
    expect(prompt).toContain("非 yellow/green 一律按 red 处理");
  });
});
