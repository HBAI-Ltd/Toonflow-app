import { genreKeywords } from "@toonflow/screenplay";

export type OneClickCategory = "品牌宣传" | "玄幻" | "音乐MV" | "穿越到未来" | "剧本库";
export type OneClickPlatform = "抖音" | "快手" | "B站" | "红果短剧" | "番茄短剧" | "河马剧场" | "海外平台" | "多平台";
export type OneClickSeriesType = "华莱坞品" | "系列短剧" | "连载短剧" | "竖屏微短剧" | "横屏网剧" | "互动短剧" | "单元剧" | "动态漫" | "动漫喜剧" | "精品长剧";

// ACT: 业务枚举保留中文原值，不做 i18n key 翻译；新增枚举时同步测试与 UI。
export const categories: readonly OneClickCategory[] = ["品牌宣传", "玄幻", "音乐MV", "穿越到未来", "剧本库"];
export const platforms: readonly OneClickPlatform[] = ["抖音", "快手", "B站", "红果短剧", "番茄短剧", "河马剧场", "海外平台", "多平台"];
export const seriesTypes: readonly OneClickSeriesType[] = ["华莱坞品", "系列短剧", "连载短剧", "竖屏微短剧", "横屏网剧", "互动短剧", "单元剧", "动态漫", "动漫喜剧", "精品长剧"];

export const defaultCategory: OneClickCategory = "剧本库";
export const defaultPlatform: OneClickPlatform = "抖音";
export const defaultSeriesType: OneClickSeriesType = "系列短剧";

export const seedLimit = 12000;
export const timelinePreviewLimit = 8;
export const timelineExpandLimit = 200;

// ACT: 示例创意是业务内容，保留中文原文，不做多语言。
export const exampleSeeds: readonly string[] = [
  "穿书女主在修仙界开了家奶茶店，用现代营销让宗门长老排队办卡。",
  "被未婚夫当众退婚的落魄千金，三秒后亮出隐藏的集团继承人身份，全场跪求原谅。",
  "失忆男主醒来发现身边所有人都穿越了，只有他还留在原来的时间线。",
  "退休杀手去幼儿园当保安，反被上门寻仇的仇家当成普通大叔。",
  "社畜加班猝死醒来后绑定“打工人逆袭系统”，每加班一小时返现一万。",
];

// ACT: 题材标签从底座 20 类派生，不复制关键词表。
export const genreTags: readonly string[] = genreKeywords.map(entry => entry.genre);

export const platformHints: Record<OneClickPlatform, string> = {
  抖音: "竖屏 9:16，前 3 秒强钩子，字幕 ≥42pt",
  快手: "竖屏 9:16，生活化叙事，封面文案前置",
  B站: "横屏 16:9，信息密度高，支持长一点的铺垫",
  红果短剧: "竖屏 9:16，连续钩子，日更节奏",
  番茄短剧: "竖屏 9:16，强冲突开局，字幕清晰",
  河马剧场: "竖屏 9:16，节奏紧凑，片尾悬念",
  海外平台: "按目标市场适配比例与字幕，需额外本地化",
  多平台: "以主平台为准，分发时按平台二次适配",
};

export const seriesHints: Record<OneClickSeriesType, string> = {
  华莱坞品: "电影化叙事，单集时长更长",
  系列短剧: "多集连续，重视全局钩子",
  连载短剧: "按集连载，周更/日更均可",
  竖屏微短剧: "竖屏 9:16，单集 1–2 分钟",
  横屏网剧: "横屏 16:9，适合 B 站/长视频",
  互动短剧: "分支剧情，需额外交互脚本",
  单元剧: "单集独立，弱主线",
  动态漫: "漫画分格 + 动效，配音驱动",
  动漫喜剧: "夸张表演与节奏，音效占比高",
  精品长剧: "长周期制作，质量优先",
};

export const dispatchTargets = ["storyboard", "director", "audio", "release", "schedule", "traffic", "crisis"] as const;
export type OneClickDispatchTarget = (typeof dispatchTargets)[number];

export interface RhythmTarget {
  minMs: number;
  maxMs: number;
  minSeconds: number;
  maxSeconds: number;
}

// ACT: 行业通用经验值，用于本地节奏自检，不替代平台后台数据与人工审片。
const baseShotIntervals: Record<OneClickPlatform, { minMs: number; maxMs: number }> = {
  抖音: { minMs: 900, maxMs: 2200 },
  快手: { minMs: 1000, maxMs: 2400 },
  B站: { minMs: 1800, maxMs: 4000 },
  红果短剧: { minMs: 900, maxMs: 2200 },
  番茄短剧: { minMs: 900, maxMs: 2200 },
  河马剧场: { minMs: 800, maxMs: 2000 },
  海外平台: { minMs: 1200, maxMs: 3000 },
  多平台: { minMs: 1000, maxMs: 2600 },
};

const seriesShotOffsets: Record<OneClickSeriesType, number> = {
  华莱坞品: 900,
  系列短剧: 0,
  连载短剧: 0,
  竖屏微短剧: -100,
  横屏网剧: 800,
  互动短剧: 500,
  单元剧: 200,
  动态漫: 900,
  动漫喜剧: 0,
  精品长剧: 1200,
};

const seriesDurationTargets: Record<OneClickSeriesType, { minSeconds: number; maxSeconds: number }> = {
  华莱坞品: { minSeconds: 300, maxSeconds: 900 },
  系列短剧: { minSeconds: 60, maxSeconds: 180 },
  连载短剧: { minSeconds: 60, maxSeconds: 180 },
  竖屏微短剧: { minSeconds: 60, maxSeconds: 180 },
  横屏网剧: { minSeconds: 180, maxSeconds: 600 },
  互动短剧: { minSeconds: 120, maxSeconds: 600 },
  单元剧: { minSeconds: 60, maxSeconds: 300 },
  动态漫: { minSeconds: 60, maxSeconds: 300 },
  动漫喜剧: { minSeconds: 60, maxSeconds: 180 },
  精品长剧: { minSeconds: 300, maxSeconds: 900 },
};

export function rhythmTargetOf(platform: OneClickPlatform, seriesType: OneClickSeriesType): RhythmTarget {
  const base = baseShotIntervals[platform] ?? baseShotIntervals["多平台"];
  const offset = seriesShotOffsets[seriesType] ?? 0;
  const duration = seriesDurationTargets[seriesType] ?? seriesDurationTargets["系列短剧"];
  return {
    minMs: Math.max(600, base.minMs + offset),
    maxMs: Math.max(1200, base.maxMs + offset),
    ...duration,
  };
}