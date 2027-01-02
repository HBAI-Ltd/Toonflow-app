import type { ExampleRole } from "./exampleRoles";

export const galleryCacheTtlMs = 7 * 24 * 60 * 60 * 1000;

export interface GalleryCacheStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  readonly length?: number;
  key?(index: number): string | null;
}

export interface GalleryCacheEntry {
  dataUrl: string;
  createdAt: number;
}

export interface RoleGalleryLongImage {
  dataUrl: string;
  blob: Blob;
  fromCache: boolean;
}

export function galleryCacheKey(roleKey: string) {
  return `toonflow:roleGalleryLongImage:${roleKey}`;
}

export function isGalleryCacheFresh(createdAt: number, now = Date.now()) {
  const age = now - createdAt;
  return Number.isFinite(createdAt) && age >= 0 && age < galleryCacheTtlMs;
}

export function readGalleryCache(storage: GalleryCacheStorage, key: string, now = Date.now()) {
  try {
    const raw = storage.getItem(key);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Partial<GalleryCacheEntry>;
    if (typeof parsed.dataUrl !== "string" || typeof parsed.createdAt !== "number" || !isGalleryCacheFresh(parsed.createdAt, now)) {
      storage.removeItem(key);
      return undefined;
    }
    return parsed.dataUrl;
  } catch {
    try { storage.removeItem(key); } catch { /* 忽略清理失败 */ }
    return undefined;
  }
}

export function writeGalleryCache(storage: GalleryCacheStorage, key: string, dataUrl: string, now = Date.now()) {
  try {
    storage.setItem(key, JSON.stringify({ dataUrl, createdAt: now } satisfies GalleryCacheEntry));
  } catch {
    // 长图超出浏览器存储配额时仍返回生成结果，不阻断导出。
  }
}

export function clearExpiredGalleryCache(storage: GalleryCacheStorage, now = Date.now()) {
  if (typeof storage.length !== "number" || typeof storage.key !== "function") return;
  const expiredKeys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (!key?.startsWith("toonflow:roleGalleryLongImage:")) continue;
    const raw = storage.getItem(key);
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as Partial<GalleryCacheEntry>;
      if (typeof parsed.createdAt !== "number" || !isGalleryCacheFresh(parsed.createdAt, now)) expiredKeys.push(key);
    } catch {
      expiredKeys.push(key);
    }
  }
  for (const key of expiredKeys) storage.removeItem(key);
}

function getLocalStorage() {
  try {
    return typeof window !== "undefined" ? window.localStorage : undefined;
  } catch {
    return undefined;
  }
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("图片加载失败"));
    image.src = src;
  });
}

