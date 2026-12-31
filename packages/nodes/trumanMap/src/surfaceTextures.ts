import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping } from "three";
import type { SurfaceKind } from "./surfaceKinds";

const sampleSize = 256;
const pixelMask = sampleSize * sampleSize - 1;
let samples: Uint8Array;

function prepareSamples() {
  if (samples) return;
  samples = new Uint8Array(sampleSize * sampleSize);
  let seed = 1301;
  for (let i = 0; i < samples.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    samples[i] = seed >>> 24;
  }
}

// 各轴格数取二次幂，格点按自身周期折回。不同频段错开取样，避免每层在同一点出现相同斑纹。
function noise(u: number, v: number, columns: number, rows = columns) {
  const x = u * columns, y = v * rows;
  const ix = Math.floor(x), iy = Math.floor(y);
  const x0 = ix & (columns - 1), x1 = (ix + 1) & (columns - 1);
  const offset = columns * 109 + rows * 67;
  const y0 = offset + (iy & (rows - 1)) * sampleSize, y1 = offset + ((iy + 1) & (rows - 1)) * sampleSize;
  const tx = x - ix, ty = y - iy;
  const a = samples[(y0 + x0) & pixelMask]! * (1 - tx) + samples[(y0 + x1) & pixelMask]! * tx;
  const b = samples[(y1 + x0) & pixelMask]! * (1 - tx) + samples[(y1 + x1) & pixelMask]! * tx;
  return (a + (b - a) * ty) / 127.5 - 1;
}

function smooth(low: number, high: number, value: number) {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}

function edge(x: number) { return Math.abs(x - Math.round(x)); }

// 皮纹与路面骨料的边界取相邻两颗随机种子的距离差，跨周期边缘时仅折回种子索引。
function cellEdge(u: number, v: number, count: number) {
  const x = u * count, y = v * count;
  const ix = Math.floor(x), iy = Math.floor(y);
  let first = 8, second = 8;
  for (let j = iy - 1; j <= iy + 1; j++) for (let i = ix - 1; i <= ix + 1; i++) {
    const index = (j & (count - 1)) * sampleSize + (i & (count - 1)) * 2;
    const dx = i + 0.12 + samples[index]! * (0.76 / 255) - x;
    const dy = j + 0.12 + samples[index + 1]! * (0.76 / 255) - y;
    const d = dx * dx + dy * dy;
    if (d < first) { second = first; first = d; }
    else if (d < second) second = d;
  }
  return second - first;
}

