import type { VoiceAssignment } from "../types";

export const voiceOptions = ["fairy_tale", "short_play", "common"] as const;
export type VoiceOption = typeof voiceOptions[number];

const narratorNames = new Set(["旁白", "画外音", "narrator", "Narrator"]);

export function stableVoiceHash(text: string): number {
  let hash = 0;
  for (const char of text) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return hash;
}

export function assignVoices(characters: readonly string[]): VoiceAssignment {
  const voices: Record<string, string> = {};
  const groups = new Map<string, string[]>();

  for (const name of characters) {
    const voice = narratorNames.has(name) ? "common" : voiceOptions[stableVoiceHash(name) % voiceOptions.length];
    voices[name] = voice;
    groups.set(voice, [...(groups.get(voice) ?? []), name]);
  }

  const duplicates = [...groups.entries()]
    .filter(([, names]) => names.length > 1 && names.some(name => !narratorNames.has(name)))
    .map(([voice]) => voice);

  return { voices, duplicates };
}