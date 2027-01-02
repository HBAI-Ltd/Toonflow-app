export const refreshIntervals = {
  workbench: 60_000,
  pipeline: 90_000,
  list: 120_000,
  inbox: 60_000,
} as const;

export const quickModeLimits = {
  package: 400,
  release: 350,
} as const;

export const shotCountMapping = {
  few: 5,
  medium: 8,
  many: 16,
  auto: 8,
} as const;

export const locationScores = {
  genreMatch: 30,
  similar: 18,
  shotSize: 12,
  maxResults: 4,
} as const;

export const contributionWeights = {
  recipe: 3,
  case: 4,
  rule: 5,
  character: 6,
  scene: 5,
} as const;

export const healthScoreWeights = {
  red: 15,
  yellow: 5,
  empty: 1.5,
} as const;

export const emotionIntensityCount = 18;

export const publishIdempotencyFields = ["projectRef", "fingerprint", "platform"] as const;
export const aestheticThreshold = 70;
export const audioLoudnessLufs = -14;
export const healthReportLimit = 20;
export const businessPageLimit = 500;
export const inboxTargets = ["storyboard", "director", "audio", "release", "schedule", "traffic", "crisis"] as const;
export const trackRatios = { healthy: 2, tight: 3.5 } as const;