type WritePixel = (height: number, brightness: number, roughness: number, warmth?: number) => void;
type Pattern = (u: number, v: number, write: WritePixel) => void;
const patterns: Record<SurfaceKind, Pattern> = {
  plain(u, v, write) {
    const grain = noise(u, v, 8) * 0.5 + noise(u, v, 32) * 0.25 + noise(u, v, 128) * 0.125 + noise(u, v, 256) * 0.0884;
    write(grain, grain * 0.11, grain * 0.969);
  },
  wood(u, v, write) {
    // 年轮绕开椭圆形节眼，细纤维沿同一条弯曲的纹路延伸。
    const dy = v - 0.57;
    const radius = Math.sqrt(((u - 0.34) * 9) ** 2 + (dy * 19) ** 2);
    const knot = 1 - smooth(0.12, 1, radius);
    const t = v - dy * knot + noise(u, v, 4, 8) * 0.01 + noise(u, v, 8, 32) * 0.002;
    const fiber = noise(u, t, 8, 128) + noise(u, t, 32, 256) * 0.45;
    const band = noise(u, t, 4, 16);
    const ring = smooth(0.13, 0.85, noise(u, t + band * 0.018, 4, 64));
    const eye = knot * (0.086 + 0.052 * Math.cos(radius * 40)) + (1 - smooth(0, 0.23, radius)) * 0.17;
    const grain = fiber * 0.085 - ring * 0.105 - eye;
    write(grain * 0.33, grain + band * 0.11, -grain * 0.9 - band * 0.078);
  },
  bark(u, v, write) {
    const t = v + noise(u, v, 4, 16) * 0.028 + noise(u, v, 16, 32) * 0.009;
    const ridge = noise(u, t, 4, 16);
    const furrow = 1 - smooth(0.025, 0.21, edge(t * 13 + ridge * 0.52));
    const split = (1 - smooth(0, 0.18, Math.abs(noise(u, t, 8, 64)))) * smooth(-0.6, 0.2, ridge);
    const grain = noise(u, t, 32, 128) * 0.17 + noise(u, v, 256) * 0.06;
    const relief = ridge * 0.27 + grain - furrow * 0.56 - split * 0.26;
    write(relief, relief * 0.83, grain - relief * 0.65, ridge * 0.085 - furrow * 0.034);
  },
  stone(u, v, write) {
    // 风化石料以缓慢的层理、砂砾和零星暗孔为主，避免反复出现贯穿整块石板的白色矿脉。
    const layer = noise(u, v, 4, 8) * 0.54 + noise(u, v, 16, 32) * 0.38;
    const grit = noise(u, v, 128) * 0.58 + noise(u, v, 256) * 0.42;
    const sediment = noise(u, v + layer * 0.03, 8, 64);
    const pit = smooth(0.56, 0.85, grit) * (0.5 + layer * 0.5);
    write(grit * 0.078 + sediment * 0.045 - pit * 0.19, layer * 0.135 + grit * 0.095 + sediment * 0.058 - pit * 0.24, sediment * 0.14 + grit * 0.16 + pit * 0.28);
  },
  brick(u, v, write) {
    const y = v * 12, row = Math.floor(y), x = u * 4 + (row & 1) * 0.5;
    const unit = samples[row * 4 + (Math.floor(x) & 3)]! / 127.5 - 1;
    const dx = edge(x) * (sampleSize / 4), dy = edge(y) * (sampleSize / 12);
    const chips = noise(u, v, 64);
    const corner = 1 - smooth(0, 5, Math.max(dx, dy));
    const face = smooth(0.52, 2.45, Math.min(dx, dy) + chips * 0.65 - corner);
    const grit = noise(u, v, 256) * 0.08 + chips * 0.11;
    write(face * 0.6 + grit, face * (0.5 + unit * 0.15) - 0.5 + grit, (1 - face) * 0.38 + grit - unit * face * 0.16,
      (unit * 0.1 + 0.12) * face);
  },
  plaster(u, v, write) {
    const wash = noise(u, v, 8, 4) * 0.46 + noise(u, v, 32, 16) * 0.4 + noise(u, v, 64) * 0.28;
    const speck = noise(u, v, 256);
    const pits = smooth(0.77, 0.99, speck) * smooth(-0.62, 0.42, wash);
    const patina = smooth(0.23, 0.73, wash);
    write(wash * 0.07 + speck * 0.038 - pits * 0.11, -wash * 0.063 + speck * 0.048 - pits * 0.128 - patina * 0.048,
      patina * 0.18 + pits * 0.24 + speck * 0.12, patina * 0.072);
  },
  concrete(u, v, write) {
    const wash = noise(u, v, 4, 8) * 0.6 + noise(u, v, 32) * 0.4;
    const aggregate = noise(u, v, 128) * 0.66 + noise(u, v, 256) * 0.34;
    const bubbles = smooth(0.57, 0.84, aggregate) * (0.74 + wash * 0.24);
    write(wash * 0.086 + aggregate * 0.062 - bubbles * 0.21, wash * 0.14 + aggregate * 0.076 - bubbles * 0.32, aggregate * 0.11 + bubbles * 0.24);
  },
  asphalt(u, v, write) {
    const grit = noise(u, v, 256) * 0.4 + noise(u, v, 128) * 0.6;
    const chip = smooth(0.03, 0.25, cellEdge(u, v, 64)) * (0.53 + grit * 0.47);
    const tar = noise(u, v, 16) * 0.12;
    write(chip * 0.22 + grit * 0.088, chip * 0.33 + grit * 0.12 - tar, chip * 0.18 - tar * 1.6);
  },
  earth(u, v, write) {
    const clod = noise(u, v, 8) * 0.58 + noise(u, v, 32) * 0.42;
    const sand = noise(u, v, 128) * 0.55 + noise(u, v, 256) * 0.45;
    const pebble = smooth(0.48, 0.8, noise(u, v, 64) + clod * 0.22);
    write(clod * 0.38 + sand * 0.16 + pebble * 0.28, clod * 0.22 + sand * 0.18 + pebble * 0.14, sand * 0.16 - pebble * 0.25,
      clod * 0.074 - pebble * 0.1);
  },
  metal(u, v, write) {
    const stroke = noise(u, v, 4, 256) * 0.79 + noise(u, v, 32, 128) * 0.39;
    const scratch = smooth(0.74, 0.98, noise(u, v, 16, 256));
    const polish = noise(u, v, 4, 8);
    write(stroke * 0.066 - scratch * 0.12, stroke * 0.105 + polish * 0.04 - scratch * 0.13, stroke * 0.46 + scratch * 0.42 - polish * 0.21);
  },
  glass(u, v, write) {
    const film = noise(u, v, 4, 8) * 0.44 + noise(u, v, 16, 32) * 0.34;
    const speck = smooth(0.82, 1, noise(u, v, 128));
    write(film * 0.004, film * 0.012 - speck * 0.04, film * 0.26 + speck * 0.16);
  },
  ceramic(u, v, write) {
    const glaze = noise(u, v, 8) * 0.66 + noise(u, v, 32) * 0.34;
    const pit = smooth(0.76, 1, noise(u, v, 128)) * smooth(0.04, 0.46, glaze);
    write(glaze * 0.041 - pit * 0.065, glaze * 0.046 - pit * 0.11, glaze * 0.21 + pit * 0.27);
  },
  paint(u, v, write) {
    const peel = noise(u, v, 64) * 0.67 + noise(u, v, 128) * 0.33;
    const coat = noise(u, v, 8) * 0.05;
    write(peel * 0.031 + coat * 0.16, peel * 0.018 + coat * 0.36, -peel * 0.14 + coat);
  },
  plastic(u, v, write) {
    const grain = noise(u, v, 128) * 0.68 + noise(u, v, 64) * 0.32;
    const matte = noise(u, v, 16);
    write(grain * 0.054, grain * 0.045 - matte * 0.014, matte * 0.072 - grain * 0.16);
  },
  rubber(u, v, write) {
    const grain = noise(u, v, 128) * 0.58 + noise(u, v, 32) * 0.42;
    const scuff = smooth(0.33, 0.78, noise(u, v, 8, 64));
    write(grain * 0.08 - scuff * 0.04, grain * 0.068 + scuff * 0.076, grain * 0.09 - scuff * 0.22);
  },
  leather(u, v, write) {
    const fold = noise(u, v, 8, 16), pore = noise(u, v, 128);
    const seam = 1 - smooth(0.015, 0.26, cellEdge(u + fold * 0.011, v, 32));
    write(fold * 0.087 - seam * 0.125 + pore * 0.036, fold * 0.065 - seam * 0.125 + pore * 0.047, seam * 0.29 - fold * 0.14);
  },
  fabric(u, v, write) {
    // 经纬两股线在交点处轮流隆起，纤维走向跟随表层的线。
    const x = Math.sin(Math.PI * (u * 32 + noise(u, v, 8) * 0.066));
    const y = Math.sin(Math.PI * (v * 32 + noise(v, u, 8) * 0.066));
    const warp = x * x * (1 + 0.43 * x * y), weft = y * y * (1 - 0.43 * x * y);
    const fiber = warp > weft ? noise(u, v, 256, 32) : noise(u, v, 32, 256);
    const thread = Math.max(warp, weft) - 0.75;
    write(thread * 0.39 + fiber * 0.046, thread * 0.47 + fiber * 0.13, -thread * 0.38 + fiber * 0.17);
  },
  leaf(u, v, write) {
    const across = edge(v - 0.5 + noise(u, v, 4) * 0.024);
    const stem = 1 - smooth(0.003, 0.024, across);
    const fork = edge(u * 8 - across * (3.5 + across * 3) + noise(u, v, 16) * 0.12);
    const vein = (1 - smooth(0, 0.092, fork)) * (1 - smooth(0.21, 0.49, across));
    const cells = noise(u, v, 64) * 0.65 + noise(u, v, 256) * 0.35;
    write(stem * 0.42 + vein * 0.14 + cells * 0.055, stem * 0.34 + vein * 0.16 + cells * 0.11 - across * 0.17, cells * 0.24 - vein * 0.21 - stem * 0.28);
  },
  foliage(u, v, write) {
    // 成团的叶冠由大簇阴影和稀疏的向光叶尖组成，避免把单片叶脉铺满树冠。
    const clump = noise(u, v, 4, 8) * 0.58 + noise(u, v, 16) * 0.42;
    const tip = noise(u, v, 32, 64) * 0.62 + noise(u, v, 128) * 0.38;
    const leaf = smooth(-0.22, 0.42, tip + clump * 0.36) - 0.5;
    write(clump * 0.41 + leaf * 0.26 + tip * 0.12, clump * 0.36 + leaf * 0.32 + tip * 0.14, -leaf * 0.28 + tip * 0.1);
  },
  tile(u, v, write) {
    // 弧瓦沿纵向搭接。端部压边随瓦背弧度弯曲，缝底较暗、较粗糙。
    const x = u * 8, arch = 0.5 - 0.5 * Math.cos(x * Math.PI * 2);
    const y = v * 5 + arch * 0.076 + noise(u, v, 8, 4) * 0.032;
    const glaze = samples[(Math.floor(y) + 5) % 5 * 8 + Math.floor(x)]! / 127.5 - 1;
    const joint = 1 - smooth(0.006, 0.057, Math.min(edge(x), edge(y)));
    const dust = noise(u, v, 16, 8) * 0.075 + noise(u, v, 128) * 0.061;
    write(arch * 0.64 + (y - Math.floor(y)) * 0.14 - joint * 0.17 + dust * 0.55, arch * 0.095 - joint * 0.25 + glaze * 0.095 + dust,
      joint * 0.28 - arch * 0.13 + dust, glaze * 0.064 + dust * 0.26);
  },
  clay(u, v, write) {
    // 曲面屋顶已有瓦垄和封檐几何，只叠加青瓦烧制色差、细孔和积灰。
    const kiln = noise(u, v, 8) * 0.66 + noise(u, v, 32) * 0.34;
    const grit = noise(u, v, 128) * 0.6 + noise(u, v, 256) * 0.4;
    const dust = smooth(0.24, 0.76, kiln + grit * 0.18);
    const pit = smooth(0.57, 0.86, -grit);
    write(grit * 0.068 - pit * 0.12, kiln * 0.124 + grit * 0.064 + dust * 0.076 - pit * 0.18, dust * 0.16 + pit * 0.22 - grit * 0.084);
  },
};

