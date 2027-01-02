import { describe, expect, test } from "bun:test";
import {
  buildArbitrationPrompt,
  buildVerdictPrompt,
  directorConflictPresets,
  directorPlatformBaselines,
  parseArbitrationResult,
  parseVerdictResult,
  verdictFromScores,
} from "./directorLogic";

describe("directorLogic", () => {
  test("平台基线与冲突预设数量固定", () => {
    expect(directorPlatformBaselines).toHaveLength(5);
    expect(directorConflictPresets).toHaveLength(3);
    expect(buildVerdictPrompt("结局与节奏冲突", "hongguo")).toContain("弧光终点 > 平台节奏基线 > 情绪结构");
    expect(buildVerdictPrompt("结局与节奏冲突", "hongguo")).toContain("前 3 秒强冲突");
    expect(buildArbitrationPrompt("分镜内容")).toContain("低于 60");
  });

  test("解析主控裁决 JSON 并容忍 markdown 包裹", () => {
    const text = "```json\n{\"decision\":\"保留角色弧光铺垫\",\"priority\":\"弧光终点\",\"reasons\":[\"人物成长需要\"],\"suggestions\":[\"压缩过场\"],\"rejected\":[\"直接删除铺垫\"]}\n```";
    const result = parseVerdictResult(text);
    expect(result.decision).toBe("保留角色弧光铺垫");
    expect(result.priority).toBe("弧光终点");
    expect(result.reasons).toEqual(["人物成长需要"]);
    expect(result.suggestions).toEqual(["压缩过场"]);
    expect(result.rejected).toEqual(["直接删除铺垫"]);
  });

  test("主控裁决缺少 decision 时抛错", () => {
    expect(() => parseVerdictResult("{\"priority\":\"弧光终点\"}")).toThrow("缺少 decision");
  });

  test("质量仲裁非法 verdict 回落到分数计算", () => {
    const result = parseArbitrationResult("{\"skillScore\":90,\"narrativeScore\":70,\"spatialScore\":50,\"verdict\":\"blue\",\"summary\":\"\",\"issues\":[\"轴线跳跃\"]}");
    expect(result.verdict).toBe("red");
    expect(result.summary).toBe("未提供仲裁摘要");
    expect(result.issues).toEqual(["轴线跳跃"]);
  });

  test("质量仲裁分数裁剪到 0-100", () => {
    const result = parseArbitrationResult("{\"skillScore\":120,\"narrativeScore\":-5,\"spatialScore\":88,\"verdict\":\"green\",\"summary\":\"ok\",\"issues\":[]}");
    expect(result.skillScore).toBe(100);
    expect(result.narrativeScore).toBe(0);
    expect(result.spatialScore).toBe(88);
  });

  test("按硬指标计算红黄绿", () => {
    expect(verdictFromScores(90, 85, 80)).toBe("green");
    expect(verdictFromScores(90, 79, 80)).toBe("yellow");
    expect(verdictFromScores(90, 70, 59)).toBe("red");
  });
});
