import type { GateResult } from "@toonflow/world-state";

export type SuggestionSource = "quality" | "asset" | "project" | "pipeline" | "recent";

export interface NextStepSuggestion {
  id: string;
  signature: string;
  title: string;
  reason: string;
  source: SuggestionSource;
  actionLabel: string;
  panel?: string;
  settingsPanel?: string;
}

export interface SuggestionSnapshot {
  hasStoryBible: boolean;
  hasScenes: boolean;
  hasCharacters: boolean;
  hasTimeline: boolean;
  hasRegisteredAssets: boolean;
  hasArtifacts: boolean;
  assetLocked: boolean;
  shotVideoTotal: number;
  shotVideoGenerated: number;
  consistencyRed: number;
  blockingContinuity: number;
  episodeRed: number;
  firstRedMessage: string;
  gate: GateResult | null;
  lastPanel?: string;
  currentPanel?: string;
  recentModelLabel?: string;
}

export const suggestionPanelLabels: Record<string, string> = {
  canvas: "画布",
  document: "文档",
  worldState: "世界状态",
  roleCenter: "角色中心",
  assetLibrary: "资产库",
  pipeline: "一句话成片",
  workbench: "工作台",
  revenue: "收益",
  guide: "向导",
  inspect: "体检",
  storyboard: "分镜",
  novel: "小说改剧",
  prompt: "提示词",
  harness: "Harness",
  complianceHub: "审查合规",
  growthHub: "运营增长",
  businessHub: "经营管理",
  ecoHub: "生态协同",
};

function panelForEntry(entry: GateResult["missingItems"][number]["entry"]) {
  if (entry === "settings") return undefined;
  if (entry === "assetLibrary") return "assetLibrary";
  if (entry === "canvas") return "canvas";
  if (entry === "storyboard") return "pipeline";
  return "roleCenter";
}

// ACT: 规则驱动、可解释的下一步建议；只读取真实状态与既有门控结果，不调用模型、不上报行为。
export function buildNextStepSuggestions(input: SuggestionSnapshot): NextStepSuggestion[] {
  const suggestions: NextStepSuggestion[] = [];
  const modelHint = input.recentModelLabel ? `；生成时将沿用最近使用的模型「${input.recentModelLabel}」` : "";
  const hasAnyContent = input.hasStoryBible || input.hasScenes || input.hasCharacters || input.hasTimeline || input.hasRegisteredAssets || input.hasArtifacts;

  if (!hasAnyContent) {
    suggestions.push({
      id: "project:empty",
      signature: "project:empty",
      title: "从创意立项开始",
      reason: `项目还没有世界状态与文本产物，先生成创意立项可建立后续分镜、资产与成片上下文${modelHint}。`,
      source: "project",
      actionLabel: "打开一句话成片",
      panel: "pipeline",
    });
    return suggestions;
  }

  const redTotal = input.consistencyRed + input.blockingContinuity + input.episodeRed;
  if (redTotal > 0) {
    const detail = input.firstRedMessage ? `，例如：${input.firstRedMessage}` : "";
    suggestions.push({
      id: "quality:red",
      signature: `quality:red|${input.consistencyRed}|${input.blockingContinuity}|${input.episodeRed}|${input.firstRedMessage}`,
      title: "先处理质量红灯",
      reason: `世界状态与分镜审查存在 ${redTotal} 项红灯${detail}；未处理会阻断视频制作或成片导出。`,
      source: "quality",
      actionLabel: "去流水线审查",
      panel: "pipeline",
    });
  }

  const onlyStoryboardMissing = !!input.gate && input.gate.reasonCodes.every(code => code === "STORYBOARD_MISSING");
  const missingItems = input.gate?.decision === "block" && !(input.hasStoryBible && !input.hasTimeline && onlyStoryboardMissing)
    ? input.gate.missingItems
    : [];
  if (missingItems.length) {
    const first = missingItems[0];
    suggestions.push({
      id: "asset:missing",
      signature: `asset:missing|${input.gate?.reasonCodes.join(",") ?? ""}|${missingItems.map(item => `${item.code}:${item.label}`).join(",")}`,
      title: "补齐缺失资产",
      reason: `${first.label}：${first.action}（共 ${missingItems.length} 项阻断）${modelHint}；资产未齐会阻止视频制作与成片导出。`,
      source: "asset",
      actionLabel: "去补齐",
      panel: panelForEntry(first.entry),
      settingsPanel: first.entry === "settings" ? "mediaModel" : undefined,
    });
  }

  if (input.hasStoryBible && !input.hasTimeline) {
    suggestions.push({
      id: "step:storyboard",
      signature: `step:storyboard|${input.hasScenes ? 1 : 0}`,
      title: "继续完成分镜脚本",
      reason: `已有故事圣经但还没有镜头时间线，无法创建镜头任务与视频制作${modelHint}。`,
      source: "pipeline",
      actionLabel: "去分镜脚本",
      panel: "pipeline",
    });
  } else if (input.hasTimeline && (!input.assetLocked || !input.hasRegisteredAssets)) {
    suggestions.push({
      id: "step:assetLock",
      signature: `step:assetLock|${input.assetLocked ? 1 : 0}|${input.hasRegisteredAssets ? 1 : 0}`,
      title: "补齐并锁定角色资产",
      reason: "角色资产尚未全部锁定，视频制作前需确认基图、三视图与表情。",
      source: "pipeline",
      actionLabel: "去角色中心",
      panel: "roleCenter",
    });
  } else if (input.hasTimeline && input.shotVideoTotal === 0) {
    suggestions.push({
      id: "step:video",
      signature: "step:video|0",
      title: "开始视频制作",
      reason: `分镜时间线已就绪，可创建镜头任务生成单镜视频${modelHint}。`,
      source: "pipeline",
      actionLabel: "去视频制作",
      panel: "pipeline",
    });
  } else if (input.shotVideoTotal > 0 && input.shotVideoGenerated < input.shotVideoTotal) {
    const remaining = input.shotVideoTotal - input.shotVideoGenerated;
    suggestions.push({
      id: "step:videoPending",
      signature: `step:videoPending|${input.shotVideoGenerated}|${input.shotVideoTotal}`,
      title: "继续生成未完成的镜头视频",
      reason: `已生成 ${input.shotVideoGenerated}/${input.shotVideoTotal} 个镜头视频，还有 ${remaining} 个待处理${modelHint}。`,
      source: "pipeline",
      actionLabel: "去视频制作",
      panel: "pipeline",
    });
  } else if (input.hasTimeline && input.shotVideoTotal > 0 && input.shotVideoGenerated === input.shotVideoTotal) {
    suggestions.push({
      id: "step:export",
      signature: `step:export|${input.shotVideoTotal}`,
      title: "准备导出成片",
      reason: "镜头视频已全部生成，可检查导出档位并生成成片或物料包。",
      source: "pipeline",
      actionLabel: "去导出",
      panel: "pipeline",
    });
  }

  const lastLabel = input.lastPanel ? suggestionPanelLabels[input.lastPanel] : "";
  if (!suggestions.length && input.lastPanel && input.lastPanel !== input.currentPanel && lastLabel) {
    suggestions.push({
      id: "recent:panel",
      signature: `recent:panel|${input.lastPanel}`,
      title: `回到最近查看的「${lastLabel}」`,
      reason: `你最近在该项目停留在「${lastLabel}」面板，当前没有更高优先级的待处理阻断项。`,
      source: "recent",
      actionLabel: "回到该面板",
      panel: input.lastPanel,
    });
  }

  return suggestions;
}
