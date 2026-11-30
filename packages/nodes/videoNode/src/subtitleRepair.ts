import { packLocalTensor, unpackLocalTensor, type LocalModelClient } from "@toonflow/plugin-server/localModelClient";
import { detectSubtitleLines, pixelRect, type PercentRect, type PixelRect } from "./videoTextDetection";

// 判断文字是否静止时，向前或向后各看半秒内的帧。
export function subtitleReach(frameRate: number) {
  return Math.max(3, Math.round(frameRate / 2));
}

// 预览：frames 是以第 index 帧为中心、前后各 reach 帧的画面；找不到文字时返回原缓冲区。
// 相邻帧只在判断文字是否连续出现时按需检测。
export async function restoreSubtitleWindow(frames: Uint8Array[], index: number, width: number, height: number, area: PercentRect,
  frameRate: number, run: LocalModelClient["run"], signal: AbortSignal) {
  const found = new Map<number, Promise<PixelRect[]>>();
  const linesAt = (k: number) => {
    let lines = found.get(k);
    if (!lines) found.set(k, lines = textLines(frames[k]!, width, height, area, run, signal));
    return lines;
  };
  const lines = await persistentLines(await linesAt(index), index, frames.length, frameRate, linesAt);
  if (!lines.length) return frames[index]!;
  return repairLines(frames, index, lines, width, height, pixelRect(width, height, area), subtitleReach(frameRate), run, signal);
}

// 整段处理：判断静止需要后续帧，画面延后 reach 帧输出，最后用 flush 取回剩余帧。
// ACT: 窗口内保留完整帧，内存约为 2 * reach + 1 帧（1080p 30fps 约 190MB，4K 约 780MB）；以后可只保留已输出帧的选区部分。
export function createSubtitleRestorer(width: number, height: number, area: PercentRect, frameRate: number, run: LocalModelClient["run"], signal: AbortSignal) {
  const region = pixelRect(width, height, area), reach = subtitleReach(frameRate), frames: Uint8Array[] = [], found: PixelRect[][] = [];
  let first = 0, next = 0, repaired = false;
  async function restore() {
    const index = next++ - first;
    const lines = await persistentLines(found[index]!, index, frames.length, frameRate, async k => found[k]!);
    if (!lines.length) return frames[index]!;
    repaired = true;
    return repairLines(frames, index, lines, width, height, region, reach, run, signal);
  }
  return {
    get repaired() { return repaired; },
    async push(frame: Uint8Array) {
      frames.push(frame);
      found.push(await textLines(frame, width, height, area, run, signal));
      const ready: Uint8Array[] = [];
      while (next + reach < first + frames.length) ready.push(await restore());
      for (; first < next - reach; first++) { frames.shift(); found.shift(); }
      return ready;
    },
    async flush() {
      const ready: Uint8Array[] = [];
      while (next < first + frames.length) ready.push(await restore());
      return ready;
    },
  };
}

// 检测到的文字行，按行高外扩以盖住描边、阴影和压缩噪点，并限制在选区内。
async function textLines(frame: Uint8Array, width: number, height: number, area: PercentRect, run: LocalModelClient["run"], signal: AbortSignal) {
  const region = pixelRect(width, height, area);
  return (await detectSubtitleLines(frame, width, height, area, run, signal)).map(line => {
    const margin = Math.max(4, Math.round(line.h * 0.2));
    const x = Math.max(region.x, line.x - margin), y = Math.max(region.y, line.y - margin);
    return { x, y, w: Math.min(region.x + region.w, line.x + line.w + margin) - x, h: Math.min(region.y + region.h, line.y + line.h + margin) - y };
  });
}

// 烧录字幕会在同一位置连续出现，误检（花纹、斑点被认成文字）通常只闪现一两帧。
// 一行与相邻帧的检测框重叠过半才算连续出现，向前向后累计不足 0.2 秒的视为误检，不修补。
// ACT: 0.2 秒按实测选定：误检多为孤立单帧，真字幕连续数十帧。始终被误检的静止花纹仍会被当作文字擦除。
async function persistentLines(lines: PixelRect[], index: number, count: number, frameRate: number, linesAt: (k: number) => Promise<PixelRect[]>) {
  const needed = Math.max(3, Math.round(frameRate / 5)), kept: PixelRect[] = [];
  for (const line of lines) {
    let length = 1;
    for (const step of [-1, 1]) {
      for (let k = index + step; k >= 0 && k < count && length < needed && overlaps(line, await linesAt(k)); k += step) length++;
    }
    if (length >= needed) kept.push(line);
  }
  return kept;
}

