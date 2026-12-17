import { packLocalTensor, type LocalModelClient } from "@toonflow/plugin-server/localModelClient";
import { floats, type PercentRect, type PixelRect } from "./videoTextDetection";
import { createBoxTracker } from "./videoTracking";
import { createSubjectMasker } from "./videoSubject";

type Run = LocalModelClient["run"];
// rect 内的修补范围：hole 是要盖住的像素，alpha 是向外羽化的覆盖强度，ring 是紧贴 hole 外侧、用来校色的背景。
interface FillArea { rect: PixelRect; hole: Uint8Array; alpha: Float32Array; ring: Uint8Array; bounds: PixelRect }
// 关键帧修补好的画面：clean 是 rect 内去掉物体后的 RGB，luma 和 excluded 用来把后续帧的背景对齐到这一帧。
// 修补范围移出 inner 时重建关键帧，此时物体仍在 rect 内，新关键帧能完整沿用这一帧的画面。
interface Keyframe { rect: PixelRect; inner: PixelRect; clean: Uint8Array; luma: Uint8Array; excluded: Uint8Array }
type Shift = { x: number; y: number };

const luma = (data: ArrayLike<number>, i: number) => (data[i]! * 77 + data[i + 1]! * 150 + data[i + 2]! * 29) >> 8;

function clampRect(width: number, height: number, x: number, y: number, w: number, h: number): PixelRect {
  const left = Math.max(0, Math.min(width - 1, Math.floor(x))), top = Math.max(0, Math.min(height - 1, Math.floor(y)));
  return { x: left, y: top, w: Math.max(1, Math.min(width, Math.ceil(x + w)) - left), h: Math.max(1, Math.min(height, Math.ceil(y + h)) - top) };
}

// 可分离方框求和，窗口超出区域的部分不计。
function boxSum(values: Float32Array, w: number, h: number, r: number) {
  const rows = new Float32Array(values.length), result = new Float32Array(values.length), line = new Float32Array(Math.max(w, h) + 1);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) line[x + 1] = line[x]! + values[y * w + x]!;
    for (let x = 0; x < w; x++) rows[y * w + x] = line[Math.min(w, x + r + 1)]! - line[Math.max(0, x - r)]!;
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) line[y + 1] = line[y]! + rows[y * w + x]!;
    for (let y = 0; y < h; y++) result[y * w + x] = line[Math.min(h, y + r + 1)]! - line[Math.max(0, y - r)]!;
  }
  return result;
}

// 按 32×18 格的平均亮度比较相邻帧，用来发现镜头切换。
function thumbnail(frame: Uint8Array, width: number, height: number) {
  const step = Math.max(1, Math.min(4, Math.floor(width / 32), Math.floor(height / 18)));
  const sums = new Float32Array(576), counts = new Float32Array(576);
  for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) {
    const cell = Math.floor(y * 18 / height) * 32 + Math.floor(x * 32 / width);
    sums[cell]! += luma(frame, (y * width + x) * 3);
    counts[cell]!++;
  }
  return sums.map((sum, i) => sum / Math.max(1, counts[i]!));
}

