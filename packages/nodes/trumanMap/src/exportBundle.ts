import { markMessages, t, translate } from "@toonflow/i18n/vue";
// ACT: 勾选式导出：右上角导出面板、外部总Agent的 editorExport 共用一套导出项；画布里按镜分行建节点，独立打开时打成一个 ZIP 下载。

/** 视频的几路画面：color 成片画面，normWire 法线着色加线框，lineArt 线稿，depth 深度。 */
export type CaptureLayer = "color" | "normWire" | "lineArt" | "depth";
/** 导出项：每镜、整场各七样，内容一样（首帧、尾帧、精灵图、分镜视频、NormWire、线稿、深度视频），整场的按成片聚合成一份。layer 是视频取哪一路画面，图片没有。 */
export const exportItemKeys = ["first", "last", "sprite", "clip", "normWire", "lineArt", "depth", "sceneFirst", "sceneLast", "sceneSprite", "sceneClip", "sceneNormWire", "sceneLineArt", "sceneDepth"] as const;
export type ExportItem = (typeof exportItemKeys)[number];
export type ExportPicks = Record<ExportItem, boolean>;
export const exportItemInfo: Record<ExportItem, { name: string; perShot: boolean; layer?: CaptureLayer; title: string }> = markMessages({
  first: { name: "首帧", perShot: true, title: "每镜一张：镜头第一帧的画面" },
  last: { name: "尾帧", perShot: true, title: "每镜一张：镜头最后一帧的画面" },
  sprite: { name: "精灵图", perShot: true, title: "每镜一张宫格图：按设定的每行张数和行数，从这一镜里均匀取帧依次排满" },
  clip: { name: "分镜视频", perShot: true, layer: "color", title: "每镜一段视频，干净画面不带字幕，可直接做视频参考" },
  normWire: { name: "NormWire 视频", perShot: true, layer: "normWire", title: "每镜一段法线着色叠三角线框的视频，看清形体和结构" },
  lineArt: { name: "线稿视频", perShot: true, layer: "lineArt", title: "每镜一段白底黑线的线稿视频，按轮廓和转折勾线" },
  depth: { name: "深度视频", perShot: true, layer: "depth", title: "每镜一段深度视频：越近越白、越远越黑，天空纯黑" },
  sceneFirst: { name: "首帧", perShot: false, title: "所有镜头的首帧拼成一张总览图，每格下写镜号" },
  sceneLast: { name: "尾帧", perShot: false, title: "所有镜头的尾帧拼成一张总览图，每格下写镜号" },
  sceneSprite: { name: "精灵图", perShot: false, title: "整场一张宫格图：按设定的每行张数和行数，从整场均匀取帧依次排满" },
  sceneClip: { name: "分镜视频", perShot: false, layer: "color", title: "整场一段视频，按成片顺序接起所有镜头，不带字幕" },
  sceneNormWire: { name: "NormWire 视频", perShot: false, layer: "normWire", title: "整场一段 NormWire 视频（法线着色叠三角线框）" },
  sceneLineArt: { name: "线稿视频", perShot: false, layer: "lineArt", title: "整场一段线稿视频" },
  sceneDepth: { name: "深度视频", perShot: false, layer: "depth", title: "整场一段深度视频" },
});
export const defaultExportPicks: ExportPicks = { first: true, last: true, sprite: false, clip: true, normWire: false, lineArt: false, depth: false, sceneFirst: false, sceneLast: false, sceneSprite: false, sceneClip: false, sceneNormWire: false, sceneLineArt: false, sceneDepth: false };
/** 精灵图的格子：每行 columns 张、共 rows 行（各 1 到 10）。 */
export type SpriteGrid = { columns: number; rows: number };
export const spriteGridLimit = 10;
export const defaultSpriteGrid: SpriteGrid = { columns: 3, rows: 3 };

