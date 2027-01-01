import type { ThinkingLevel } from "./modelReasoning";

export const importPlatforms = [
  "libTv", "jimeng", "lingjing", "xiaoyunque", "runningHub", "tapNow", "seko", "updream", "higgsfield", "oiioii", "other",
] as const;
export type ImportPlatform = typeof importPlatforms[number];

export type ImportNode = {
  id: string;
  kind: "text" | "image" | "video" | "audio" | "group";
  x: number;
  y: number;
  width?: number;
  height?: number;
  parentId?: string;
  name?: string;
  text?: string;
  prompt?: string;
  generator?: true;
  // 只在本次导入会话内有效的素材编号，不向客户端或存档转交签名地址。
  asset?: string;
  history?: string[];
};
export type ImportCanvas = {
  nodes: ImportNode[];
  edges: { source: string; target: string }[];
  warnings: string[];
  // 只有平台明确返回空项目时才允许保存空画布，识别不到节点不等于源画布为空。
  confirmedEmpty?: true;
};
export type DetectionInstruction = {
  providerId: string;
  modelId: string;
  thinkingLevel?: ThinkingLevel;
  instruction: string;
  preferSaved: boolean;
  hasPreview: boolean;
};
// 只让模型指定展示范围，内容从本机已校验的画布中读取。
export const canvasViews = ["nodes", "edges", "text", "prompts", "assets", "image", "video", "audio"] as const;
export type CanvasView = typeof canvasViews[number];
export type CanvasDetection = {
  canvas?: ImportCanvas;
  view?: CanvasView;
  message: string;
  source: "default" | "saved" | "ai";
};

const inputs = {
  text: ["text", "image", "video"],
  image: ["text", "image"],
  video: ["text", "image", "video", "audio"],
  audio: ["text", "image", "audio"],
};

// 预览和写入按同一套端口约束统计，避免确认时显示的连线数多于保存结果。
export function importableEdges(canvas: ImportCanvas) {
  const nodes = new Map(canvas.nodes.map(node => [node.id, node]));
  const pairs = new Set<string>();
  const audioReferences = new Set<string>();
  return canvas.edges.filter(edge => {
    const source = nodes.get(edge?.source);
    const target = nodes.get(edge?.target);
    if (!source || !target || source === target || target.kind === "group" || !inputs[target.kind].includes(source.kind)) return false;
    const pair = JSON.stringify([source.id, target.id]);
    if (pairs.has(pair)) return false;
    // 音频生成节点只允许一份图片或音频参考，文本不限。
    if (target.kind === "audio" && source.kind !== "text") {
      if (audioReferences.has(target.id)) return false;
      audioReferences.add(target.id);
    }
    pairs.add(pair);
    return true;
  });
}
