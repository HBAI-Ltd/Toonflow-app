export function subtitleFileName(path: string) {
  const ext = path.match(/\.(srt|vtt|ass|ssa)$/i)?.[1]?.toLowerCase();
  if (!ext) throw new Error("请选择 SRT、VTT、ASS 或 SSA 字幕");
  return `captions.${ext}`;
}

export function overlayPosition(key: string, positionX: number, positionY: number) {
  if (key === "custom") return `(W-w)*${positionX}/100:(H-h)*${positionY}/100`;
  const x = "min(16,max(0,(W-w)/2))", y = "min(16,max(0,(H-h)/2))";
  if (key === "center") return "(W-w)/2:(H-h)/2";
  return `'${key.endsWith("Right") ? `W-w-${x}` : x}':'${key.startsWith("bottom") ? `H-h-${y}` : y}'`;
}

export function layerOffset(key: string, width: number, height: number, w: number, h: number, positionX: number, positionY: number) {
  if (key === "custom") return { x: (width - w) * positionX / 100, y: (height - h) * positionY / 100 };
  const dx = (width - w) / 2, dy = (height - h) / 2;
  const padX = Math.max(0, Math.min(16, dx)), padY = Math.max(0, Math.min(16, dy));
  return key === "center" ? { x: dx, y: dy } : { x: key.endsWith("Right") ? width - w - padX : padX, y: key.startsWith("bottom") ? height - h - padY : padY };
}
