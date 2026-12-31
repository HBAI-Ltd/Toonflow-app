import type { Dimensions, GraphNode, Rect, XYPosition } from "@vue-flow/core";
import { createMediaPreview } from "@toonflow/node-shared/mediaPreview";
import { actualPlatform } from "@/lib/platform";
import type useWorkspaceFiles from "@/lib/workspaceFiles";

type SelectedImage = { node: GraphNode; label: string; url: string; mimeType: string };
export type MergeRequest = ReturnType<typeof createMergeRequest>;
export type MergeImage = Rect & { id: string; label: string; source: HTMLImageElement };

export function createMergeRequest(mode: "current" | "custom", images: SelectedImage[], bounds: Rect, directory: string, signal: AbortSignal) {
  // 打开弹窗时固定项目、文件和画布坐标。骨架的媒体区两侧各有 1px 边框和 8px 内距，从底边反推图顶，避开可变的标题高度。
  const sources = images.map(({ node, label, url, mimeType }) => ({
    id: node.id, label, url, mimeType,
    x: node.computedPosition.x + 9,
    bottom: node.computedPosition.y + node.dimensions.height - 9,
    width: node.dimensions.width - 18,
    z: node.computedPosition.z,
  })).sort((a, b) => a.z - b.z);
  return { mode, sources, directory, signal, position: { x: bounds.x, y: bounds.y + bounds.height + 64 } };
}

// 图片合并和素材引用沿用媒体节点的默认宽高。
export function imageNodeSize(size: Dimensions) {
  const ratio = size.width / size.height;
  const width = Math.max(160, 240 * ratio + 18);
  const height = (width - 18) / ratio + 50;
  return { width, height };
}

export function resultPosition(origin: XYPosition, size: Dimensions, nodes: GraphNode[]) {
  return freeColumnPosition(origin, imageNodeSize(size), nodes);
}

export function freeColumnPosition(origin: XYPosition, { width, height }: Dimensions, nodes: GraphNode[], excludeId?: string) {
  const position = { ...origin };
  const column = nodes.filter(node => node.id !== excludeId && !node.hidden && node.computedPosition.x < origin.x + width
    && node.computedPosition.x + (node.dimensions.width || 360) > origin.x);
  for (const node of column.sort((a, b) => a.computedPosition.y - b.computedPosition.y)) {
    const bottom = node.computedPosition.y + (node.dimensions.height || 300);
    if (node.computedPosition.y >= position.y + height) break;
    if (bottom > position.y) position.y = bottom + 64;
  }
  return position;
}

export async function loadMergeImages(request: MergeRequest, files: ReturnType<typeof useWorkspaceFiles>, signal: AbortSignal) {
  const images: MergeImage[] = [];
  for (const item of request.sources) {
    signal.throwIfAborted();
    if (![item.x, item.bottom, item.width].every(Number.isFinite) || item.width <= 0) throw new Error("图片节点尺寸无效，请等待显示后重试");
    const bytes = await files.read(item.url);
    signal.throwIfAborted();
    const source = new Image();
    let url = URL.createObjectURL(new Blob([bytes], { type: item.mimeType }));
    signal.addEventListener("abort", () => {
      source.removeAttribute("src");
      URL.revokeObjectURL(url);
    }, { once: true });
    source.src = url;
    try {
      await source.decode();
    } catch {
      signal.throwIfAborted();
      if (!/\.(heic|heif|avif)$/i.test(item.url) && !/^image\/(heic|heif|avif)/i.test(item.mimeType)) {
        throw new Error(`无法读取“${item.label}”的图片`);
      }
      const preview = await createMediaPreview(url, "image", signal);
      signal.throwIfAborted();
      URL.revokeObjectURL(url);
      source.src = url = URL.createObjectURL(preview);
      await source.decode();
    }
    signal.throwIfAborted();
    if (!source.naturalWidth || !source.naturalHeight) throw new Error(`“${item.label}”的图片尺寸无效`);
    const height = item.width * source.naturalHeight / source.naturalWidth;
    images.push({ id: item.id, label: item.label, source, x: item.x, y: item.bottom - height, width: item.width, height });
  }
  // 固定初始像素密度，排版和间距都使用成图像素。之后调整单张图片大小不改变其他图片的分辨率。
  const density = Math.max(...images.map(image => image.source.naturalWidth / image.width));
  const { x, y } = imageBounds(images);
  for (const image of images) {
    image.x = (image.x - x) * density;
    image.y = (image.y - y) * density;
    image.width *= density;
    image.height *= density;
  }
  return images;
}

export function imageBounds(images: MergeImage[]): Rect {
  const x = Math.min(...images.map(image => image.x));
  const y = Math.min(...images.map(image => image.y));
  return {
    x, y,
    width: Math.max(...images.map(image => image.x + image.width)) - x,
    height: Math.max(...images.map(image => image.y + image.height)) - y,
  };
}

export function outputSize(bounds: Rect) {
  // ACT: 超出单张画布预算时整体等比缩小。更大成图需要分块编码。
  const pixels = actualPlatform.isMobile ? 16_000_000 : 48_000_000;
  const scale = Math.min(
    1,
    16384 / Math.max(bounds.width, bounds.height),
    Math.sqrt(pixels / (bounds.width * bounds.height)),
  );
  return { width: Math.max(1, Math.round(bounds.width * scale)), height: Math.max(1, Math.round(bounds.height * scale)) };
}

export async function renderMerge(images: MergeImage[], bounds: Rect, background: string) {
  const { width, height } = outputSize(bounds);
  if (!Number.isFinite(width) || !Number.isFinite(height)) throw new Error("请调整图片间距后重试");
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法创建图片画布，请减少图片数量后重试");
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
    context.imageSmoothingQuality = "high";
    const left = (x: number) => Math.round((x - bounds.x) * width / bounds.width);
    const top = (y: number) => Math.round((y - bounds.y) * height / bounds.height);
    // 共用边界取整，紧贴的两张图之间不留半透明细缝。
    for (const image of images) {
      const x = left(image.x);
      const y = top(image.y);
      const w = left(image.x + image.width) - x;
      const h = top(image.y + image.height) - y;
      if (w < 1 || h < 1) throw new Error("图片间距过大，请将图片移近后重试");
      context.drawImage(image.source, x, y, w, h);
    }
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value =>
      value ? resolve(value) : reject(new Error("图片编码失败，请减少图片数量后重试")), "image/png"));
    if (!blob.size || blob.size > 100 * 1024 * 1024) throw new Error("合并后的图片不能为空或超过 100 MB");
    return new File([blob], "merged.png", { type: "image/png" });
  } finally {
    canvas.width = canvas.height = 0;
  }
}