function dataMap(data: Uint8ClampedArray, size: number) {
  const map = new DataTexture(new Uint8Array(data.buffer), size, size);
  map.wrapS = map.wrapT = RepeatWrapping;
  map.generateMipmaps = true;
  map.minFilter = LinearMipmapLinearFilter;
  map.magFilter = LinearFilter;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
}

// 周期中央差分生成切线法线，同时返回附近表面相对中心的平均高差，用于微小凹处的遮蔽。
function writeNormal(data: Uint8ClampedArray, heights: Float32Array, i: number, size: number, strength: number) {
  const mask = size - 1, row = i & ~mask, heightMask = heights.length - 1;
  const left = heights[row + ((i - 1) & mask)]!, right = heights[row + ((i + 1) & mask)]!;
  const bottom = heights[(i - size) & heightMask]!, top = heights[(i + size) & heightMask]!;
  const dx = (left - right) * strength, dy = (bottom - top) * strength;
  const scale = 127 / Math.sqrt(1 + dx * dx + dy * dy);
  data[i * 4] = 128 + dx * scale;
  data[i * 4 + 1] = 128 + dy * scale;
  return (left + right + bottom + top) * 0.25 - heights[i]!;
}

// 首帧单张纹理。RG 存切线法线 XY，BA 分别是粗糙度变化和明暗。
export function createSurfaceTexture(kind: SurfaceKind, preview = false): DataTexture {
  prepareSamples();
  const size = preview ? 64 : ["glass", "ceramic", "paint", "leather", "rubber", "plastic"].includes(kind) ? 128 : sampleSize;
  const mask = size - 1;
  const heights = new Float32Array(size * size);
  const data = new Uint8ClampedArray(heights.length * 4);
  const pattern = patterns[kind];
  let index = 0, totalLight = 0, totalRoughness = 0;
  function write(height: number, light: number, roughness: number) {
    heights[index] = height;
    data[index * 4 + 2] = 128 + roughness * 128;
    data[index * 4 + 3] = 128 + light * 128;
    totalRoughness += data[index * 4 + 2]!;
    totalLight += data[index * 4 + 3]!;
  }
  for (; index < heights.length; index++) pattern((index & mask) / size, Math.floor(index / size) / size, write);
  // 周期中央差分与颜色共用同一像素的高度场。去掉 BA 的直流偏移，缩到最小 mip 时保留素材本色。
  const biasB = Math.round(totalRoughness / heights.length) - 128;
  const biasA = Math.round(totalLight / heights.length) - 128;
  for (let i = 0; i < heights.length; i++) {
    writeNormal(data, heights, i, size, 2);
    data[i * 4 + 2] -= biasB;
    data[i * 4 + 3] -= biasA;
  }
  return dataMap(data, size);
}

