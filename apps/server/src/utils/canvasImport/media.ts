import { importableEdges } from "@toonflow/contracts/canvasImport";
import { detectMimeType } from "@/utils/media/priceReference";
import { downloadPublicFile } from "@/utils/workspace/download";
import { convertPromptReferences } from "./generationPrompt";
import type { SourceCanvas, SourceNode } from "./types";

export type Media = { url: string; kind: SourceNode["kind"] };

type AllowedMedia = string[] | ReadonlySet<string>;

function mediaUrl(allowed: AllowedMedia, value: string) {
  let url: URL;
  try { url = new URL(value); } catch { return; }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return;
  if (Array.isArray(allowed) ? allowed.some(host => url.hostname === host || url.hostname.endsWith("." + host)) : allowed.has(url.href)) return url.href;
}

export function prepareCanvas(allowed: AllowedMedia, canvas: SourceCanvas) {
  const assets = new Map<string, Media>();
  const warnings = new Set(canvas.warnings);
  if (canvas.confirmedEmpty && !canvas.nodes.length && !canvas.edges.length) return { canvas, assets };
  const ids = new Set<string>();
  let missing = 0;
  let unpositioned = 0;
  for (const [index, node] of canvas.nodes.entries()) {
    if (!node.id || ids.has(node.id)) throw Object.assign(new Error("画布节点编号缺失或重复，请刷新页面后再试"), { status: 422 });
    ids.add(node.id);
    if (!Number.isFinite(node.x) || !Number.isFinite(node.y)) {
      if (!Number.isFinite(node.x)) node.x = index % 5 * 440;
      if (!Number.isFinite(node.y)) node.y = Math.floor(index / 5) * 400;
      unpositioned++;
    }
    if (!node.width || !Number.isFinite(node.width) || node.width < 0) delete node.width;
    if (!node.height || !Number.isFinite(node.height) || node.height < 0) delete node.height;
    const sources = [node.asset, ...(node.history ?? [])];
    delete node.asset;
    delete node.history;
    if (node.kind === "group" || node.kind === "text") continue;
    const urls = new Set<string>();
    const history: string[] = [];
    for (const [version, source] of sources.entries()) {
      if (!source) continue;
      const url = mediaUrl(allowed, source);
      if (!url) {
        warnings.add("部分素材尚未加载或来源不受支持，已跳过。");
        continue;
      }
      if (urls.has(url)) continue;
      urls.add(url);
      const id = crypto.randomUUID();
      assets.set(id, { kind: node.kind, url });
      if (version === 0) node.asset = id;
      else history.push(id);
    }
    if (history.length) node.history = history;
    if (!urls.size && (!node.generator || sources.some(Boolean))) missing++;
  }
  if (unpositioned) warnings.add(`${unpositioned} 个节点缺少完整位置，仅对缺失的坐标按顺序排列。`);
  const edges = importableEdges(canvas);
  convertPromptReferences(canvas, edges, warnings);
  if (edges.length < canvas.edges.length) warnings.add(`${canvas.edges.length - edges.length} 条重复、缺少端点或端口不兼容的连线将跳过。`);
  canvas.edges = edges;
  if (missing) warnings.add(missing + " 个节点没有可下载的素材，将保留节点和可用提示词。");
  if (!assets.size && !canvas.nodes.some(n => n.kind !== "group" && (n.generator || n.prompt?.trim() || n.kind === "text" && n.text?.trim()))) {
    if (!edges.length) {
      throw Object.assign(new Error("尚未读到可用素材或文字，请确认访问权限并等待画布加载完成"), { status: 422 });
    }
    warnings.add("只检测到画布结构。继续导入将保留节点和连线，不包含正文、提示词或素材。");
  }
  canvas.warnings = [...warnings];
  return { canvas, assets };
}

export async function downloadMedia(asset: Media, signal: AbortSignal) {
  const bytes = await downloadPublicFile(asset.url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
    httpsOnly: true, maxBytes: 100 * 1024 * 1024, label: "画布素材",
  });
  const mimeType = detectMimeType(bytes, "");
  if (!mimeType.startsWith(asset.kind + "/")) throw Object.assign(new Error("素材格式与节点不符或链接已失效"), { status: 422 });
  return { bytes, mimeType };
}
