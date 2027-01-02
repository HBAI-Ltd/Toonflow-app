import { genreKeywords } from "@toonflow/screenplay";
import type { BusinessRecord } from "@/lib/businessRecords";

// ACT: 轻量递归偏好学习。只使用本项目真实的立项（正样本）与放弃（负样本），
// 按 updatedAt 顺序做指数递推；不引入云端训练，也不把主观“高潜力”当作结果标签。

export interface GenreRecommendation {
  genre: string;
  score: number;
  preferenceScore: number | null;
  contentScore: number | null;
  samples: number;
  approved: number;
  dropped: number;
  matchedKeywords: string[];
  reason: string;
}

interface GenrePreferenceState {
  affinity: number;
  samples: number;
  approved: number;
  dropped: number;
}

const learningRate = 0.35;
const confidenceSamples = 5;

function normalizeGenres(value: unknown): string[] {
  if (typeof value !== "string") return [];
  const source = value.trim();
  if (!source) return [];
  const genres = new Set<string>();
  for (const entry of genreKeywords) {
    if (source.includes(entry.genre)) genres.add(entry.genre);
  }
  for (const part of source.split(/[/、,，;；|]+/)) {
    const genre = part.trim();
    if (genre && genre.length <= 12) genres.add(genre);
  }
  return [...genres];
}

function contentMatches(text: string) {
  const matches = new Map<string, string[]>();
  if (!text.trim()) return matches;
  for (const entry of genreKeywords) {
    const hits = entry.keywords.filter(keyword => text.includes(keyword));
    if (hits.length) matches.set(entry.genre, hits);
  }
  return matches;
}

function decisionAt(record: BusinessRecord) {
  const decidedAt = record.fields.decidedAt;
  return typeof decidedAt === "number" && Number.isFinite(decidedAt) ? decidedAt : record.createdAt;
}

function learnPreferences(records: BusinessRecord[]) {
  const states = new Map<string, GenrePreferenceState>();
  const decided = records
    .filter(record => record.status === "approved" || record.status === "dropped")
    .slice()
    // ACT: 以首次终态决策时间排序，避免事后编辑改变学习顺序；旧记录没有 decidedAt 时回退创建时间。
    .sort((left, right) => decisionAt(left) - decisionAt(right) || left.id.localeCompare(right.id));

  for (const record of decided) {
    const label = record.status === "approved" ? 1 : -1;
    for (const genre of normalizeGenres(record.fields.genre)) {
      const state = states.get(genre) ?? { affinity: 0, samples: 0, approved: 0, dropped: 0 };
      // 指数递推：新决策权重固定，较早决策的影响随递推逐步衰减。
      state.affinity += learningRate * (label - state.affinity);
      state.samples += 1;
      if (label > 0) state.approved += 1;
      else state.dropped += 1;
      states.set(genre, state);
    }
  }
  return states;
}

export function recommendGenres(input: {
  records: BusinessRecord[];
  text?: string;
  limit?: number;
}): GenreRecommendation[] {
  const preferences = learnPreferences(input.records);
  const matches = contentMatches(input.text ?? "");
  const genres = new Set([...preferences.keys(), ...matches.keys()]);
  const recommendations: GenreRecommendation[] = [];

  for (const genre of genres) {
    const preference = preferences.get(genre);
    const matchedKeywords = matches.get(genre) ?? [];
    // 全是负反馈且当前文本也没有命中时，不把该题材作为推荐候选。
    if ((!preference || preference.affinity <= 0) && matchedKeywords.length === 0) continue;
    const preferenceScore = preference ? (preference.affinity + 1) * 50 : null;
    // 命中 1 个关键词即给出基础内容分，3 个及以上视为强匹配。
    const contentScore = matchedKeywords.length
      ? Math.round((50 + 50 * Math.min(1, matchedKeywords.length / 3)) * 10) / 10
      : null;
    let score: number;
    if (preferenceScore !== null && contentScore !== null) {
      // 样本越少越相信当前文本，样本增加后长期偏好权重提高。
      const preferenceWeight = preference ? preference.samples / (preference.samples + 3) : 0;
      score = preferenceScore * preferenceWeight + contentScore * (1 - preferenceWeight);
    } else {
      score = preferenceScore ?? contentScore ?? 0;
    }

    const reasons: string[] = [];
    if (matchedKeywords.length) reasons.push(`内容命中：${matchedKeywords.slice(0, 3).join("、")}`);
    if (preference) reasons.push(`${preference.approved} 次立项 / ${preference.dropped} 次放弃`);
    if (preference && preference.samples < confidenceSamples) reasons.push("样本积累中");

    recommendations.push({
      genre,
      score: Math.round(Math.max(0, Math.min(100, score))),
      preferenceScore,
      contentScore,
      samples: preference?.samples ?? 0,
      approved: preference?.approved ?? 0,
      dropped: preference?.dropped ?? 0,
      matchedKeywords,
      reason: reasons.join(" · "),
    });
  }

  return recommendations
    .sort((left, right) => right.score - left.score
      || right.samples - left.samples
      || left.genre.localeCompare(right.genre))
    .slice(0, input.limit ?? 5);
}
