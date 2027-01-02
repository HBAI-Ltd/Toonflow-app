import { describe, expect, test } from "bun:test";
import {
  buildDubbingPrompt,
  buildMixPrompt,
  buildVoiceMapPrompt,
  checkAudioConsistency,
  nextDubbingStatus,
  normalizeDubbingStatus,
  parseDubbingPlan,
  parseMixPlan,
  parseVoiceMapPlan,
  type AudioDubbing,
  type AudioMix,
  type AudioVoiceMap,
} from "./audioPlan";

describe("audioPlan", () => {
  test("配音状态只能向前推进，终态不可回退", () => {
    expect(nextDubbingStatus("pending")).toBe("aligned");
    expect(nextDubbingStatus("aligned")).toBe("mixed");
    expect(nextDubbingStatus("mixed")).toBe("delivered");
    expect(nextDubbingStatus("delivered")).toBeUndefined();
    expect(normalizeDubbingStatus("bad")).toBe("pending");
  });

  test("一致性检查覆盖 6 条规则", () => {
    const voiceMaps: AudioVoiceMap[] = [
      { recordId: "v1", role: "林夏", voice: "少女音", fingerprint: "清亮", emotionGradient: "", languages: ["中文", "英文"] },
    ];
    const dubbings: AudioDubbing[] = [
      { recordId: "d1", shot: "第1镜", role: "林夏", dialogue: "台词", voice: "少女音", status: "pending" },
      { recordId: "d2", shot: "第2镜", role: "反派", dialogue: "台词", voice: "低沉音", status: "pending" },
    ];
    const mixes: AudioMix[] = [{ recordId: "m1", layer: "对白层", volume: 80, lufs: -16, status: "draft", note: "" }];
    const checks = checkAudioConsistency(voiceMaps, dubbings, mixes);
    expect(checks).toHaveLength(6);
    expect(checks.find(item => item.key === "unmapped")?.level).toBe("red");
    expect(checks.find(item => item.key === "gradient")?.level).toBe("yellow");
    expect(checks.find(item => item.key === "multiLanguageGradient")?.level).toBe("yellow");
    expect(checks.find(item => item.key === "multiLanguage")?.level).toBe("green");
    expect(checks.find(item => item.key === "mixPending")?.level).toBe("yellow");
    expect(checks.find(item => item.key === "lufs")?.level).toBe("yellow");
  });

  test("无音色映射时提示无多语言规划", () => {
    const checks = checkAudioConsistency([], [], []);
    expect(checks.find(item => item.key === "multiLanguage")?.level).toBe("yellow");
    expect(checks.find(item => item.key === "unmapped")?.level).toBe("green");
  });

  test("解析 AI 音色映射规划", () => {
    const text = "```json\n[{\"role\":\"林夏\",\"voice\":\"清亮少女音\",\"fingerprint\":\"清亮\",\"emotionGradient\":\"喜/怒\",\"languages\":[\"中文\",\"英文\"]}]\n```";
    const result = parseVoiceMapPlan(text);
    expect(result).toHaveLength(1);
    expect(result[0]?.languages).toEqual(["中文", "英文"]);
  });

  test("解析对白与混音规划并应用默认值", () => {
    const dubbings = parseDubbingPlan("[{\"shot\":\"\",\"role\":\"林夏\",\"dialogue\":\"你终于来了\",\"voice\":\"\",\"status\":\"delivered\"}]");
    expect(dubbings[0]?.shot).toBe("未标注镜头");
    expect(dubbings[0]?.status).toBe("pending");
    const mixes = parseMixPlan("[{\"layer\":\"配乐层\",\"volume\":200,\"lufs\":-20}]");
    expect(mixes[0]?.volume).toBe(100);
    expect(mixes[0]?.lufs).toBe(-20);
  });

  test("AI 规划非数组时抛错", () => {
    expect(() => parseMixPlan("{\"foo\":\"bar\"}")).toThrow("不是有效数组");
  });

  test("提示词包含关键约束", () => {
    expect(buildVoiceMapPrompt("剧本")).toContain("情绪梯度");
    expect(buildDubbingPrompt("剧本", [])).toContain("pending");
    expect(buildMixPrompt()).toContain("-14 LUFS");
  });
});
