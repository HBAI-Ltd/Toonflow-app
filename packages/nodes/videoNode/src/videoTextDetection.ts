import { packLocalTensor, unpackLocalTensor, type LocalModelClient, type LocalModelTensor } from "@toonflow/plugin-server/localModelClient";

export interface PixelRect { x: number; y: number; w: number; h: number }
export interface PercentRect { x: number; y: number; width: number; height: number }
export function pixelRect(width: number, height: number, area: PercentRect): PixelRect {
  const x = Math.min(width - 1, Math.floor(width * area.x / 100)), y = Math.min(height - 1, Math.floor(height * area.y / 100));
  return { x, y, w: Math.max(1, Math.min(width - x, Math.round(width * area.width / 100))),
    h: Math.max(1, Math.min(height - y, Math.round(height * area.height / 100))) };
}

// 按 offset + y * row + x * column 读取的双线性取样，越界坐标贴边。
export function bilinear(data: ArrayLike<number>, offset: number, row: number, column: number, x: number, y: number, w: number, h: number) {
  x = Math.max(0, Math.min(w - 1, x)); y = Math.max(0, Math.min(h - 1, y));
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const a = offset + y0 * row + x0 * column, b = x0 + 1 < w ? column : 0, d = y0 + 1 < h ? row : 0;
  return (data[a]! * (1 - fx) + data[a + b]! * fx) * (1 - fy) + (data[a + d]! * (1 - fx) + data[a + d + b]! * fx) * fy;
}

export function imageTensor(frame: Uint8Array | Uint8ClampedArray, width: number, height: number, rect: PixelRect, w: number, h: number,
  normalize: "imagenet" | "symmetric", channels = 3, paddedWidth = w) {
  const plane = paddedWidth * h, values = new Float32Array(3 * plane);
  const means = [0.485, 0.456, 0.406], deviations = [0.229, 0.224, 0.225];
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) * rect.h / h;
    const sy = rect.y + Math.floor(v);
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) * rect.w / w;
      const sx = rect.x + Math.floor(u);
      for (let c = 0; c < 3; c++) {
        const index = c * plane + y * paddedWidth + x;
        if (normalize === "symmetric") {
          // 识别时把小字行缩放到 48 像素，双线性采样保留细笔画。
          const offset = (rect.y * width + rect.x) * channels + 2 - c;
          values[index] = bilinear(frame, offset, width * channels, channels, u - 0.5, v - 0.5, rect.w, rect.h) / 127.5 - 1;
        } else {
          const bgr = sx < 0 || sx >= width || sy < 0 || sy >= height ? 0 : frame[(sy * width + sx) * channels + 2 - c]! / 255;
          values[index] = (bgr - means[c]!) / deviations[c]!;
        }
      }
    }
  }
  return packLocalTensor("float32", [1, 3, h, paddedWidth], values);
}

export function floats(tensor: LocalModelTensor | undefined) {
  if (tensor?.type !== "float32") throw new Error("模型输出格式无效");
  const bytes = unpackLocalTensor(tensor);
  if (bytes.byteLength !== tensor.dims.reduce((a, b) => a * b, 4)) throw new Error("模型输出数据不完整");
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
}

export async function detectSubtitleLines(frame: Uint8Array | Uint8ClampedArray, width: number, height: number, area: PercentRect,
  run: LocalModelClient["run"], signal: AbortSignal, channels = 3) {
  const rect = pixelRect(width, height, area), ratio = Math.min(2, 960 / Math.max(rect.w, rect.h));
  const w = Math.max(32, Math.round(rect.w * ratio / 32) * 32), h = Math.max(32, Math.round(rect.h * ratio / 32) * 32);
  const { outputs } = await run({ id: "ppOcrV5Det", inputs: { x: imageTensor(frame, width, height, rect, w, h, "imagenet", channels) } }, signal);
  signal.throwIfAborted();
  const tensor = Object.values(outputs)[0], map = floats(tensor);
  if (tensor?.dims.join(",") !== [1, 1, h, w].join(",")) throw new Error("文字检测概率图尺寸无效");
  const stack = new Int32Array(w * h), boxes: PixelRect[] = [];
  for (let i = 0; i < map.length; i++) {
    if (!(map[i]! > 0.3)) continue;
    let count = 0, score = 0, first = 0, last = 1, left = w, top = h, right = 0, bottom = 0;
    stack[0] = i;
    score += map[i]!; map[i] = 0;
    function visit(p: number) { if (map[p]! > 0.3) { score += map[p]!; map[p] = 0; stack[last++] = p; } }
    while (first < last) {
      const p = stack[first++]!, x = p % w, y = Math.floor(p / w); count++;
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
      if (x > 0) visit(p - 1);
      if (x + 1 < w) visit(p + 1);
      if (y > 0) visit(p - w);
      if (y + 1 < h) visit(p + w);
    }
    if (count < 5 || score / count < 0.58 || bottom - top < 2) continue;
    const pad = Math.max(2, Math.round((bottom - top + 1) * 0.52));
    const x = Math.max(0, Math.floor((left - pad) * rect.w / w)), y = Math.max(0, Math.floor((top - pad) * rect.h / h));
    boxes.push({ x: rect.x + x, y: rect.y + y, w: Math.min(rect.w, Math.ceil((right + pad + 1) * rect.w / w)) - x,
      h: Math.min(rect.h, Math.ceil((bottom + pad + 1) * rect.h / h)) - y });
  }
  return boxes.sort((a, b) => a.y - b.y || a.x - b.x);
}
