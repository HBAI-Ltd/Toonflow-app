import type { WatermarkOptions } from "./types";
import { defaultWatermark } from "./types";

// ACT: 显式 AIGC 水印注入。
// 当前版本只生成 FFmpeg drawtext 滤镜参数，由调用方（videoNode / server ffmpeg execute）拼入命令链。
// 不直接 import ffmpeg 包 —— 和 Harness 解耦的设计。

export interface DrawtextFilter {
  filter: "drawtext";
  /** drawtext 的完整 filter_complex 字符串（可直接拼进 ffmpeg -vf） */
  filterComplex: string;
  /** 水印预览文本（不含滤镜） */
  label: string;
}

/** 把位置 enum 转成 drawtext x/y 坐标 */
function positionToXY(pos: WatermarkOptions["position"]): { x: string; y: string; hAlign: string; vAlign: string } {
  switch (pos) {
    case "top-left":     return { x: "10",  y: "10",  hAlign: "left",   vAlign: "top" };
    case "top-right":    return { x: "w-tw-10", y: "10",  hAlign: "right",  vAlign: "top" };
    case "bottom-left":  return { x: "10",  y: "h-th-10", hAlign: "left", vAlign: "bottom" };
    case "bottom-right": return { x: "w-tw-10", y: "h-th-10", hAlign: "right", vAlign: "bottom" };
  }
}

/** 转 0-100 不透明度 → 0-1 drawtext fontcolor alpha */
function opacityToAlpha(opacity: number): string {
  const v = Math.max(1, Math.min(100, opacity)) / 100;
  return v.toFixed(2);
}

/** 把 #RRGGBB 颜色转成 drawtext 的 0xRRGGBB@alpha */
function colorToFfmpeg(color: string, alpha: string): string {
  // 默认白色
  const hex = color.startsWith("#") ? color.slice(1) : "FFFFFF";
  const r = hex.slice(0, 2).toUpperCase();
  const g = hex.slice(2, 4).toUpperCase();
  const b = hex.slice(4, 6).toUpperCase();
  return `0x${r}${g}${b}@${alpha}`;
}

/**
 * 生成 drawtext 滤镜参数。
 * 调用方把 filterComplex 直接拼进 FFmpeg 的 -vf 或 -filter_complex。
 */
export function buildDrawtextFilter(options?: Partial<WatermarkOptions>): DrawtextFilter {
  const opts = { ...defaultWatermark, ...options };
  const { x, y, hAlign, vAlign } = positionToXY(opts.position);
  const alpha = opacityToAlpha(opts.opacity);
  const fontcolor = colorToFfmpeg(opts.color, alpha);

  // drawtext 需要用冒号转义（FFmpeg filter 语法）
  const escapedText = opts.text.replace(/:/g, "\\:").replace(/'/g, "'\\''");

  const filterComplex = [
    `drawtext=text='${escapedText}'`,
    `fontsize=${opts.fontSize}`,
    `fontcolor=${fontcolor}`,
    `x=${x}:y=${y}`,
    `halign=${hAlign}:valign=${vAlign}`,
  ].join(":");

  return { filter: "drawtext", filterComplex, label: opts.text };
}

/**
 * 生成 FFmpeg overlay 命令的完整 shell 片段（带 -vf 前缀）。
 * ACT: 当前只覆盖视频；图片水印后续加 drawtext 到 convert 或 ffmpeg -i 图片 -vf。
 */
export function buildFfmpegWatermarkArgs(options?: Partial<WatermarkOptions>): string[] {
  const { filterComplex } = buildDrawtextFilter(options);
  return ["-vf", filterComplex];
}
