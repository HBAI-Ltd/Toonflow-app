import { locationScores } from "@toonflow/contracts";
import type { LocationCandidate, LocationRecommendation } from "../types";

export function recommendLocations(input: {
  genre: string;
  shotSizes: readonly string[];
  library: readonly LocationCandidate[];
}): LocationRecommendation[] {
  const recommendations: LocationRecommendation[] = [];

  for (const item of input.library) {
    const reasons: string[] = [];
    let score = 0;

    if (input.genre && item.genre) {
      if (item.genre === input.genre) {
        score += locationScores.genreMatch;
        reasons.push("题材匹配");
      } else if (item.genre.includes(input.genre) || input.genre.includes(item.genre)) {
        score += locationScores.similar;
        reasons.push("题材相近");
      }
    }

    const hits = item.shotSizes.filter(size => input.shotSizes.includes(size));
    if (hits.length > 0) {
      score += locationScores.shotSize;
      reasons.push(`景别命中：${hits.join("、")}`);
    }

    if (score > 0) recommendations.push({ id: item.id, score, reasons });
  }

  return recommendations
    .sort((left, right) => right.score - left.score || left.id.localeCompare(right.id))
    .slice(0, locationScores.maxResults);
}