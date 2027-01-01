import type { LightEffect } from "./sceneDocument";

export const effectDefaults = {
  flicker: { period: 0.7, depth: 0.7 },
  breathe: { period: 3, depth: 0.85 },
  lightning: { period: 4, depth: 1 },
};

// 每次闪烁的深浅和宽度由灯具 ID 与周期编号决定。拖回同一帧、分段导出都能重现。
export function flickerSeed(id: string) {
  let seed = 0;
  for (let i = 0; i < id.length; i++) seed = (Math.imul(seed, 31) + id.charCodeAt(i)) | 0;
  return seed;
}

function flash(seconds: number, rise: number, decay: number) {
  if (seconds <= 0 || seconds >= rise + decay) return 0;
  const t = seconds < rise ? seconds / rise : 1 - (seconds - rise) / decay;
  return t * t * (3 - 2 * t);
}

// 强度为峰值，幅度决定最暗时降到多少。试播从起点循环，跳过时间轴上的等待。
export function lightLevel(effect: LightEffect, seconds: number, seed: number, audition = false) {
  const { kind, depth, period } = effect;
  const elapsed = audition ? seconds : seconds - effect.start;
  if (elapsed < 0 || !audition && !effect.loop && elapsed >= period) return kind === "flicker" ? 1 : 1 - depth;
  const cycle = Math.floor(elapsed / period);
  const local = elapsed - cycle * period;
  const phase = local / period;
  if (kind === "flicker") {
    const noise = Math.sin(seed + cycle * 17.13) * 43758.5453;
    const amount = noise - Math.floor(noise);
    const dip = flash(phase, 0.12 + amount * 0.36, 0.27 + amount * 0.22);
    return 1 - depth * dip * (0.25 + 0.75 * amount);
  }
  if (kind === "breathe") return 1 - depth * (0.5 + 0.5 * Math.cos(phase * Math.PI * 2));
  // 闪电的主闪、回闪与余辉按秒计算，拉长间隔不会把闪电拉成慢速呼吸。
  const burst = Math.max(flash(local, 0.05, 0.16), 0.62 * flash(local - 0.17, 0.06, 0.28), 0.16 * flash(local, 0.12, 0.82));
  return 1 - depth * (1 - burst);
}
