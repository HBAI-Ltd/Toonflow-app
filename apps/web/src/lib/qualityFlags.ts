// ACT: 一句话成片质量总开关与子开关的唯一读取入口。缺省值集中在此，调用方不得自行解释。
// 纯函数：不读 store、无副作用；空对象输入返回全部默认值，非法值回退默认。

export interface MasterQualityFlags {
  enabled: boolean;
  drift: {
    enabled: boolean;
    thresholds: { face: number; costume: number; marks: number; color: number; aggregate: number };
  };
  synthesize: { enabled: boolean };
  feedback: { enabled: boolean };
  oneClickChain: { includeStages: string[]; autoConfirm: boolean };
  episodeThresholds: { enabled: boolean; reverseCount: number; microHookSeconds: number; durationTolerance: number };
  platformProfile: { id: string; width: number; height: number; fps: number };
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function boolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function numberValue(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function strings(value: unknown, fallback: string[]): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : fallback;
}

export function resolveMasterQualityFlags(settings?: Record<string, unknown>): MasterQualityFlags {
  const raw = record(settings?.oneClickMasterQuality);
  const drift = record(raw.drift);
  const thresholds = record(drift.thresholds);
  const synthesize = record(raw.synthesize);
  const feedback = record(raw.feedback);
  const chain = record(raw.oneClickChain);
  const episodes = record(raw.episodeThresholds);
  const platform = record(raw.platformProfile);

  return {
    enabled: boolean(raw.enabled, true),
    drift: {
      enabled: boolean(drift.enabled, true),
      thresholds: {
        face: numberValue(thresholds.face, 0.18),
        costume: numberValue(thresholds.costume, 0.15),
        marks: numberValue(thresholds.marks, 0.12),
        color: numberValue(thresholds.color, 6),
        aggregate: numberValue(thresholds.aggregate, 8),
      },
    },
    synthesize: { enabled: boolean(synthesize.enabled, true) },
    feedback: { enabled: boolean(feedback.enabled, true) },
    oneClickChain: {
      includeStages: strings(chain.includeStages, []),
      autoConfirm: boolean(chain.autoConfirm, false),
    },
    episodeThresholds: {
      enabled: boolean(episodes.enabled, true),
      reverseCount: numberValue(episodes.reverseCount, 2),
      microHookSeconds: numberValue(episodes.microHookSeconds, 10),
      durationTolerance: numberValue(episodes.durationTolerance, 0.1),
    },
    platformProfile: {
      id: typeof platform.id === "string" ? platform.id : "hongguo",
      width: numberValue(platform.width, 1080),
      height: numberValue(platform.height, 1920),
      fps: numberValue(platform.fps, 30),
    },
  };
}