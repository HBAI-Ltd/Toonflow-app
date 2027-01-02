import type { AigcFiveInput, AigcFiveKey, AigcFiveResult } from "./types";

export const aigcFiveLabels: Record<AigcFiveKey, string> = {
  headerFirstFiveSeconds: "片头前 5 秒出现",
  lastingAtLeastThreeSeconds: "持续不少于 3 秒",
  centered: "居中展示",
  unobstructed: "不被遮挡",
  preservedInClips: "切片保留",
};

export function checkAigcMarkFive(input: AigcFiveInput): AigcFiveResult {
  const unmet = (Object.keys(aigcFiveLabels) as AigcFiveKey[]).filter(key => input[key] !== true);
  return { pass: unmet.length === 0, unmet };
}