// 在跟踪框四周留出背景，用主体分割取出物体轮廓；分割不出明显主体（不显眼的小物件、文字等）时退回整个跟踪框。
async function objectMask(frame: Uint8Array, width: number, height: number, box: PixelRect, run: Run, signal: AbortSignal) {
  const longest = Math.max(box.w, box.h), pad = Math.ceil(longest / 4), reach = Math.ceil(longest / 8);
  const crop = clampRect(width, height, box.x - pad, box.y - pad, box.w + 2 * pad, box.h + 2 * pad);
  const side = 1024, area = side * side, input = new Float32Array(3 * area);
  for (let y = 0; y < side; y++) {
    const row = (crop.y + Math.floor((y + 0.5) * crop.h / side)) * width + crop.x;
    for (let x = 0; x < side; x++) {
      const i = (row + Math.floor((x + 0.5) * crop.w / side)) * 3;
      for (let c = 0; c < 3; c++) input[c * area + y * side + x] = frame[i + c]! / 255;
    }
  }
  const { outputs } = await run({ id: "ormbg", inputs: { input: packLocalTensor("float32", [1, 3, side, side], input) }, outputs: ["output"] }, signal);
  signal.throwIfAborted();
  if (outputs.output?.dims.join(",") !== "1,1,1024,1024") throw new Error("主体分割模型返回的蒙版尺寸无效");
  const probability = floats(outputs.output);
  let min = Infinity, max = -Infinity;
  for (const value of probability) { min = Math.min(min, value); max = Math.max(max, value); }
  const range = max - min > 0.1 ? max - min : Infinity;
  // 只保留跟踪框稍外的部分，避免把相邻的人或物一起擦掉。半透明的发丝和虚边概率较低，按一成概率划入物体。
  const left = box.x - reach, right = box.x + box.w + reach, top = box.y - reach, bottom = box.y + box.h + reach;
  const mask = new Float32Array(crop.w * crop.h);
  let count = 0;
  for (let y = Math.max(0, top - crop.y); y < Math.min(crop.h, bottom - crop.y); y++) {
    const row = Math.floor((y + 0.5) * side / crop.h) * side;
    for (let x = Math.max(0, left - crop.x); x < Math.min(crop.w, right - crop.x); x++) {
      const value = (probability[row + Math.floor((x + 0.5) * side / crop.w)]! - min) / range;
      if (value > 0.1) mask[y * crop.w + x] = 1;
      if (value > 0.5) count++;
    }
  }
  if (count < box.w * box.h / 20) {
    mask.fill(0);
    for (let y = box.y; y < box.y + box.h; y++) mask.fill(1, (y - crop.y) * crop.w + box.x - crop.x, (y - crop.y) * crop.w + box.x - crop.x + box.w);
    return { crop, mask };
  }
  // 轮廓内被围住的空隙（标签、镂空花纹、手臂与身体间的缝）一并擦除，避免留下孤立的碎块。
  const outside = new Uint8Array(mask.length), queue = new Int32Array(mask.length);
  let head = 0, tail = 0;
  const visit = (i: number) => { if (!mask[i] && !outside[i]) { outside[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < crop.w; x++) { visit(x); visit((crop.h - 1) * crop.w + x); }
  for (let y = 0; y < crop.h; y++) { visit(y * crop.w); visit(y * crop.w + crop.w - 1); }
  while (head < tail) {
    const i = queue[head++]!, x = i % crop.w;
    if (x > 0) visit(i - 1);
    if (x < crop.w - 1) visit(i + 1);
    if (i >= crop.w) visit(i - crop.w);
    if (i < mask.length - crop.w) visit(i + crop.w);
  }
  for (let i = 0; i < mask.length; i++) if (!outside[i]) mask[i] = 1;
  return { crop, mask };
}

// 整帧分割里不属于目标的前景，从选区外伸进来的（挡在前面的手臂、旁边的人）记为遮挡物：不擦除，也不给修补模型当参考，
// 修补内容不会长出它们的颜色。完全落在选区内的是目标漏分的部分，并入目标一起擦除。
function markOccluders(people: Float32Array, crop: PixelRect, mask: Float32Array, box: PixelRect, width: number, height: number, blocked: Uint8Array) {
  const side = 1024, columns = Int32Array.from({ length: width }, (_, x) => Math.floor((x + 0.5) * side / width));
  for (let y = 0; y < height; y++) {
    const row = Math.floor((y + 0.5) * side / height) * side;
    for (let x = 0; x < width; x++) blocked[y * width + x] = people[row + columns[x]!]! > 0.5 ? 1 : 0;
  }
  const reach = Math.ceil(Math.max(box.w, box.h) / 8), size = crop.w * crop.h, reached = new Uint8Array(size), queue = new Int32Array(size);
  const at = (i: number) => (crop.y + Math.floor(i / crop.w)) * width + crop.x + i % crop.w;
  let head = 0, tail = 0;
  const visit = (i: number) => { if (!reached[i] && !mask[i] && blocked[at(i)]) { reached[i] = 1; queue[tail++] = i; } };
  for (let i = 0; i < size; i++) {
    const x = crop.x + i % crop.w, y = crop.y + Math.floor(i / crop.w);
    if (x < box.x - reach || x >= box.x + box.w + reach || y < box.y - reach || y >= box.y + box.h + reach) visit(i);
  }
  while (head < tail) {
    const i = queue[head++]!, x = i % crop.w;
    if (x > 0) visit(i - 1);
    if (x < crop.w - 1) visit(i + 1);
    if (i >= crop.w) visit(i - crop.w);
    if (i < size - crop.w) visit(i + crop.w);
  }
  for (let i = 0; i < size; i++) {
    if (reached[i]) continue;
    if (blocked[at(i)]) mask[i] = 1;
    blocked[at(i)] = 0;
  }
}

// 轮廓再外扩 dilation 盖住压缩噪点，并在外扩带内羽化，使修补画面和原画面平滑衔接。
// 外扩不伸进遮挡物；贴着遮挡物的一侧不向修补范围内羽化，否则遮挡物边缘会透出目标。
function fillArea(mask: Float32Array, crop: PixelRect, width: number, height: number, dilation: number, blocked: Uint8Array): FillArea {
  const rect = clampRect(width, height, crop.x - dilation, crop.y - dilation, crop.w + 2 * dilation, crop.h + 2 * dilation);
  const object = new Float32Array(rect.w * rect.h);
  for (let y = 0; y < crop.h; y++) object.set(mask.subarray(y * crop.w, (y + 1) * crop.w), (crop.y - rect.y + y) * rect.w + crop.x - rect.x);
  const grown = boxSum(object, rect.w, rect.h, dilation), size = rect.w * rect.h;
  const hole = new Uint8Array(size), solid = new Float32Array(size), occluded = new Float32Array(size), holes = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    if (blocked[(rect.y + Math.floor(i / rect.w)) * width + rect.x + i % rect.w]) solid[i] = occluded[i] = 1;
    else if (grown[i]! > 0.5) hole[i] = solid[i] = holes[i] = 1;
  }
  const feather = Math.ceil(dilation / 2), covered = boxSum(solid, rect.w, rect.h, feather);
  // 遮挡物贴着修补范围的边缘向内柔化两像素，和修补画面自然过渡，不出现锯齿；修补范围本身仍完全盖住目标。
  const edge = boxSum(occluded, rect.w, rect.h, 2), nearHole = boxSum(holes, rect.w, rect.h, 2);
  const alpha = new Float32Array(size), ring = new Uint8Array(size);
  let left = rect.w, top = rect.h, right = -1, bottom = -1;
  // 只按画面内的窗口归一，贴着画面边缘的物体不会在边上留下淡影。
  const windowSize = (x: number, y: number, r: number) => (Math.min(rect.h, y + r + 1) - Math.max(0, y - r)) * (Math.min(rect.w, x + r + 1) - Math.max(0, x - r));
  for (let y = 0; y < rect.h; y++) {
    for (let x = 0; x < rect.w; x++) {
      const i = y * rect.w + x;
      if (occluded[i]) alpha[i] = nearHole[i]! > 0 ? 1 - Math.min(1, Math.max(0, 2 * edge[i]! / windowSize(x, y, 2) - 1)) : 0;
      else if (hole[i]) alpha[i] = Math.min(1, Math.max(0, 2 * covered[i]! / windowSize(x, y, feather) - 1));
      else if (covered[i]! > 0) ring[i] = 1;
      if (!alpha[i]) continue;
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
  }
  return { rect, hole, alpha, ring, bounds: { x: rect.x + left, y: rect.y + top, w: right - left + 1, h: bottom - top + 1 } };
}

// big-lama 固定 512 见方输入：画面按长边等比缩放，缩小时取区域平均；补不满的边角记为待修补，不给模型假的参考画面。
// 它的傅里叶单元由五维矩阵乘法实现，DirectML 无法执行，固定走 CPU。输出为 0–255，已和原图合成，这里只取回 hole 内的像素。
// ACT: 大于 512 的修补块先缩小再放大，修补内容会比周围略糊；以后可在原分辨率上分块细化。
async function inpaint(clean: Uint8Array, hole: Uint8Array, excluded: Uint8Array, w: number, h: number, run: Run, signal: AbortSignal) {
  const size = 512, plane = size * size, scale = Math.max(w, h) / size;
  const image = new Float32Array(3 * plane), mask = new Float32Array(plane), background = new Uint8Array(plane);
  const span = (k: number, limit: number) => {
    const start = Math.floor(k * scale);
    return [start, Math.min(limit, Math.max(start + 1, Math.ceil((k + 1) * scale)))] as const;
  };
  for (let y = 0; y < size; y++) {
    const [top, bottom] = span(y, h);
    for (let x = 0; x < size; x++) {
      const [left, right] = span(x, w), i = y * size + x, sum = [0, 0, 0];
      if (top >= h || left >= w) { mask[i] = 1; continue; }
      background[i] = 1;
      for (let sy = top; sy < bottom; sy++) for (let sx = left; sx < right; sx++) {
        const j = sy * w + sx;
        if (hole[j]) mask[i] = 1;
        if (excluded[j]) background[i] = 0;
        for (let c = 0; c < 3; c++) sum[c]! += clean[j * 3 + c]!;
      }
      const count = (bottom - top) * (right - left);
      for (let c = 0; c < 3; c++) image[c * plane + i] = sum[c]! / count / 255;
    }
  }
  const dims = [1, 3, size, size];
  const { outputs } = await run({ id: "bigLama", device: "cpu", inputs: {
    image: packLocalTensor("float32", dims, image), mask: packLocalTensor("float32", [1, 1, size, size], mask),
  }, outputs: ["output"] }, signal);
  signal.throwIfAborted();
  if (outputs.output?.dims.join(",") !== dims.join(",")) throw new Error("模型输出尺寸或格式与图片不符");
  const pixels = floats(outputs.output);
  // 生成内容整体偏亮偏蓝一到三级：比较修补边缘的生成值与紧邻的背景原像素，按平均差校正，平整背景上不出现色块。
  const offset = [0, 0, 0];
  let edges = 0;
  for (let i = 0; i < plane; i++) {
    if (!mask[i]) continue;
    for (const j of [i % size ? i - 1 : -1, (i + 1) % size ? i + 1 : -1, i - size, i + size]) {
      if (j < 0 || j >= plane || !background[j]) continue;
      edges++;
      for (let c = 0; c < 3; c++) offset[c]! += 255 * image[c * plane + j]! - pixels[c * plane + i]!;
    }
  }
  if (edges) for (let c = 0; c < 3; c++) offset[c]! /= edges;
  for (let y = 0; y < h; y++) {
    const gy = Math.max(0, Math.min(size - 1, (y + 0.5) / scale - 0.5)), y0 = Math.floor(gy), y1 = Math.min(size - 1, y0 + 1), fy = gy - y0;
    for (let x = 0; x < w; x++) {
      const j = y * w + x;
      if (!hole[j]) continue;
      const gx = Math.max(0, Math.min(size - 1, (x + 0.5) / scale - 0.5)), x0 = Math.floor(gx), x1 = Math.min(size - 1, x0 + 1), fx = gx - x0;
      for (let c = 0; c < 3; c++) {
        const p = c * plane, top = pixels[p + y0 * size + x0]! * (1 - fx) + pixels[p + y0 * size + x1]! * fx;
        const bottom = pixels[p + y1 * size + x0]! * (1 - fx) + pixels[p + y1 * size + x1]! * fx;
        clean[j * 3 + c] = Math.max(0, Math.min(255, Math.round(top * (1 - fy) + bottom * fy + offset[c]!)));
      }
    }
  }
}

// 以修补范围为中心取画面交给 big-lama 一次修补，四周留出三分之一边长的背景，不足 512 见方时按 512 取，小物体按原分辨率修补、参考更多背景。
// 重建关键帧的时机仍按物体大小的范围计算，两次重建间修补范围的漂移不超出重画遮挡物的那一圈。
// 物体移动后重建关键帧时，上一关键帧对得上的部分（它见过的真实背景和已修补的画面）直接沿用，big-lama 只补从没见过的地方，前后衔接不跳变。
async function createKeyframe(frame: Uint8Array, width: number, height: number, area: FillArea, blocked: Uint8Array, run: Run, signal: AbortSignal,
  previous?: Keyframe, shift: Shift = { x: 0, y: 0 }): Promise<Keyframe> {
  const { bounds } = area, longest = Math.max(bounds.w, bounds.h), context = Math.max(32, Math.ceil(longest / 3)), side = longest + 2 * context;
  const centered = (extent: number) => {
    const w = Math.min(width, extent), h = Math.min(height, extent);
    return { x: Math.max(0, Math.min(width - w, bounds.x + (bounds.w - w >> 1))), y: Math.max(0, Math.min(height - h, bounds.y + (bounds.h - h >> 1))), w, h };
  };
  const rect = centered(Math.max(512, side)), around = centered(side), { w, h } = rect, size = w * h;
  // 贴着画面边缘的一侧不留余量，物体本来就可能伸出画面。
  const inset = context >> 1, left = around.x ? inset : 0, top = around.y ? inset : 0;
  const inner = { x: around.x + left, y: around.y + top,
    w: around.w - left - (around.x + around.w < width ? inset : 0), h: around.h - top - (around.y + around.h < height ? inset : 0) };
  const dx = Math.round(shift.x), dy = Math.round(shift.y);
  const clean = new Uint8Array(size * 3), lumaPlane = new Uint8Array(size), excluded = new Uint8Array(size), repair = new Uint8Array(size);
  const holes = new Float32Array(size);
  for (let y = 0; y < h; y++) {
    const ay = rect.y + y - area.rect.y;
    for (let x = 0; x < w; x++) {
      const i = y * w + x, source = ((rect.y + y) * width + rect.x + x) * 3, ax = rect.x + x - area.rect.x;
      for (let c = 0; c < 3; c++) clean[i * 3 + c] = frame[source + c]!;
      lumaPlane[i] = luma(frame, source);
      if (ax >= 0 && ax < area.rect.w && ay >= 0 && ay < area.rect.h && area.hole[ay * area.rect.w + ax]) holes[i] = 1;
      if (holes[i] || blocked[source / 3]) excluded[i] = 1;
    }
  }
  // 只把紧贴修补范围的一圈遮挡物交给 big-lama 重画，免得修补内容顺着遮挡物的形状和颜色往里长。更远的保留原样：
  // 画面里不动的其他人或物被移动的目标挡住时，露出的仍是它们本身；整块重画还会让模型照着分割蒙版里的零星漏洞拼出残影。
  const near = boxSum(holes, w, h, inset);
  let missing = false;
  for (let i = 0; i < size; i++) {
    if (!holes[i] && !(excluded[i] && near[i]! > 0)) continue;
    // 按整像素沿用，多次重建也不会因反复插值而变糊。
    const px = rect.x + i % w - dx - (previous?.rect.x ?? 0), py = rect.y + Math.floor(i / w) - dy - (previous?.rect.y ?? 0);
    if (previous && px >= 0 && py >= 0 && px < previous.rect.w && py < previous.rect.h) {
      for (let c = 0; c < 3; c++) clean[i * 3 + c] = previous.clean[(py * previous.rect.w + px) * 3 + c]!;
    } else {
      repair[i] = 1;
      missing ||= holes[i]! > 0;
    }
  }
  if (missing) await inpaint(clean, repair, excluded, w, h, run, signal);
  return { rect, inner, clean, luma: lumaPlane, excluded };
}

// 找出当前帧相对关键帧的背景位移：frame(p + shift) ≈ keyframe(p)。两帧的目标和遮挡物都不参与比较，
// 亮度差截断到 24，飘落的花瓣等少量运动不会拉偏结果。偏差过大时返回空，改用新关键帧。
// ACT: 只估计平移，镜头推拉、旋转时修补块会逐渐错位并触发重建关键帧；以后可换 XFeat 特征点求单应矩阵。
function align(frame: Uint8Array, width: number, height: number, key: Keyframe, area: FillArea, start: Shift, blocked: Uint8Array) {
  const { rect: k, luma: base, excluded } = key, { rect: a, hole } = area;
  const cost = (dx: number, dy: number, stride: number) => {
    let sum = 0, count = 0;
    for (let y = 0; y < k.h; y += stride) {
      const ty = k.y + y + dy;
      if (ty < 0 || ty >= height) continue;
      for (let x = 0; x < k.w; x += stride) {
        const tx = k.x + x + dx, i = y * k.w + x;
        if (excluded[i] || tx < 0 || tx >= width || blocked[ty * width + tx]) continue;
        if (tx >= a.x && tx < a.x + a.w && ty >= a.y && ty < a.y + a.h && hole[(ty - a.y) * a.w + tx - a.x]) continue;
        sum += Math.min(24, Math.abs(luma(frame, (ty * width + tx) * 3) - base[i]!));
        count++;
      }
    }
    return count >= 64 ? sum / count : Infinity;
  };
  const search = (cx: number, cy: number, radius: number, step: number, stride: number) => {
    let best = { x: cx, y: cy, cost: Infinity };
    for (let dy = -radius; dy <= radius; dy += step) for (let dx = -radius; dx <= radius; dx += step) {
      const value = cost(cx + dx, cy + dy, stride);
      if (value < best.cost) best = { x: cx + dx, y: cy + dy, cost: value };
    }
    return best;
  };
  const coarse = search(Math.round(start.x), Math.round(start.y), 24, 3, 6);
  if (!Number.isFinite(coarse.cost)) return;
  const fine = search(coarse.x, coarse.y, 3, 1, 2);
  if (!(fine.cost <= 10)) return;
  const refine = (minus: number, plus: number) => {
    const curve = minus - 2 * fine.cost + plus;
    return curve > 0 ? Math.max(-0.5, Math.min(0.5, (minus - plus) / (2 * curve))) : 0;
  };
  return { x: fine.x + refine(cost(fine.x - 1, fine.y, 2), cost(fine.x + 1, fine.y, 2)),
    y: fine.y + refine(cost(fine.x, fine.y - 1, 2), cost(fine.x, fine.y + 1, 2)) };
}

function sample(key: Keyframe, x: number, y: number, c: number) {
  const { w, h } = key.rect, data = key.clean;
  x = Math.max(0, Math.min(w - 1, x)); y = Math.max(0, Math.min(h - 1, y));
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), fx = x - x0, fy = y - y0;
  return (data[(y0 * w + x0) * 3 + c]! * (1 - fx) + data[(y0 * w + x1) * 3 + c]! * fx) * (1 - fy)
    + (data[(y1 * w + x0) * 3 + c]! * (1 - fx) + data[(y1 * w + x1) * 3 + c]! * fx) * fy;
}

function covers(key: Keyframe, area: FillArea, shift: Shift) {
  const { bounds: b } = area, k = key.inner;
  return b.x - shift.x >= k.x && b.y - shift.y >= k.y && b.x + b.w - 1 - shift.x <= k.x + k.w - 1 && b.y + b.h - 1 - shift.y <= k.y + k.h - 1;
}

// 把关键帧的干净画面按位移贴回当前帧。贴图前用外圈背景的中位色差校正整体亮度和色偏，跟上画面的光线变化。
function paint(frame: Uint8Array, width: number, key: Keyframe, area: FillArea, shift: Shift) {
  const { rect: a, alpha, ring } = area, ox = a.x - shift.x - key.rect.x, oy = a.y - shift.y - key.rect.y;
  const histograms = [new Uint32Array(511), new Uint32Array(511), new Uint32Array(511)];
  let count = 0;
  for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) {
    const kx = x + ox, ky = y + oy;
    if (!ring[y * a.w + x] || kx < 0 || ky < 0 || kx > key.rect.w - 1 || ky > key.rect.h - 1) continue;
    const t = ((a.y + y) * width + a.x + x) * 3;
    for (let c = 0; c < 3; c++) histograms[c]![255 + Math.round(frame[t + c]! - sample(key, kx, ky, c))]!++;
    count++;
  }
  const offsets = histograms.map(histogram => {
    if (count < 50) return 0;
    let seen = 0, bin = 0;
    while ((seen += histogram[bin]!) * 2 < count) bin++;
    return Math.max(-24, Math.min(24, bin - 255));
  });
  for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) {
    const weight = alpha[y * a.w + x]!;
    if (!weight) continue;
    const t = ((a.y + y) * width + a.x + x) * 3;
    for (let c = 0; c < 3; c++) {
      const value = Math.max(0, Math.min(255, sample(key, x + ox, y + oy, c) + offsets[c]!));
      frame[t + c] = Math.round(frame[t + c]! * (1 - weight) + value * weight);
    }
  }
  return frame;
}