/** 导出进度：phase 是正在做的那一步（“第3/12镜”），done/total 是按耗时估的工作量，startedAt 用来估剩余时间。 */
export type ExportProgress = { phase: string; done: number; total: number; startedAt: number };
/** 剩余时间（做了3%以上、过了1.5秒才估，太早估不准）：“约 20 秒”“约 3 分钟”。 */
export function exportEta(progress: ExportProgress, now = performance.now()) {
  const elapsed = (now - progress.startedAt) / 1000, ratio = progress.done / Math.max(1, progress.total);
  if (ratio < 0.03 || elapsed < 1.5 || ratio >= 1) return "";
  const left = elapsed * (1 - ratio) / ratio;
  return left < 5 ? translate("马上就好") : left < 60 ? t`约 ${Math.ceil(left / 5) * 5} 秒` : t`约 ${Math.ceil(left / 60)} 分钟`;
}
export type ExportAsset = { file: File; label: string };
/** 画布上的导出包：左边一列整场的，右边每镜一行（各行同一列是同一样东西，这一镜没有的留空）。 */
export type CanvasExportBundle = { scene: ExportAsset[]; shots: (ExportAsset | undefined)[][] };

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  return table;
})();
function crc32(data: Uint8Array) {
  let c = 0xffffffff;
  for (let index = 0; index < data.length; index++) c = crcTable[(c ^ data[index]!) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * 画布编码成图片（同步）：canvas.toBlob / OffscreenCanvas.convertToBlob 的编码排在浏览器空闲时段，导出时主线程一直忙、或窗口切到后台，
 * 每张都要等约1秒超时才出结果（实测）；toDataURL 当场编码，1920宽的JPEG约20毫秒。
 */
export function encodeCanvas(canvas: HTMLCanvasElement, type = "image/jpeg", quality = 0.85): Blob {
  const url = canvas.toDataURL(type, quality);
  const text = atob(url.slice(url.indexOf(",") + 1));
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index++) bytes[index] = text.charCodeAt(index);
  return new Blob([bytes], { type: url.slice(5, url.indexOf(";")) || type });
}

/** 让出主线程一下：界面能刷新进度、响应停止按钮。用 MessageChannel，不像 setTimeout 在后台标签页里被节流到1秒一次。 */
export function yieldToBrowser() {
  return new Promise<void>(resolve => { const channel = new MessageChannel(); channel.port1.onmessage = () => { channel.port1.close(); resolve(); }; channel.port2.postMessage(null); });
}
/** 按时间片让出：距上次让出超过 budget 毫秒才让，逐帧调用开销很小。 */
export function createYielder(budget = 32) {
  let last = performance.now();
  return async () => { if (performance.now() - last < budget) return; await yieldToBrowser(); last = performance.now(); };
}

/** 最小的 ZIP（只存不压：图片、视频本来就压缩过）。文件名按 UTF-8 标记，Windows 资源管理器、macOS 解出来中文不乱码。每个文件之间让出主线程。 */
export async function createZip(entries: { path: string; file: Blob }[], date = new Date(), onEntry?: () => void): Promise<Blob> {
  const encoder = new TextEncoder();
  const parts: BlobPart[] = [], central: BlobPart[] = [];
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = (Math.max(0, date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  let offset = 0, centralSize = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.path);
    const data = new Uint8Array(await entry.file.arrayBuffer());
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
    local.setUint16(10, time, true); local.setUint16(12, day, true); local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true); local.setUint32(22, data.length, true); local.setUint16(26, name.length, true);
    parts.push(local.buffer, name, data);
    const header = new DataView(new ArrayBuffer(46));
    header.setUint32(0, 0x02014b50, true); header.setUint16(4, 20, true); header.setUint16(6, 20, true); header.setUint16(8, 0x0800, true);
    header.setUint16(12, time, true); header.setUint16(14, day, true); header.setUint32(16, crc, true);
    header.setUint32(20, data.length, true); header.setUint32(24, data.length, true); header.setUint16(28, name.length, true);
    header.setUint32(42, offset, true);
    central.push(header.buffer, name);
    offset += 30 + name.length + data.length;
    centralSize += 46 + name.length;
    onEntry?.();
    await yieldToBrowser();
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: "application/zip" });
}
