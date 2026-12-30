import type { WebGLRenderer } from "three";

export type RenderOptions = {
  scale: 50 | 75 | 100 | 125;
  antialias: "off" | "msaa" | "taa4" | "taa8";
  shadows: 0 | 1024 | 2048 | 4096;
  toneMapping: "linear" | "aces" | "agx";
  environment: boolean;
  details: boolean;
  textureStrength: number;
  normalStrength: number;
  roughnessStrength: number;
  contactShadows: 0 | 1 | 2 | 3;
  indirectLight: number;
  reflections: 0 | 1 | 2 | 3;
  waterReflection: number;
  waterRipples: number;
  atmosphere: number;
  warmth: number;
  exposure: number;
};

const standard: RenderOptions = {
  scale: 100, antialias: "msaa", shadows: 2048, toneMapping: "aces",
  environment: false, details: false, contactShadows: 0, indirectLight: 0, reflections: 0, waterReflection: 0, waterRipples: 0,
  textureStrength: 82, normalStrength: 68, roughnessStrength: 75,
  atmosphere: 0, warmth: 0, exposure: 0,
};
const high = {
  ...standard, antialias: "taa8", shadows: 4096, environment: true, details: true, contactShadows: 3, indirectLight: 62, reflections: 3,
  waterReflection: 85, waterRipples: 32, atmosphere: 22, warmth: 32, exposure: -0.2,
} satisfies RenderOptions;

export const qualityPresets = {
  minimal: { ...standard, scale: 50, antialias: "off", shadows: 0 },
  performance: { ...standard, scale: 75, antialias: "off", shadows: 1024 },
  standard,
  fine: {
    ...high, antialias: "taa4", shadows: 2048, contactShadows: 2, reflections: 1, indirectLight: 38,
    waterReflection: 0, waterRipples: 22,
  },
  high,
  ultra: { ...high, scale: 125, textureStrength: 94, normalStrength: 80, roughnessStrength: 90, waterReflection: 100 },
} satisfies Record<string, RenderOptions>;

type QualityPreset = keyof typeof qualityPresets;
export type QualityProfile = { advanced: boolean; recommended: QualityPreset };
export type RenderPreference = { preset: QualityPreset | "auto" | "custom"; custom: RenderOptions };
export const presetNames = {
  auto: "自动", minimal: "节能", performance: "流畅", standard: "标准", fine: "精细", high: "高", ultra: "极高", custom: "自定义",
} satisfies Record<RenderPreference["preset"], string>;

export function supportsPreset(preset: RenderPreference["preset"], advanced: boolean) {
  return advanced || preset === "auto" || preset === "custom" || !qualityPresets[preset].details;
}

// ACT: 浏览器可能隐去显卡名称、逻辑核心数或设备内存。仅在本机估算初始档位，缺少硬件信息时保守选择。
export function detectQualityProfile(renderer: WebGLRenderer, advanced: boolean): QualityProfile {
  const canvas = renderer.domElement;
  const host = canvas.ownerDocument.defaultView;
  const device = host?.navigator as (Navigator & { deviceMemory?: number }) | undefined;
  const threads = device?.hardwareConcurrency || 0;
  const memory = device?.deviceMemory || 0;
  const pixels = canvas.width * canvas.height;
  const gl = renderer.getContext();
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const gpu = String(gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) ?? "");
  const software = /swiftshader|llvmpipe|softpipe|software rasterizer|basic render|lavapipe/i.test(gpu);
  const mobile = /adreno|mali|powervr|apple a\d|xclipse/i.test(gpu) || host?.matchMedia?.("(pointer: coarse)").matches;
  const fast = /geforce rtx|radeon (?:pro |rx )|apple m\d|intel.*arc/i.test(gpu);
  const { maxTextureSize, maxSamples } = renderer.capabilities;
  let recommended: QualityPreset = "standard";
  if (software || maxTextureSize <= 4096 || (memory > 0 && memory <= 2) || (threads > 0 && threads <= 2)) recommended = "minimal";
  else if ((threads > 0 && threads <= 4) || (memory > 0 && memory <= 4) || (mobile && pixels > 2400000)) recommended = "performance";
  else if (advanced && !mobile && threads >= 8 && maxTextureSize >= 8192 && maxSamples >= 4) {
    if (fast && pixels <= 3200000) recommended = "high";
    else if (fast || pixels <= 2400000) recommended = "fine";
  }
  return { advanced, recommended };
}

