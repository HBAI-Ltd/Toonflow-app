import { describe, expect, test } from "bun:test";
import {
  defaultSpeechSpeed,
  naturalSpeechGapMs,
  naturalVoiceTailMs,
  normalizeSpeechSpeed,
  planComposeTimeline,
  type ComposeTimelineClip,
} from "./composeTimeline";

function clip(overrides: Partial<ComposeTimelineClip> = {}): ComposeTimelineClip {
  return {
    shotId: "shot-1",
    text: "台词",
    dialogue: "快走",
    narration: "旁白",
    ...overrides,
  };
}

describe("composeTimeline", () => {
  test("语速默认自然 1.0 倍速，并收敛到 0.85-1.15 范围", () => {
    expect(normalizeSpeechSpeed()).toBe(defaultSpeechSpeed);
    expect(normalizeSpeechSpeed(Number.NaN)).toBe(1);
    expect(normalizeSpeechSpeed(0.5)).toBe(0.85);
    expect(normalizeSpeechSpeed(2)).toBe(1.15);
    expect(normalizeSpeechSpeed(1.1)).toBe(1.1);
  });

  test("对白与旁白之间保留自然停顿，旁白从对白结束后的停顿开始", () => {
    const plan = planComposeTimeline(
      [clip()],
      [8000],
      { "shot-1": 1500 },
      { "shot-1": 2000 },
    );
    expect(plan.narrationOffsetsMs.get("shot-1")).toBe(1500 + naturalSpeechGapMs);
    expect(plan.durationsMs).toEqual([8000]);
    expect(plan.extraDurationsMs).toEqual([0]);
    expect(plan.totalMs).toBe(8000);
  });

  test("语音播报超出镜头时长时自动顺延镜头，不截断尾部语音", () => {
    const plan = planComposeTimeline(
      [clip()],
      [3000],
      { "shot-1": 2200 },
      { "shot-1": 3000 },
    );
    const narrationEnd = 2200 + naturalSpeechGapMs + 3000;
    expect(plan.narrationOffsetsMs.get("shot-1")).toBe(2200 + naturalSpeechGapMs);
    expect(plan.durationsMs[0]).toBe(narrationEnd + naturalVoiceTailMs);
    expect(plan.extraDurationsMs[0]).toBe(narrationEnd + naturalVoiceTailMs - 3000);
    expect(plan.totalMs).toBe(plan.durationsMs[0]);
    expect(plan.cues[0]).toMatchObject({ startMs: 0, endMs: plan.durationsMs[0] });
  });

  test("后续镜头随前序镜头顺延整体后移，字幕时间轴保持一致", () => {
    const clips = [
      clip({ shotId: "shot-1", text: "第一镜" }),
      clip({ shotId: "shot-2", text: "第二镜", dialogue: "第二句", narration: "" }),
    ];
    const plan = planComposeTimeline(
      clips,
      [2000, 4000],
      { "shot-1": 1000, "shot-2": 5000 },
      { "shot-1": 2000 },
    );
    const firstDuration = 1000 + naturalSpeechGapMs + 2000 + naturalVoiceTailMs;
    const secondDuration = 5000 + naturalVoiceTailMs;
    expect(plan.durationsMs).toEqual([firstDuration, secondDuration]);
    expect(plan.shotStartsMs.get("shot-1")).toBe(0);
    expect(plan.shotStartsMs.get("shot-2")).toBe(firstDuration);
    expect(plan.cues[1]).toMatchObject({
      startMs: firstDuration,
      endMs: firstDuration + secondDuration,
      text: "第二镜",
    });
    expect(plan.totalMs).toBe(firstDuration + secondDuration);
  });

  test("无语音的镜头保持原时长，不产生额外顺延", () => {
    const clips = [clip({ shotId: "shot-1", dialogue: "", narration: "", text: "" })];
    const plan = planComposeTimeline(clips, [2500], {}, {});
    expect(plan.durationsMs).toEqual([2500]);
    expect(plan.extraDurationsMs).toEqual([0]);
    expect(plan.totalMs).toBe(2500);
    expect(plan.cues).toEqual([]);
    expect(plan.narrationOffsetsMs.size).toBe(0);
  });

  test("仅有旁白无对白时从镜头起点开始播报，不额外增加停顿", () => {
    const plan = planComposeTimeline(
      [clip({ dialogue: "", narration: "旁白内容" })],
      [2000],
      {},
      { "shot-1": 2500 },
    );
    expect(plan.narrationOffsetsMs.get("shot-1")).toBe(0);
    expect(plan.durationsMs[0]).toBe(2500 + naturalVoiceTailMs);
  });
});
