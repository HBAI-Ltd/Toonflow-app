import { shotCountMapping } from "@toonflow/contracts";
import type { CharacterCard, SceneCard, ShotCountTier, ShotRow, StoryboardDoc } from "../types";
import { buildEmotionCurve } from "./emotion";
import { eightColumnHeaders } from "./parse";

export function mapShotCount(tier: ShotCountTier): number {
  return shotCountMapping[tier];
}

export function buildLocalStoryboardDraft(input: {
  text: string;
  tier: ShotCountTier;
  characters?: string[];
  scenes?: string[];
}): StoryboardDoc {
  const targetShotCount = mapShotCount(input.tier);
  const sentences = input.text.split(/[。！？!?\n]+/).map(item => item.trim()).filter(Boolean);
  const source = sentences.length > 0 ? sentences : [input.text.trim() || "待补充镜头描述"];

  const shots: ShotRow[] = Array.from({ length: targetShotCount }, (_, index) => ({
    index: index + 1,
    shotSize: "中景",
    description: source[index % source.length],
    characters: [],
    dialogue: "",
    emotion: "中性",
    duration: "3",
    note: "本地规则草稿",
    raw: {},
  }));

  const characters: CharacterCard[] = (input.characters ?? []).map(name => ({ name }));
  const scenes: SceneCard[] = (input.scenes ?? []).map(name => ({ name }));

  return {
    headers: [...eightColumnHeaders],
    shots,
    characters,
    scenes,
    emotionCurve: buildEmotionCurve(shots.map(shot => `${shot.emotion}${shot.description}`)),
    targetShotCount,
    source: "localRule",
  };
}