export function getRenderOptions(preference: RenderPreference, profile: QualityProfile): RenderOptions {
  const preset = preference.preset === "auto" ? profile.recommended : preference.preset;
  const options = preset === "custom" ? preference.custom : qualityPresets[preset];
  // 不支持浮点帧缓冲时仍能通过减少或关闭阴影降低负载。
  if (!profile.advanced) return { ...standard, shadows: options.shadows, toneMapping: options.toneMapping };
  return options;
}

export function lowerPreset(preference: RenderPreference, profile: QualityProfile, shadowsEnabled: boolean): QualityPreset | undefined {
  const preset = preference.preset === "auto" ? profile.recommended : preference.preset;
  if (!profile.advanced && !shadowsEnabled) return;
  if (preset === "custom") {
    const options = getRenderOptions(preference, profile);
    // 保留原自定义参数。优先去掉超采样或高开销反射，避免轻微调参后直接从高档跳到低档。
    if (options.scale >= 100 && options.details && options.environment && options.shadows >= 2048) {
      if (options.scale > 100 && options.shadows >= 4096 && options.reflections === 3 && options.waterReflection > 0) return "high";
      if (options.reflections > 1 || options.contactShadows > 2 || options.waterReflection > 0) return "fine";
      return "standard";
    }
    if (options.scale >= 100 && options.shadows >= 2048) return "performance";
    if (shadowsEnabled && options.shadows > 0) return "minimal";
    if (profile.advanced && (options.scale > 50 || options.antialias !== "off" || options.details || options.environment
      || options.contactShadows || options.reflections || options.waterReflection || options.indirectLight || options.atmosphere)) return "minimal";
    return;
  }
  const levels = Object.keys(qualityPresets) as QualityPreset[];
  return levels[levels.indexOf(preset) - 1];
}

export function temporalSamples(options: RenderOptions) {
  return options.antialias === "taa8" ? 8 : options.antialias === "taa4" ? 4 : 1;
}

export function usesPostProcessing(options: RenderOptions) {
  return options.scale !== 100 || options.antialias !== "msaa" || options.environment || options.details ||
    options.contactShadows > 0 || options.indirectLight > 0 || options.reflections > 0 || options.waterReflection > 0 || options.atmosphere > 0 || options.warmth > 0 ||
    options.exposure !== 0;
}

function validOptions(value: RenderOptions) {
  return value && Object.keys(value).length === Object.keys(standard).length && [50, 75, 100, 125].includes(value.scale) && ["off", "msaa", "taa4", "taa8"].includes(value.antialias)
    && [0, 1024, 2048, 4096].includes(value.shadows) && ["linear", "aces", "agx"].includes(value.toneMapping)
    && typeof value.environment === "boolean" && typeof value.details === "boolean"
    && [0, 1, 2, 3].includes(value.contactShadows) && [0, 1, 2, 3].includes(value.reflections)
    && Number.isFinite(value.exposure) && Math.abs(value.exposure) <= 2
    && [value.textureStrength, value.normalStrength, value.roughnessStrength, value.indirectLight, value.waterReflection, value.waterRipples,
      value.atmosphere, value.warmth]
      .every(n => Number.isInteger(n) && n >= 0 && n <= 100);
}

export function readRenderPreference(available: boolean): RenderPreference {
  const fallback: RenderPreference = { preset: "auto", custom: { ...standard } };
  try {
    const stored = localStorage.getItem("trumanMap.renderQuality");
    if (!stored) return fallback;
    const { preset, custom: settings } = JSON.parse(stored) as RenderPreference;
    if (typeof preset !== "string" || !Object.hasOwn(presetNames, preset)) return fallback;
    const valid = validOptions(settings);
    if (preset === "custom" && !valid) return fallback;
    return { preset: supportsPreset(preset, available) ? preset : "auto", custom: valid ? settings : { ...standard } };
  } catch { return fallback; }
}