// 原木保留纵裂和粗纤维，刨平木板只留浅导管。节眼的影响范围完全落在周期内。
function woodDetail(u: number, v: number, write: WritePixel, timber: boolean) {
  const first = v < 0.5;
  const x = u - (first ? 0.29 : 0.74), y = v - (first ? 0.27 : 0.69);
  const across = y + x * (first ? 0.064 : -0.046);
  const radius2 = (x * (first ? 7.6 : 11.5)) ** 2 + (across * (first ? 16 : 24)) ** 2;
  let t = v + noise(u, v, 4, 8) * 0.022 + noise(u, v, 8, 32) * 0.004;
  let eye = 0;
  if (radius2 < 1) {
    const r = Math.sqrt(radius2);
    t -= across * (1 - smooth(0.08, 1, r));
    eye = (1 - smooth(0.12, 0.59, r)) * (0.185 + 0.094 * Math.cos(r * 53))
      + (1 - smooth(0.035, 0.22, r)) * 0.26;
  }
  const grain = noise(u, t, 4, 16), fiber = noise(u, t, 8, 128);
  const ring = edge(t * 42 + grain * 0.94 + fiber * 0.11);
  const late = (1 - smooth(0.012, 0.21, ring)) * smooth(-0.72, 0.54, noise(u, t, 4, 32));
  const pores = noise(u, t, 32, 256);
  const split = smooth(0.48, 0.83, fiber * 0.75 + pores * 0.45) * (timber ? 0.36 : 0.11);
  const light = grain * 0.15 + fiber * 0.092 + pores * 0.066 - late * 0.16 - eye - split;
  const height = (fiber * 0.047 + pores * 0.043 - late * 0.07 - eye * 0.57 - split) * (timber ? 1.35 : 0.77);
  write(height, light, 0.15 * pores - light * 0.64 + split * 0.42, grain * 0.105 + late * 0.046 - eye * 0.18);
}

