import { coerceEnum, extractJson } from "@toonflow/contracts";
import type {
  AdaptStyle,
  AdaptationAssessment,
  AdaptationResult,
  AdaptationVerdict,
  EpisodeOutline,
  ManuscriptValidation,
  ParseResult,
} from "./types";

export const minManuscriptLength = 200;
export const maxPasteLength = 30_000;
export const modelTextLimit = 12_000;

const adaptationVerdicts: readonly AdaptationVerdict[] = ["suitable", "risky", "unsuitable"];

export const adaptStyleInstructions: Record<AdaptStyle, string> = {
  faithful: "尽量忠实原文情节与人物关系，只压缩冗余叙述，不新增原著之外的主要矛盾。",
  balanced: "在保留原著主线的前提下重组节奏，合并低效场景，适度强化冲突与钩子。",
  conflict: "强化冲突与反转，允许调整场景顺序与人物动机，使每集结尾形成明确钩子。",
};

export function validateManuscript(text: string): ManuscriptValidation {
  const raw = typeof text === "string" ? text : "";
  const length = raw.trim().length;
  if (length < minManuscriptLength) {
    return { ok: false, text: raw.slice(0, modelTextLimit), length, truncated: false, reason: `正文至少需要 ${minManuscriptLength} 字` };
  }
  return {
    ok: true,
    text: raw.slice(0, modelTextLimit),
    length,
    truncated: raw.length > modelTextLimit,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(item => asString(item)).filter(Boolean) : [];
}

function normalizeAssessment(value: unknown): AdaptationAssessment {
  const record = isRecord(value) ? value : {};
  return {
    verdict: coerceEnum(record.verdict, adaptationVerdicts, "risky"),
    reason: asString(record.reason) || "未提供改编评估说明",
    strengths: asStringArray(record.strengths),
    risks: asStringArray(record.risks),
    suggestions: asStringArray(record.suggestions),
  };
}

function normalizeEpisodes(value: unknown): EpisodeOutline[] {
  if (!Array.isArray(value)) return [];
  return value.map((item, index) => {
    const record = isRecord(item) ? item : {};
    const parsedIndex = Number(record.index);
    return {
      index: Number.isFinite(parsedIndex) && parsedIndex > 0 ? Math.floor(parsedIndex) : index + 1,
      title: asString(record.title) || `第${index + 1}集`,
      summary: asString(record.summary),
    };
  });
}

export function parseAdaptation(aiText: string, style: AdaptStyle): ParseResult<AdaptationResult> {
  const parsed = extractJson<unknown>(aiText);
  if (!parsed.ok) return { ok: false, snippet: parsed.snippet };
  if (!isRecord(parsed.value)) return { ok: false, snippet: aiText.trim().slice(0, 120) };

  const episodes = normalizeEpisodes(parsed.value.episodes);
  if (episodes.length === 0) return { ok: false, snippet: aiText.trim().slice(0, 120) };

  return {
    ok: true,
    value: {
      style,
      assessment: normalizeAssessment(parsed.value.assessment),
      episodes,
    },
  };
}

export function trimEpisodesToOutline(episodes: EpisodeOutline[], outlineCount: number): EpisodeOutline[] {
  if (!Number.isFinite(outlineCount) || outlineCount <= 0) return episodes;
  return episodes.filter(episode => episode.index <= outlineCount);
}