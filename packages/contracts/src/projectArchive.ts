// 协作名片含本机连接信息和房间令牌，项目备份也不能包含它们。
export function isProjectPresencePath(path: string) {
  return /(?:^|\/)\.toonflowPresence(?:\/|$)/i.test(path);
}

// 单机项目导入时，浏览器打包和服务端解包使用相同的隐私边界。
export function isPrivateProjectPath(path: string) {
  return isProjectPresencePath(path) || /(?:^|\/)(?:\.agent|\.toonflowDirectory)(?:\/|$)/i.test(path);
}

export function isChatAsset(path: string) {
  return /(?:^|\/)assets\/chat(?:Images)?\//i.test(path);
}

export function isCanvasCandidate(path: string, size: number) {
  // ACT: 与项目克隆一致，不为识别画布解析素材或超过 20 MB 的 JSON。
  return size <= 20 * 1024 * 1024 && /\.json$/i.test(path) && !/(?:^|\/)assets\//i.test(path);
}

// 只认节点数据中明确的文件引用，提示词和对话文本不能使附件变成公开素材。
function collectChatAssets(data: unknown, references: Set<string>) {
  const pending = [data];
  while (pending.length) {
    const item = pending.pop();
    if (!item || typeof item !== "object") continue;
    for (const [key, value] of Object.entries(item)) {
      if (value && typeof value === "object") pending.push(value);
      if (typeof value !== "string" || !["url", "path", "textPath", "source"].includes(key)) continue;
      if (/^[\\/]/.test(value) || value.length > 4096) continue;
      const parts = value.split(/[\\/]/);
      if (parts.includes("..")) continue;
      const path = parts.filter(part => part && part !== ".").join("/");
      if (isChatAsset(path)) references.add(path);
    }
  }
}

export function isProjectCanvas(content: Uint8Array, references?: Set<string>): boolean {
  let canvas;
  try {
    canvas = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(content));
  } catch { return false; }
  if (canvas?.toonflowCanvas !== true || !Array.isArray(canvas.nodes) || !Array.isArray(canvas.edges) || !canvas.viewport
    || ![canvas.viewport.x, canvas.viewport.y, canvas.viewport.zoom].every(Number.isFinite) || canvas.viewport.zoom <= 0) return false;
  const nodeIds = new Set<string>();
  for (const node of canvas.nodes) {
    if (!node || typeof node.id !== "string" || !node.id || nodeIds.has(node.id)) return false;
    nodeIds.add(node.id);
  }
  for (const edge of canvas.edges) {
    if (!edge || !nodeIds.has(edge.source) || !nodeIds.has(edge.target)) return false;
  }
  if (references) for (const node of canvas.nodes) collectChatAssets(node.data, references);
  return true;
}
