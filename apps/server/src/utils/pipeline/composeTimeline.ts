export const defaultSpeechSpeed = 1;
/** 对白与旁白之间的自然停顿，避免两段语音紧贴造成听感急促。 */
export const naturalSpeechGapMs = 320;
/** 语音播报结束后的留白，避免尾音被画面切换截断。 */
export const naturalVoiceTailMs = 260;

export interface SubtitleCue {
  startMs: number;
  endMs: number;
  text: string;
}

export interface ComposeTimelineClip {
  shotId: string;
  text: string;
  dialogue: string;
  narration: string;
}

export interface ComposeTimelinePlan {
  durationsMs: number[];
  extraDurationsMs: number[];
  totalMs: number;
  shotStartsMs: Map<string, number>;
  narrationOffsetsMs: Map<string, number>;
  cues: SubtitleCue[];
}

/** 将语速收敛到自然人声范围，异常输入回退到 1.0 倍速。 */
export function normalizeSpeechSpeed(value?: number) {
  if (typeof value !== "number" || !Number.isFinite(value)) return defaultSpeechSpeed;
  const clamped = Math.min(1.15, Math.max(0.85, value));
  return Math.round(clamped * 100) / 100;
}

/**
 * 计算成片时间轴：语音播报超出原镜头时长时自动顺延该镜头，
 * 保留自然停顿与尾部留白，确保播报不会被成片总时长裁剪。
 */
export function planComposeTimeline(
  clips: ComposeTimelineClip[],
  videoDurationsMs: number[],
  dialogueDurationsMs: Record<string, number>,
  narrationDurationsMs: Record<string, number>,
  options: { gapMs?: number; tailMs?: number } = {},
): ComposeTimelinePlan {
  const gapMs = Math.max(0, options.gapMs ?? naturalSpeechGapMs);
  const tailMs = Math.max(0, options.tailMs ?? naturalVoiceTailMs);
  const durationsMs = clips.map((_, index) => Math.max(0, videoDurationsMs[index] ?? 0));
  const extraDurationsMs = clips.map(() => 0);
  const narrationOffsetsMs = new Map<string, number>();

  clips.forEach((clip, index) => {
    const dialogueMs = clip.dialogue ? Math.max(0, dialogueDurationsMs[clip.shotId] ?? 0) : 0;
    const narrationMs = clip.narration ? Math.max(0, narrationDurationsMs[clip.shotId] ?? 0) : 0;
    const narrationOffset = narrationMs > 0 ? (dialogueMs > 0 ? dialogueMs + gapMs : 0) : 0;
    if (narrationMs > 0) narrationOffsetsMs.set(clip.shotId, narrationOffset);
    const voiceEndMs = Math.max(dialogueMs, narrationMs > 0 ? narrationOffset + narrationMs : 0);
    if (voiceEndMs <= 0) return;
    const requiredMs = Math.ceil(voiceEndMs + tailMs);
    if (requiredMs > durationsMs[index]!) {
      extraDurationsMs[index] = requiredMs - durationsMs[index]!;
      durationsMs[index] = requiredMs;
    }
  });

  const totalMs = durationsMs.reduce((sum, duration) => sum + duration, 0);
  const cues: SubtitleCue[] = [];
  const shotStartsMs = new Map<string, number>();
  let cursor = 0;
  clips.forEach((clip, index) => {
    shotStartsMs.set(clip.shotId, cursor);
    const duration = durationsMs[index]!;
    if (clip.text && duration > 0) cues.push({ startMs: cursor, endMs: cursor + duration, text: clip.text });
    cursor += duration;
  });
  return { durationsMs, extraDurationsMs, totalMs, shotStartsMs, narrationOffsetsMs, cues };
}