// 整岩有断口与层理，铺装石板磨去凸棱，仍能看到细砂和凹处残留的矿物颗粒。
function stoneDetail(u: number, v: number, write: WritePixel, paving: boolean) {
  const band = noise(u, v, 4, 8);
  const x = u + noise(u, v, 16) * 0.018, y = v + band * 0.047 + noise(u, v, 32) * 0.009;
  const strata = noise(x, y, 8, 32);
  const mass = noise(x + y, y * 2 - x, 4) * 0.65 + strata * 0.35;
  const deposit = noise(x, y, 64) * 0.74 + noise(u, v, 128) * 0.26;
  const sand = noise(u, v, 256);
  const flaw = 1 - smooth(0.005, 0.072, Math.abs(mass - 0.11 + deposit * 0.057));
  const fissure = flaw * smooth(-0.32, 0.43, band + deposit * 0.31) * (paving ? 0.09 : 0.37);
  const pit = smooth(0.49, 0.82, sand * 0.57 + deposit * 0.61);
  const grain = deposit * 0.128 + sand * 0.096 - pit * 0.23;
  const height = mass * (paving ? 0.16 : 0.59) + grain * 0.86 + strata * 0.11 - fissure;
  write(height, mass * 0.22 + strata * 0.11 + grain - fissure, grain * 0.56 + pit * 0.25 + fissure * 0.66,
    band * 0.078 - deposit * 0.041);
}

