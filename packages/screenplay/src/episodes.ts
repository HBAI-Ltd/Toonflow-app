import { extractJson } from "@toonflow/contracts";
import type { EpisodeScript, EpisodeShot, ParseResult } from "./types";

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asCharacters(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(item => asString(item)).filter(Boolean);
  const text = asString(value);
  return text ? text.split(/[、,，/]/).map(item => item.trim()).filter(Boolean) : [];
}

function normalizeShot(value: unknown, index: number): EpisodeShot {
  const record = isRecord(value) ? value : {};
  return {
    index: Number.isFinite(Number(record.index)) ? Math.floor(Number(record.index)) : index + 1,
    scene: asString(record.scene),
    shotSize: asString(record.shotSize),
    description: asString(record.description),
    characters: asCharacters(record.characters),
    dialogue: asString(record.dialogue),
    emotion: asString(record.emotion),
    duration: asString(record.duration),
    note: asString(record.note),
  };
}

export function parseEpisode(aiText: string, episodeIndex: number): ParseResult<EpisodeScript> {
  const parsed = extractJson<unknown>(aiText);
  if (!parsed.ok) return { ok: false, snippet: parsed.snippet };

  const rawShots = Array.isArray(parsed.value)
    ? parsed.value
    : isRecord(parsed.value) && Array.isArray(parsed.value.shots)
      ? parsed.value.shots
      : undefined;
  if (!rawShots || rawShots.length === 0) return { ok: false, snippet: aiText.trim().slice(0, 120) };

  const shots = rawShots.map((shot, index) => normalizeShot(shot, index));
  const warnings: string[] = [];
  if (shots.length < 20) warnings.push(`镜数 ${shots.length} 少于建议下限 20`);
  if (shots.length > 40) warnings.push(`镜数 ${shots.length} 多于建议上限 40`);

  return { ok: true, value: { episodeIndex, shots, warnings } };
}