// 逐帧擦除跟踪的物体：主体分割取轮廓，只在关键帧用 big-lama 修补一次，之后按背景位移复用同一块修补画面，避免逐帧重画造成闪烁。
// 物体移出这块画面或背景对不上时重建关键帧。镜头切换后目标已不在原场景，其余画面原样输出。
// ACT: 关键帧之间修补内容静止，物体身后的背景本身在动（水面、人群）时会显得凝固；以后可换带时序的视频修补模型。
export function createObjectEraser(width: number, height: number, region: PercentRect, run: Run, signal: AbortSignal) {
  const track = createBoxTracker(width, height, region, run, signal), findForeground = createSubjectMasker(width, height, run, signal);
  const blocked = new Uint8Array(width * height);
  let previous: Float32Array | undefined, average = 0, ended = false, key: Keyframe | undefined, shift: Shift = { x: 0, y: 0 };
  return async (frame: Uint8Array) => {
    if (ended) return frame;
    const current = thumbnail(frame, width, height);
    if (previous) {
      let difference = 0;
      for (let i = 0; i < current.length; i++) difference += Math.abs(current[i]! - previous[i]!);
      difference /= current.length;
      // ACT: 正常画面相邻帧平均亮度差约 0.5，硬切约 40；阈值取 12 与近期均值 6 倍中的较大者，快速摇镜不会误判。淡入淡出转场检测不到。
      if (difference > Math.max(12, 6 * average)) { ended = true; return frame; }
      average = average ? average * 0.8 + difference * 0.2 : difference;
    }
    previous = current;
    const box = await track(frame);
    const { crop, mask } = await objectMask(frame, width, height, box, run, signal);
    markOccluders(await findForeground(frame), crop, mask, box, width, height, blocked);
    const area = fillArea(mask, crop, width, height, Math.max(3, Math.round(Math.max(box.w, box.h) / 80)), blocked);
    if (area.bounds.w < 1) return frame;
    const aligned = key && align(frame, width, height, key, area, shift, blocked);
    if (!key || !aligned || !covers(key, area, aligned)) {
      key = await createKeyframe(frame, width, height, area, blocked, run, signal, aligned ? key : undefined, aligned);
      shift = { x: 0, y: 0 };
    } else shift = aligned;
    return paint(frame, width, key, area, shift);
  };
}