export type SurfaceKey = SurfaceKind | "timber" | "paving";
const finePatterns: Record<SurfaceKey, Pattern> = {
  ...patterns,
  wood: (u, v, write) => woodDetail(u, v, write, false),
  timber: (u, v, write) => woodDetail(u, v, write, true),
  stone: (u, v, write) => stoneDetail(u, v, write, false),
  paving: (u, v, write) => stoneDetail(u, v, write, true),
};
const largePatterns = new Set<SurfaceKey>(["wood", "timber", "stone", "paving", "brick", "earth"]);

// 细节图共享同一高度场。第一遍生成相对色差和粗糙度，第二遍计算法线和两种尺度的凹处遮蔽。
// 逐行分批交回视口调度，只有两个通道组都完成后才创建纹理对象。
export function* createSurfaceMaps(key: SurfaceKey): Generator<void, { relief: DataTexture; color: DataTexture }> {
  prepareSamples();
  const pattern = finePatterns[key], size = largePatterns.has(key) ? 512 : 256;
  const count = size * size, mask = size - 1;
  const heights = new Float32Array(count);
  const color = new Uint8ClampedArray(count * 4), relief = new Uint8ClampedArray(count * 4);
  const coarse = key === "stone" || key === "earth" || key === "asphalt" || key === "bark" || key === "brick";
  const smoothSurface = key === "wood" || key === "plaster" || key === "leather" || key === "fabric";
  const grainScale = coarse ? 0.09 : smoothSurface ? 0.036 : 0.061;
  const stainScale = coarse ? 0.16 : smoothSurface ? 0.065 : 0.105;
  const normalScale = key === "fabric" || key === "bark" ? 1.18 : size === 512 ? 2.48 : 1.82;
  let index = 0, seed = 721 + key.charCodeAt(0) * 37 + key.length;
  let red = 0, green = 0, blue = 0, rough = 0;
  function write(height: number, light: number, roughness: number, warmth = 0) {
    const u = (index & mask) / size, v = Math.floor(index / size) / size;
    // 整数剪切保留两个方向上的周期，将不规则水渍、积尘与高频颗粒错开。
    const stain = noise(u + v, 2 * v - u, 4) * 0.68 + noise(2 * u - v, u + v, 32) * 0.32;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const speck = ((seed >>> 24) / 127.5 - 1) * grainScale;
    heights[index] = height + speck * 0.39 + stain * stainScale * 0.19;
    const base = 128 * (1 + light * 1.18 + stain * stainScale + speck);
    const tint = 128 * (warmth + stain * stainScale * 0.54);
    const offset = index * 4;
    color[offset] = base + tint;
    color[offset + 1] = base + tint * 0.076;
    color[offset + 2] = base - tint * 0.94;
    relief[offset + 2] = 128 * (1 + roughness + speck * 0.76 - stain * stainScale * 0.52);
    relief[offset + 3] = 255;
    red += color[offset]!;
    green += color[offset + 1]!;
    blue += color[offset + 2]!;
    rough += relief[offset + 2]!;
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++, index++) pattern(x / size, y / size, write);
    if ((y & 7) === 7) yield;
  }
  const biasR = Math.round(red / count) - 128, biasG = Math.round(green / count) - 128;
  const biasB = Math.round(blue / count) - 128, biasRough = Math.round(rough / count) - 128;
  const reach = size / 64;
  for (let y = 0; y < size; y++) {
    const row = y * size, above = ((y + reach) & mask) * size, below = ((y - reach) & mask) * size;
    for (let x = 0; x < size; x++) {
      const i = row + x, offset = i * 4;
      const near = writeNormal(relief, heights, i, size, normalScale);
      const far = (heights[row + ((x - reach) & mask)]! + heights[row + ((x + reach) & mask)]!
        + heights[above + x]! + heights[below + x]!) * 0.25 - heights[i]!;
      color[offset] -= biasR;
      color[offset + 1] -= biasG;
      color[offset + 2] -= biasB;
      color[offset + 3] = 255 * (1 - Math.min(0.75, Math.max(0, near * 0.77) + Math.max(0, far * 0.64)));
      relief[offset + 2] -= biasRough;
    }
    if ((y & 7) === 7 && y + 1 < size) yield;
  }
  return { relief: dataMap(relief, size), color: dataMap(color, size) };
}
