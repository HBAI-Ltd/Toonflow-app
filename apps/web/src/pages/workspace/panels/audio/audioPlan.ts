import { extractJsonBlock } from "@/lib/jsonBlock";

export type AudioKind = "voiceMap" | "dubbing" | "mix";
export type DubbingStatus = "pending" | "aligned" | "mixed" | "delivered";

export interface AudioVoiceMap {
  recordId: string;
  role: string;
  voice: string;
  fingerprint: string;
  emotionGradient: string;
  languages: string[];
}

export interface AudioDubbing {
  recordId: string;
  shot: string;
  role: string;
  dialogue: string;
  voice: string;
  status: DubbingStatus;
}

export interface AudioMix {
  recordId: string;
  layer: string;
  volume: number;
  lufs: number;
  status: string;
  note: string;
}

export interface AudioConsistencyCheck {
  key: string;
  label: string;
  level: "red" | "yellow" | "green";
  detail: string;
}

export const audioKindLabels: Record<AudioKind, string> = {
  voiceMap: "音色映射",
  dubbing: "对白配音计划",
  mix: "三层混音链路",
};

export const dubbingStatusOrder: DubbingStatus[] = ["pending", "aligned", "mixed", "delivered"];
export const dubbingStatusLabels: Record<DubbingStatus, string> = {
  pending: "待生成",
  aligned: "已对位",
  mixed: "已混音",
  delivered: "已交付",
};

export function normalizeDubbingStatus(value: unknown): DubbingStatus {
  return typeof value === "string" && (dubbingStatusOrder as string[]).includes(value) ? value as DubbingStatus : "pending";
}

export function nextDubbingStatus(status: string): DubbingStatus | undefined {
  const index = dubbingStatusOrder.indexOf(normalizeDubbingStatus(status));
  if (index < 0 || index >= dubbingStatusOrder.length - 1) return undefined;
  return dubbingStatusOrder[index + 1];
}

export function checkAudioConsistency(voiceMaps: AudioVoiceMap[], dubbings: AudioDubbing[], mixes: AudioMix[]): AudioConsistencyCheck[] {
  const mappedRoles = new Set(voiceMaps.map(item => item.role.trim()).filter(Boolean));
  const unmapped = dubbings.filter(item => item.role.trim() && !mappedRoles.has(item.role.trim()));
  const missingGradient = voiceMaps.filter(item => !item.emotionGradient.trim());
  const multiLanguageMissing = voiceMaps.filter(item => item.languages.length > 1 && !item.emotionGradient.trim());
  const noMultiLanguage = voiceMaps.length > 0 && voiceMaps.every(item => item.languages.length <= 1);
  const pendingExists = dubbings.some(item => item.status === "pending");
  const offLufs = mixes.filter(item => item.lufs !== -14);

  return [
    {
      key: "unmapped",
      label: "有配音无映射",
      level: unmapped.length ? "red" : "green",
      detail: unmapped.length ? `${unmapped.length} 条配音找不到对应角色音色映射` : "所有配音角色均已有音色映射",
    },
    {
      key: "gradient",
      label: "缺情绪梯度",
      level: missingGradient.length ? "yellow" : "green",
      detail: missingGradient.length ? `${missingGradient.length} 条音色映射缺少情绪梯度` : "音色映射均包含情绪梯度",
    },
    {
      key: "multiLanguageGradient",
      label: "多语言缺梯度",
      level: multiLanguageMissing.length ? "yellow" : "green",
      detail: multiLanguageMissing.length ? `${multiLanguageMissing.length} 条多语言映射缺少情绪梯度` : "多语言映射的情绪梯度完整",
    },
    {
      key: "multiLanguage",
      label: "无多语言规划",
      level: noMultiLanguage || !voiceMaps.length ? "yellow" : "green",
      detail: !voiceMaps.length ? "尚无音色映射，无法判断多语言规划" : noMultiLanguage ? "当前音色映射均只包含单一语言" : "已包含多语言音色规划",
    },
    {
      key: "mixPending",
      label: "混音与待生成并存",
      level: mixes.length > 0 && pendingExists ? "yellow" : "green",
      detail: mixes.length > 0 && pendingExists ? "已有混音链路但仍存在待生成配音" : "混音链路与配音状态未冲突",
    },
    {
      key: "lufs",
      label: "混音响度",
      level: offLufs.length ? "yellow" : "green",
      detail: offLufs.length ? `${offLufs.length} 条混音响度偏离 -14 LUFS` : "混音链路均使用 -14 LUFS 参考响度",
    },
  ];
}

