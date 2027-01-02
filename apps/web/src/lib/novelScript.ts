import { parseMarkdownTable } from "./markdownTable";

export interface NovelEpisode {
  index: number;
  title: string;
  event: string;
}

export interface ScriptRow {
  shot: string;
  scene: string;
  content: string;
  character: string;
  dialogue: string;
  duration: string;
}

export interface NovelParams {
  targetEpisodes: number;
  episodeDuration: number;
  genre: string;
  audience: string;
  customRequirement: string;
}

export interface NovelPromptParams extends NovelParams {
  styleLabel: string;
}

export const novelGenres = ["都市", "甜宠", "悬疑", "玄幻", "古风", "校园", "职场", "复仇", "重生", "穿越", "科幻", "家庭"];
export const novelAudiences = ["女频", "男频", "全年龄"];
export const novelEpisodeDurations = [60, 90, 120, 180];
export const novelImportExtensions = ["txt", "md", "markdown", "text", "doc", "docx", "pdf", "epub", "rtf", "odt", "html", "htm"];
const novelImportExtensionSet = new Set(novelImportExtensions);
export const defaultNovelParams: NovelParams = {
  targetEpisodes: 12,
  episodeDuration: 90,
  genre: "都市",
  audience: "全年龄",
  customRequirement: "",
};

export function parseScriptRows(text: string): ScriptRow[] {
  if (!text.trim()) return [];
  return parseMarkdownTable(text)
    .filter(cells => cells.length >= 6)
    .filter(cells => !/^镜号$/.test((cells[0] ?? "").trim()))
    .map((cells, index) => ({
      shot: cells[0] || String(index + 1),
      scene: cells[1] || "",
      content: cells[2] || "",
      character: cells[3] || "",
      dialogue: cells[4] || "无",
      duration: cells[5] || "3",
    }));
}

export function isNovelImportFile(name: string) {
  const extension = name.split(/[\\/]/).pop()?.match(/\.([^.]+)$/)?.[1].toLowerCase() ?? "";
  return novelImportExtensionSet.has(extension);
}

export function sanitizeFileName(value: string) {
  return value.replace(/[\\/:*?"<>|]/g, "／").slice(0, 40);
}

export function buildEpisodeExport(episode: NovelEpisode, script: string) {
  return {
    fileName: `第${episode.index}集-${sanitizeFileName(episode.title)}.md`,
    content: `# 第 ${episode.index} 集 ${episode.title}\n\n核心事件：${episode.event}\n\n${script}\n`,
  };
}

export function buildAllExport(episodes: NovelEpisode[], scripts: Record<number, string>, outline: string, now = new Date()) {
  const header = `# 小说改剧剧本\n\n生成时间：${now.toLocaleString()}\n\n## 分集大纲\n\n${outline || "（未生成大纲）"}\n`;
  const body = episodes
    .map(episode => `\n## 第 ${episode.index} 集 ${episode.title}\n\n核心事件：${episode.event}\n\n${scripts[episode.index] ?? "（未生成剧本）"}`)
    .join("\n");
  return {
    fileName: `小说改剧-${now.toISOString().slice(0, 10)}.md`,
    content: `${header}${body}\n`,
  };
}

export function buildStoryboardStory(episode: NovelEpisode, source: string) {
  return `第${episode.index}集《${episode.title}》\n核心事件：${episode.event}\n\n${source}`.slice(0, 4000);
}

export function normalizeNovelParams(fields: Partial<Record<keyof NovelParams, unknown>> = {}): NovelParams {
  const target = Number(fields.targetEpisodes ?? defaultNovelParams.targetEpisodes);
  const duration = Number(fields.episodeDuration ?? defaultNovelParams.episodeDuration);
  const genre = typeof fields.genre === "string" ? fields.genre : "";
  const audience = typeof fields.audience === "string" ? fields.audience : "";
  return {
    targetEpisodes: Number.isFinite(target) ? Math.min(20, Math.max(6, Math.round(target))) : defaultNovelParams.targetEpisodes,
    episodeDuration: novelEpisodeDurations.includes(duration) ? duration : defaultNovelParams.episodeDuration,
    genre: novelGenres.includes(genre) ? genre : defaultNovelParams.genre,
    audience: novelAudiences.includes(audience) ? audience : defaultNovelParams.audience,
    customRequirement: typeof fields.customRequirement === "string" ? fields.customRequirement : defaultNovelParams.customRequirement,
  };
}

export function restoreScripts(raw: unknown): Record<number, string> {
  const result: Record<number, string> = {};
  if (!raw || typeof raw !== "object") return result;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const index = Number(key);
    if (Number.isInteger(index) && index > 0 && typeof value === "string") result[index] = value;
  }
  return result;
}

export function buildOutlineDigest(text: string) {
  const tableStart = text.search(/^\s*\|/m);
  return (tableStart > 0 ? text.slice(0, tableStart) : text).slice(0, 2000);
}

export function buildOutlinePromptText(input: { source: string; params: NovelPromptParams }) {
  const { params } = input;
  const custom = params.customRequirement.trim();
  return [
    "你是资深漫剧改编编剧。请把下面的小说内容改编为短剧分集方案。",
    `改编风格：${params.styleLabel}。`,
    `目标集数：${params.targetEpisodes} 集（可根据内容在 ±2 集内调整）；单集时长约 ${params.episodeDuration} 秒；题材：${params.genre}；受众：${params.audience}。`,
    custom ? `自定义改编要求：${custom}` : "",
    `小说内容：\n${input.source}`,
    "输出两部分：",
    "一、改编评估：主线、主要人物、核心冲突、改编难点，各 1-2 句。",
    "二、分集表：只输出 markdown 表格，表头为：",
    "| 集数 | 标题 | 核心事件 | 结尾钩子 |",
    "要求：每集核心事件具体可拍，钩子必须是悬念或反转；集数尽量贴近目标集数。",
  ].filter(Boolean).join("\n");
}

export function buildEpisodePromptText(input: {
  episode: NovelEpisode;
  previous?: NovelEpisode;
  previousScript?: string;
  outlineDigest: string;
  source: string;
  params: NovelPromptParams;
}) {
  const { episode, previous, params } = input;
  const previousScript = input.previousScript ?? "";
  const continuity = previous
    ? `上一集：第 ${previous.index} 集《${previous.title}》，核心事件：${previous.event}。${previousScript ? `\n上一集剧本节选：\n${previousScript.slice(0, 1200)}` : ""}`
    : "本集为第一集。";
  const custom = params.customRequirement.trim();
  return [
    `你是漫剧编剧，请写出第 ${episode.index} 集完整剧本。`,
    `本集标题：${episode.title}；核心事件：${episode.event}。`,
    `改编风格：${params.styleLabel}；单集时长约 ${params.episodeDuration} 秒；目标受众：${params.audience}。`,
    custom ? `自定义改编要求：${custom}` : "",
    `全剧设定与人物（大纲节选）：\n${input.outlineDigest}`,
    continuity,
    `本集对应小说原文（按章节或段落映射）：\n${input.source}`,
    "输出一个 markdown 表格，表头为：",
    "| 镜号 | 场景 | 画面内容 | 角色 | 对白 | 时长(秒) |",
    `要求：20-40 个镜头；对白口语化；场景用「地点-时间」；单镜时长 1-8 秒，总时长控制在 ${params.episodeDuration} 秒左右。`,
  ].filter(Boolean).join("\n");
}
