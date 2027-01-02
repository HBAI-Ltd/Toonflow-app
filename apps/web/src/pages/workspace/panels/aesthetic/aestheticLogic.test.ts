import { describe, expect, test } from "bun:test";
import {
  aestheticDimensionOrder,
  aestheticSkillLibrary,
  buildAestheticPrompt,
  isOverridden,
  parseAestheticReview,
  reviewFromFields,
} from "./aestheticLogic";

describe("aestheticLogic", () => {
  test("专家技能库共 12 条且四个维度各 3 条", () => {
    expect(aestheticSkillLibrary).toHaveLength(12);
    for (const key of aestheticDimensionOrder) {
      expect(aestheticSkillLibrary.filter(item => item.category === key)).toHaveLength(3);
    }
    const prompt = buildAestheticPrompt("画面描述");
    for (const skill of aestheticSkillLibrary) expect(prompt).toContain(skill.name);
  });

  test("低于阈值标记待优化", () => {
    const raw = JSON.stringify({
      scores: { composition: 80, performance: 69, choreography: 75, camera: 90 },
      notes: { composition: "构图稳定", performance: "微表情不足", choreography: "动作清楚", camera: "运镜有动机" },
      skillsUsed: ["微表情", "三分法与视觉重心"],
    });
    const result = parseAestheticReview(raw, 70);
    expect(result.belowThreshold).toBe(true);
    expect(result.scores.performance).toBe(69);
    expect(result.skillsUsed).toEqual(["微表情", "三分法与视觉重心"]);
    expect(result.notes.composition).toBe("构图稳定");
  });

  test("达到阈值时不标记待优化", () => {
    const raw = JSON.stringify({
      scores: { composition: 70, performance: 70, choreography: 70, camera: 70 },
      notes: {},
      skillsUsed: [],
    });
    const result = parseAestheticReview(raw, 70);
    expect(result.belowThreshold).toBe(false);
  });

  test("兼容历史 1/true 覆盖标记", () => {
    expect(isOverridden(true)).toBe(true);
    expect(isOverridden(1)).toBe(true);
    expect(isOverridden("1")).toBe(true);
    expect(isOverridden("true")).toBe(true);
    expect(isOverridden(false)).toBe(false);
    expect(isOverridden(0)).toBe(false);
    expect(isOverridden(undefined)).toBe(false);
  });

  test("从历史记录恢复评分与阈值", () => {
    const result = reviewFromFields({
      threshold: 75,
      scores: { composition: 80, performance: 74, choreography: 76, camera: 88 },
      notes: { composition: "ok" },
      skillsUsed: ["引导线"],
      belowThreshold: true,
      overridden: 1,
      overrideReason: "导演确认保留",
    });
    expect(result.threshold).toBe(75);
    expect(result.belowThreshold).toBe(true);
    expect(result.skillsUsed).toEqual(["引导线"]);
    expect(isOverridden(1)).toBe(true);
  });
});