function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawContain(ctx: CanvasRenderingContext2D, image: HTMLImageElement, x: number, y: number, width: number, height: number) {
  const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight);
  const drawWidth = image.naturalWidth * scale;
  const drawHeight = image.naturalHeight * scale;
  ctx.drawImage(image, x + (width - drawWidth) / 2, y + (height - drawHeight) / 2, drawWidth, drawHeight);
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number) {
  const lines: string[] = [];
  let current = "";
  for (const char of text) {
    if (ctx.measureText(current + char).width > maxWidth && current) {
      lines.push(current);
      current = char;
    } else {
      current += char;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function dataUrlToBlob(dataUrl: string) {
  const [header, content] = dataUrl.split(",");
  const mime = /data:([^;]+)/.exec(header)?.[1] ?? "image/png";
  const binary = atob(content ?? "");
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: mime });
}

function safeFileName(value: string) {
  return value.replace(/[\\/:*?"<>|]/g, "_").trim() || "角色";
}

async function drawRoleGalleryLongImage(role: ExampleRole) {
  const width = 1080;
  const padding = 56;
  const contentWidth = width - padding * 2;
  const mainHeight = 620;
  const threeHeight = 620;
  const expressionColumns = 3;
  const expressionRows = Math.max(1, Math.ceil(role.expressions.length / expressionColumns));
  const expressionCellHeight = 250;
  const expressionGap = 16;
  const expressionAreaHeight = expressionRows * expressionCellHeight + (expressionRows - 1) * expressionGap;
  const headerHeight = 220;
  const sectionTitleHeight = 52;
  const footerHeight = 72;
  const height = padding + headerHeight + sectionTitleHeight + mainHeight + 28 + sectionTitleHeight + threeHeight + 28 + sectionTitleHeight + expressionAreaHeight + 24 + footerHeight + padding;

  const images = await Promise.all([
    loadImage(role.image),
    loadImage(role.threeView),
    ...role.expressions.map(expression => loadImage(expression.image)),
  ]);
  const [portrait, threeView, ...expressionImages] = images;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const rawContext = canvas.getContext("2d");
  if (!rawContext) throw new Error("当前浏览器无法创建画布");
  const context: CanvasRenderingContext2D = rawContext;

  const background = context.createLinearGradient(0, 0, width, height);
  background.addColorStop(0, "#0f172a");
  background.addColorStop(1, "#1e293b");
  context.fillStyle = background;
  context.fillRect(0, 0, width, height);

  let cursorY = padding;
  context.fillStyle = "#ffffff";
  context.font = "700 54px 'Microsoft YaHei', 'PingFang SC', sans-serif";
  context.fillText(role.name, padding, cursorY + 54);
  context.fillStyle = "#93c5fd";
  context.font = "24px 'Microsoft YaHei', 'PingFang SC', sans-serif";
  context.fillText(`${role.genre} · ${role.style} · 角色设定长图`, padding, cursorY + 96);
  context.fillStyle = "#cbd5e1";
  context.font = "22px 'Microsoft YaHei', 'PingFang SC', sans-serif";
  const appearanceLines = wrapText(context, role.appearance, contentWidth).slice(0, 2);
  appearanceLines.forEach((line, index) => context.fillText(line, padding, cursorY + 140 + index * 32));
  cursorY += headerHeight;

  function drawSection(title: string, drawContent: (cardY: number, cardHeight: number) => void, cardHeight: number) {
    context.fillStyle = "#f8fafc";
    context.font = "600 26px 'Microsoft YaHei', 'PingFang SC', sans-serif";
    context.fillText(title, padding, cursorY + 34);
    cursorY += sectionTitleHeight;
    context.fillStyle = "rgba(30, 41, 59, 0.86)";
    drawRoundedRect(context, padding, cursorY, contentWidth, cardHeight, 20);
    context.fill();
    drawContent(cursorY, cardHeight);
    cursorY += cardHeight + 28;
  }

  drawSection("立绘", (cardY, cardHeight) => {
    drawContain(context, portrait, padding + 24, cardY + 20, contentWidth - 48, cardHeight - 40);
  }, mainHeight);

  drawSection("三视图", (cardY, cardHeight) => {
    drawContain(context, threeView, padding + 24, cardY + 20, contentWidth - 48, cardHeight - 40);
  }, threeHeight);

  context.fillStyle = "#f8fafc";
  context.font = "600 26px 'Microsoft YaHei', 'PingFang SC', sans-serif";
  context.fillText(`${role.expressions.length} 张表情画廊`, padding, cursorY + 34);
  cursorY += sectionTitleHeight;

  const cellWidth = (contentWidth - expressionGap * (expressionColumns - 1)) / expressionColumns;
  role.expressions.forEach((expression, index) => {
    const column = index % expressionColumns;
    const row = Math.floor(index / expressionColumns);
    const cellX = padding + column * (cellWidth + expressionGap);
    const cellY = cursorY + row * (expressionCellHeight + expressionGap);
    context.fillStyle = "rgba(30, 41, 59, 0.86)";
    drawRoundedRect(context, cellX, cellY, cellWidth, expressionCellHeight, 16);
    context.fill();
    const image = expressionImages[index];
    if (image) drawContain(context, image, cellX + 12, cellY + 12, cellWidth - 24, expressionCellHeight - 52);
    context.fillStyle = "#cbd5e1";
    context.font = "18px 'Microsoft YaHei', 'PingFang SC', sans-serif";
    context.fillText(`${index + 1}. ${expression.label}`, cellX + 14, cellY + expressionCellHeight - 16);
  });
  cursorY += expressionAreaHeight + 24;

  context.fillStyle = "#94a3b8";
  context.font = "18px 'Microsoft YaHei', 'PingFang SC', sans-serif";
  context.fillText("由 Toonflow 角色资产生成 · 示例素材 · 长图本地缓存 7 天", padding, cursorY + 28);

  const dataUrl = canvas.toDataURL("image/png");
  return { dataUrl, blob: dataUrlToBlob(dataUrl) };
}

export async function buildRoleGalleryLongImage(role: ExampleRole): Promise<RoleGalleryLongImage> {
  const storage = getLocalStorage();
  const key = galleryCacheKey(role.key);
  if (storage) {
    const cached = readGalleryCache(storage, key);
    if (cached) return { dataUrl: cached, blob: dataUrlToBlob(cached), fromCache: true };
  }
  const result = await drawRoleGalleryLongImage(role);
  if (storage) {
    clearExpiredGalleryCache(storage);
    writeGalleryCache(storage, key, result.dataUrl);
  }
  return { ...result, fromCache: false };
}

function triggerDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadRoleGalleryLongImage(role: ExampleRole) {
  const result = await buildRoleGalleryLongImage(role);
  triggerDownload(result.blob, `${safeFileName(role.name)}-设定长图.png`);
  return result;
}

export async function shareRoleGalleryLongImage(role: ExampleRole): Promise<"shared" | "copied" | "downloaded" | "cancelled"> {
  const result = await buildRoleGalleryLongImage(role);
  const fileName = `${safeFileName(role.name)}-设定长图.png`;
  const shareText = `角色设定：${role.name}（${role.genre} · ${role.style}）\n${role.appearance}\n${role.personality}`;
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      const file = typeof File === "function" ? new File([result.blob], fileName, { type: "image/png" }) : undefined;
      if (file && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
        await navigator.share({ title: `${role.name} · 角色设定长图`, text: shareText, files: [file] });
      } else {
        await navigator.share({ title: `${role.name} · 角色设定长图`, text: shareText });
      }
      return "shared";
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return "cancelled";
    }
  }
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(shareText);
      return "copied";
    } catch {
      // 剪贴板不可用时回退为下载长图。
    }
  }
  triggerDownload(result.blob, fileName);
  return "downloaded";
}