function overlaps(line: PixelRect, others: PixelRect[]) {
  let shared = 0;
  for (const other of others) {
    shared += Math.max(0, Math.min(line.x + line.w, other.x + other.w) - Math.max(line.x, other.x))
      * Math.max(0, Math.min(line.y + line.h, other.y + other.h) - Math.max(line.y, other.y));
  }
  return shared * 2 >= line.w * line.h;
}

function repairLines(frames: Uint8Array[], index: number, lines: PixelRect[], width: number, height: number, region: PixelRect, reach: number,
  run: LocalModelClient["run"], signal: AbortSignal) {
  const box = new Uint8Array(region.w * region.h);
  for (const line of lines) {
    for (let y = line.y; y < line.y + line.h; y++) {
      const offset = (y - region.y) * region.w + line.x - region.x;
      box.fill(255, offset, offset + line.w);
    }
  }
  return inpaintMask(frames[index]!, width, height, region, stillTextMask(frames, index, box, width, region, reach), run, signal);
}

// 第 p 个字节起的像素在某段包含 index 帧、长 reach + 1 帧的窗口内各通道标准差都不超过 2。
// 窗口可在当前帧前后滑动，短句中段、刚出现或即将消失的字幕都能找到完整落在句内的一段。
// sums 是调用方提供的缓冲区，按帧存放三个通道值及其平方的前缀和。
function isStill(frames: ArrayLike<Uint8Array>, index: number, p: number, reach: number, sums: Float64Array) {
  const from = Math.max(0, index - reach), to = Math.min(frames.length - 1, index + reach), length = Math.min(reach, to - from) + 1;
  if (length < 3) return false;
  sums.fill(0, 0, 6);
  for (let s = from; s <= to; s++) {
    const k = (s - from + 1) * 6;
    for (let c = 0; c < 3; c++) {
      const v = frames[s]![p + c]!;
      sums[k + c] = sums[k + c - 6]! + v;
      sums[k + c + 3] = sums[k + c - 3]! + v * v;
    }
  }
  for (let start = Math.max(from, index - length + 1); start <= Math.min(index, to - length + 1); start++) {
    const a = (start - from) * 6, b = a + length * 6;
    let still = true;
    for (let c = 0; c < 3 && still; c++) {
      const mean = (sums[b + c]! - sums[a + c]!) / length;
      still = (sums[b + c + 3]! - sums[a + c + 3]!) / length - mean * mean <= 4;
    }
    if (still) return true;
  }
  return false;
}

// 烧录字幕在一句台词期间静止，AI 视频的背景持续变化：框内只修补半秒内几乎不变的像素（字心、描边、阴影），
// 字间和笔画间的真实背景原样保留，模型只补细缝。
// ACT: 标准差 2、半秒窗口、外扩 3 像素按合成字幕与用户近景素材实测选定。背景几乎不动的近景里静止像素接近整框，
// 效果退化为整框重画；静止像素不足一成（如滚动字幕）时也退回整框。淡入淡出期间文字本身在变，可能留下淡影。
// 以后可按检测框的起止时间拉长窗口以区分慢动作背景，或换笔画分割模型。
function stillTextMask(frames: ArrayLike<Uint8Array>, index: number, box: Uint8Array, width: number, region: PixelRect, reach: number) {
  const still = new Uint8Array(box.length), sums = new Float64Array((2 * reach + 2) * 6);
  let boxed = 0, count = 0;
  for (let i = 0; i < box.length; i++) {
    if (!box[i]) continue;
    boxed++;
    const p = ((region.y + Math.floor(i / region.w)) * width + region.x + i % region.w) * 3;
    if (isStill(frames, index, p, reach, sums)) { still[i] = 1; count++; }
  }
  if (count * 10 < boxed) return box;
  // 外扩 3 像素盖住抗锯齿边缘（2 像素时文字压在运动边缘处会留下灰点），但不超出检测框。
  const mask = new Uint8Array(box.length), radius = 3;
  for (let i = 0; i < box.length; i++) {
    if (!still[i]) continue;
    const x = i % region.w, y = Math.floor(i / region.w);
    for (let dy = Math.max(-radius, -y); dy <= Math.min(radius, region.h - 1 - y); dy++) {
      for (let dx = Math.max(-radius, -x); dx <= Math.min(radius, region.w - 1 - x); dx++) {
        const j = (y + dy) * region.w + x + dx;
        if (box[j]) mask[j] = 255;
      }
    }
  }
  return mask;
}

