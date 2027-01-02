export type AdaptStyle = "faithful" | "balanced" | "conflict";
export type ShotCountTier = "few" | "medium" | "many" | "auto";
export type SourceTag = "ai" | "localRule";
export type AdaptationVerdict = "suitable" | "risky" | "unsuitable";

export interface GenreResult {
  genre: string;
  source: SourceTag;
  matchedKeyword?: string;
}

export interface ManuscriptValidation {
  ok: boolean;
  text: string;
  length: number;
  truncated: boolean;
  reason?: string;
}

export interface EpisodeOutline {
  index: number;
  title: string;
  summary: string;
}

export interface AdaptationAssessment {
  verdict: AdaptationVerdict;
  reason: string;
  strengths: string[];
  risks: string[];
  suggestions: string[];
}

export interface AdaptationResult {
  style: AdaptStyle;
  assessment: AdaptationAssessment;
  episodes: EpisodeOutline[];
}

export interface EpisodeShot {
  index: number;
  scene: string;
  shotSize: string;
  description: string;
  characters: string[];
  dialogue: string;
  emotion: string;
  duration: string;
  note: string;
}

export interface EpisodeScript {
  episodeIndex: number;
  shots: EpisodeShot[];
  warnings: string[];
}

export interface ShotRow {
  index: number;
  shotSize: string;
  description: string;
  characters: string[];
  dialogue: string;
  emotion: string;
  duration: string;
  note: string;
  raw: Record<string, string>;
}

export interface CharacterCard {
  name: string;
  description?: string;
}

export interface SceneCard {
  name: string;
  description?: string;
}

export interface StoryboardDoc {
  headers: string[];
  shots: ShotRow[];
  characters: CharacterCard[];
  scenes: SceneCard[];
  emotionCurve: number[];
  targetShotCount: number;
  source: SourceTag;
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; snippet: string };

export type TruthInjectionMode = "full" | "fast" | "legacy";

/** 注入记录：只记录子集与版本事实，不保存真源正文。 */
export interface TruthInjectionRecord {
  stepKey: string;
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
  subsetHash: string;
  hashAlgo: "sha256" | "fnv1a32";
  trimmedFields: string[];
  mode: TruthInjectionMode;
  at: number;
  by: string;
}

export interface PipelineArtifact {
  stepKey: string;
  status: "done" | "failed" | "interrupted";
  text: string;
  source: SourceTag;
  quick: boolean;
  at: number;
  confirmedAt?: number;
  stale?: boolean;
  /** 只追加；不覆盖产物正文 */
  truthInjection?: TruthInjectionRecord[];
}

export interface Screenplay {
  projectName: string;
  manuscript: string;
  style: AdaptStyle;
  assessment?: AdaptationAssessment;
  episodes: EpisodeOutline[];
  episodeScripts: EpisodeScript[];
  storyboard?: StoryboardDoc;
  pipelineArtifacts: Record<string, PipelineArtifact>;
  updatedAt: number;
}

export interface VoiceAssignment {
  voices: Record<string, string>;
  duplicates: string[];
}

export interface LocationCandidate {
  id: string;
  genre: string;
  shotSizes: string[];
}

export interface LocationRecommendation {
  id: string;
  score: number;
  reasons: string[];
}

export interface StoryboardParseFailure {
  ok: false;
  code: "STORYBOARD_SCHEMA_INVALID" | "STORYBOARD_PARSE_FAILED";
  snippet: string;
}

export type StoryboardParseResult =
  | { ok: true; headers: string[]; rows: string[][] }
  | StoryboardParseFailure;