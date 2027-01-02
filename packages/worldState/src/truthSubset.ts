import type { WorldState } from "./types";

// ACT: 七步共享真源子集构建。每步只取设计矩阵声明的字段，禁止把上一步全文当唯一来源。
// 纯函数：不读盘、不写盘、不 import store；超限裁剪由 B2.2 继续扩展。

export interface TruthSubset {
  text: string;
  subsetKey: string;
  fields: string[];
  versions: {
    storyContract: number;
    episodes: number;
    visualStyle: number;
    shotCards: number;
    assetLocks: Record<string, number>;
  };
  sourceSteps: string[];
  trimmedFields: string[];
}

const sourceStepsByStep: Record<string, string[]> = {
  concept: [],
  script: ["concept"],
  storyboard: ["script"],
  art: ["storyboard"],
  audio: ["storyboard"],
  packaging: ["art", "audio"],
  distribution: ["packaging"],
};

function compact(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

export function buildTruthSubset(
  state: WorldState,
  stepKey: string,
  input?: { text?: string; quick?: boolean },
): TruthSubset {
  const storyBible = state.narrative.storyBible;
  const episodes = state.narrative.episodes;
  const style = state.visual.style;
  const shotCards = state.space.shotCards;
  const characters = Object.values(state.visual.characters);
  const fields: string[] = [];
  const lines: string[] = [];
  const push = (key: string, content: unknown) => {
    if (content === undefined || content === null) return;
    fields.push(key);
    lines.push(`[${key}] ${compact(content)}`);
  };

  switch (stepKey) {
    case "concept":
      push("input", input?.text ?? "");
      break;
    case "script":
      push("storyBible", storyBible);
      break;
    case "storyboard":
      push("storyBible", storyBible);
      push("episodes", episodes);
      push("characters", characters.map(character => ({
        id: character.id,
        name: character.name,
        profile: character.profile,
      })));
      push("styleDraft", style);
      break;
    case "art":
      push("storyBible", storyBible);
      push("episodes", episodes);
      push("characters", characters.map(character => ({
        id: character.id,
        name: character.name,
        profile: character.profile,
        referenceImages: character.referenceImages,
      })));
      push("style", style);
      push("shotCards", Object.values(shotCards));
      break;
    case "audio":
      push("dialogue", Object.values(shotCards).map(shot => ({
        shotId: shot.shotId,
        dialogue: shot.dialogue,
        narration: shot.narration,
        dialogueTone: shot.performanceNote,
        durationSeconds: shot.durationSeconds,
      })));
      push("speechStyle", characters.map(character => ({
        id: character.id,
        speechStyle: character.profile?.speechStyle,
      })));
      break;
    case "packaging":
      push("shotCards", Object.values(shotCards).map(shot => ({
        shotId: shot.shotId,
        durationSeconds: shot.durationSeconds,
        transitionOut: shot.transitionOut,
        firstFrameRef: shot.firstFrameRef,
        lastFrameRef: shot.lastFrameRef,
      })));
      push("style", style);
      break;
    case "distribution":
      push("episodes", episodes);
      push("targetPlatform", storyBible.targetPlatform);
      push("seriesType", storyBible.seriesType);
      break;
    default:
      push("input", input?.text ?? "");
  }

  const assetLocks: Record<string, number> = {};
  for (const character of characters) {
    if (character.assetLock?.state === "locked" && typeof character.assetLock.version === "number") {
      assetLocks[character.id] = character.assetLock.version;
    }
  }

  const trimmedFields: string[] = [];
  let text = lines.join("\n");
  const limit = input?.quick ? 800 : 1200;
  if (text.length > limit) {
    // 从最低优先级开始裁：shotCards → episodes → visualMotifs → worldRules → characterArcs → forbiddenChanges
    const dropOrder = ["shotCards", "episodes", "visualMotifs", "worldRules", "characterArcs", "forbiddenChanges"];
    for (const key of dropOrder) {
      if (text.length <= limit) break;
      const pattern = new RegExp(`^\\[${key}\\] [^\\n]*(?:\\n|$)`, "m");
      if (!pattern.test(text)) continue;
      text = text.replace(pattern, "");
      trimmedFields.push(key);
    }
  }

  return {
    text,
    subsetKey: `truth:${stepKey}`,
    fields,
    versions: {
      storyContract: 0,
      episodes: 0,
      visualStyle: style.version ?? 0,
      shotCards: Object.values(shotCards).reduce((max, shot) => Math.max(max, shot.version ?? 0), 0),
      assetLocks,
    },
    sourceSteps: sourceStepsByStep[stepKey] ?? [],
    trimmedFields,
  };
}

export interface TruthInjectionDraft {
  stepKey: string;
  subsetKey: string;
  fields: string[];
  versions: TruthSubset["versions"];
  sourceSteps: string[];
  subsetHash: string;
  hashAlgo: "sha256" | "fnv1a32";
  trimmedFields: string[];
  mode: "full" | "fast";
  at: number;
  by: string;
}

function fnv1a32(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** 只哈希字段与版本，不哈希真源正文；crypto.subtle 不可用时回退 fnv1a32。 */
export async function hashTruthSubset(subset: TruthSubset): Promise<{ hash: string; algo: "sha256" | "fnv1a32" }> {
  const payload = JSON.stringify({ fields: subset.fields, versions: subset.versions });
  try {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
    const hex = Array.from(new Uint8Array(digest)).map(byte => byte.toString(16).padStart(2, "0")).join("");
    return { hash: hex, algo: "sha256" };
  } catch {
    return { hash: fnv1a32(payload), algo: "fnv1a32" };
  }
}

export async function buildInjectionRecord(
  subset: TruthSubset,
  input: { stepKey: string; by: string; mode: "full" | "fast"; now?: number },
): Promise<TruthInjectionDraft> {
  const { hash, algo } = await hashTruthSubset(subset);
  return {
    stepKey: input.stepKey,
    subsetKey: subset.subsetKey,
    fields: subset.fields,
    versions: subset.versions,
    sourceSteps: subset.sourceSteps,
    subsetHash: hash,
    hashAlgo: algo,
    trimmedFields: subset.trimmedFields,
    mode: input.mode,
    at: input.now ?? Date.now(),
    by: input.by,
  };
}