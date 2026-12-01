const emotionIntensities: Record<string, number> = {
  兴奋: 0.95,
  狂喜: 0.98,
  喜悦: 0.9,
  开心: 0.85,
  感动: 0.8,
  温馨: 0.6,
  浪漫: 0.7,
  平静: 0.4,
  压抑: 0.7,
  悬疑: 0.75,
  紧张: 0.8,
  恐惧: 0.85,
  惊讶: 0.75,
  愤怒: 0.9,
  悲伤: 0.85,
  绝望: 0.95,
  坚定: 0.7,
  疲惫: 0.3,
};

const emotionKeys = Object.keys(emotionIntensities).sort((left, right) => right.length - left.length);

export function stableHash(text: string): number {
  let hash = 0;
  for (const char of text) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return hash;
}

export function buildEmotionCurve(shots: readonly string[]): number[] {
  return shots.map(text => {
    const key = emotionKeys.find(item => text.includes(item));
    if (key) return emotionIntensities[key];
    return Math.round(stableHash(text) % 100) / 100;
  });
}