export function buildVoiceMapPrompt(context: string) {
  return [
    "你是漫剧项目的音频合成规划 Agent。",
    "请根据下面的项目内容规划角色音色映射。每个角色给出音色、声音指纹、情绪梯度和支持语言。",
    `项目内容：${context || "暂无项目内容，请给出通用漫剧角色音色规划示例。"}`,
    "只输出 JSON 数组，不要输出 Markdown 代码块或解释：",
    '[{"role":"角色名","voice":"音色名称","fingerprint":"声音指纹描述","emotionGradient":"喜/怒/哀/惧/平静的情绪变化","languages":["中文"]}]',
  ].join("\n");
}

export function buildDubbingPrompt(context: string, voiceMaps: AudioVoiceMap[]) {
  const mappingText = voiceMaps.length
    ? voiceMaps.map(item => `${item.role} → ${item.voice}`).join("；")
    : "暂无音色映射，请按角色分配合适音色";
  return [
    "你是漫剧项目的音频合成规划 Agent。",
    "请根据项目内容规划对白配音计划，逐条列出镜头、角色、台词和音色；所有新规划条目状态默认为 pending。",
    `音色映射：${mappingText}`,
    `项目内容：${context || "暂无项目内容，请给出通用对白配音计划示例。"}`,
    "只输出 JSON 数组，不要输出 Markdown 代码块或解释：",
    '[{"shot":"第1镜","role":"角色名","dialogue":"台词内容","voice":"音色名称","status":"pending"}]',
  ].join("\n");
}

export function buildMixPrompt() {
  return [
    "你是漫剧项目的音频合成规划 Agent。",
    "请规划三层混音链路：对白层、音效层、配乐层，或按需要包含旁白层。",
    "响度参考统一为 -14 LUFS，音量以 0-100 表示。",
    "只输出 JSON 数组，不要输出 Markdown 代码块或解释：",
    '[{"layer":"对白层","volume":80,"lufs":-14,"status":"draft","note":"人声清晰优先"}]',
  ].join("\n");
}

function textOf(value: unknown) {
  return typeof value === "string" ? value.trim() : value == null ? "" : String(value).trim();
}

function languagesOf(value: unknown) {
  if (Array.isArray(value)) {
    const list = value.map(textOf).filter(Boolean);
    return list.length ? list : ["中文"];
  }
  const text = textOf(value);
  if (!text) return ["中文"];
  const list = text.split(/[,，、/]/).map(item => item.trim()).filter(Boolean);
  return list.length ? list : ["中文"];
}

function clampNumber(value: unknown, min: number, max: number, fallback: number) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function rawList(text: string): Record<string, unknown>[] {
  const raw = extractJsonBlock(text);
  const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? (raw as Record<string, unknown>).items : undefined;
  if (!Array.isArray(list)) throw new Error("AI 规划结果不是有效数组");
  return list.filter((item): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item));
}

export function parseVoiceMapPlan(text: string) {
  const items = rawList(text).map(item => ({
    role: textOf(item.role),
    voice: textOf(item.voice),
    fingerprint: textOf(item.fingerprint),
    emotionGradient: textOf(item.emotionGradient),
    languages: languagesOf(item.languages),
  })).filter(item => item.role || item.voice);
  if (!items.length) throw new Error("AI 未返回有效的音色映射");
  return items;
}

export function parseDubbingPlan(text: string) {
  const items = rawList(text).map(item => ({
    shot: textOf(item.shot) || "未标注镜头",
    role: textOf(item.role),
    dialogue: textOf(item.dialogue),
    voice: textOf(item.voice),
    status: "pending" as DubbingStatus,
  })).filter(item => item.dialogue || item.role);
  if (!items.length) throw new Error("AI 未返回有效的对白配音计划");
  return items;
}

export function parseMixPlan(text: string) {
  const items = rawList(text).map(item => ({
    layer: textOf(item.layer) || "对白层",
    volume: clampNumber(item.volume, 0, 100, 80),
    lufs: clampNumber(item.lufs, -30, 0, -14),
    status: textOf(item.status) || "draft",
    note: textOf(item.note),
  })).filter(item => item.layer);
  if (!items.length) throw new Error("AI 未返回有效的混音链路");
  return items;
}