async function inpaintMask(frame: Uint8Array, width: number, height: number, region: PixelRect, mask: Uint8Array,
  run: LocalModelClient["run"], signal: AbortSignal) {
  let left = width, top = height, right = 0, bottom = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const x = region.x + i % region.w, y = region.y + Math.floor(i / region.w);
    left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
  }
  const result = new Uint8Array(frame);
  // MI-GAN 会把裁块拉伸成 512 正方形，扁长裁块会被纵向放大而修出乱纹。
  // 因此每块都取居中的正方形画面，只写回中间一半；所有块都从同一张原帧取样。
  const side = Math.min(width, height, Math.max(512, bottom - top + 256)), tileSize = Math.max(1, side >> 1);
  for (let y = top; y < bottom; y += tileSize) {
    for (let x = left; x < right; x += tileSize) {
      signal.throwIfAborted();
      const tile = { x, y, w: Math.min(tileSize, right - x), h: Math.min(tileSize, bottom - y) };
      const crop = { x: Math.max(0, Math.min(width - side, x + (tile.w - side >> 1))),
        y: Math.max(0, Math.min(height - side, y + (tile.h - side >> 1))), w: side, h: side };
      await repairTile(frame, result, width, tile, crop, mask, region, run, signal);
    }
  }
  return result;
}

async function repairTile(frame: Uint8Array, result: Uint8Array, width: number, tile: PixelRect, crop: PixelRect,
  mask: Uint8Array, region: PixelRect, run: LocalModelClient["run"], signal: AbortSignal) {
  const size = crop.w * crop.h, keep = new Uint8Array(size).fill(255);
  let hasStrokes = false;
  for (let y = Math.max(region.y, crop.y); y < Math.min(region.y + region.h, crop.y + crop.h); y++) {
    for (let x = Math.max(region.x, crop.x); x < Math.min(region.x + region.w, crop.x + crop.w); x++) {
      if (!mask[(y - region.y) * region.w + x - region.x]) continue;
      keep[(y - crop.y) * crop.w + x - crop.x] = 0;
      if (x >= tile.x && x < tile.x + tile.w && y >= tile.y && y < tile.y + tile.h) hasStrokes = true;
    }
  }
  if (!hasStrokes) return;
  const image = new Uint8Array(size * 3);
  for (let y = 0; y < crop.h; y++) {
    let source = ((crop.y + y) * width + crop.x) * 3;
    for (let x = 0; x < crop.w; x++) {
      const i = y * crop.w + x;
      image[i] = frame[source++]!;
      image[size + i] = frame[source++]!;
      image[2 * size + i] = frame[source++]!;
    }
  }
  const dims = [1, 3, crop.h, crop.w];
  const { outputs } = await run({ id: "migan", inputs: {
    image: packLocalTensor("uint8", dims, image), mask: packLocalTensor("uint8", [1, 1, crop.h, crop.w], keep),
  }, outputs: ["result"] }, signal);
  signal.throwIfAborted();
  const tensor = outputs.result;
  if (tensor?.type !== "uint8" || tensor.dims.join(",") !== dims.join(",")) throw new Error("模型输出尺寸或格式与图片不符");
  const pixels = unpackLocalTensor(tensor);
  if (pixels.length !== image.length) throw new Error("模型输出数据不完整");
  for (let y = tile.y; y < tile.y + tile.h; y++) {
    for (let x = tile.x; x < tile.x + tile.w; x++) {
      if (!mask[(y - region.y) * region.w + x - region.x]) continue;
      const i = (y - crop.y) * crop.w + x - crop.x, target = (y * width + x) * 3;
      for (let c = 0; c < 3; c++) result[target + c] = pixels[c * size + i]!;
    }
  }
}
