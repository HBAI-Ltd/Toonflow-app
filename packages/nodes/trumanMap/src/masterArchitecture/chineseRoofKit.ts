import { part, type ModelPart } from "../assetModelParts";

// 中式屋面套件：用高度场网格生成凹曲屋面、翘角、瓦垄、压脊、戗脊、鸱吻和檐口装饰。
// 同材质构件分批合并，减少绘制调用。满一批后另开网格，完整保留每个构件。
export const meshBatchSize = 4096;
type P = [number, number, number];
type Transform = (x: number, y: number, z: number) => P;
export type RoofStyle = "gable" | "hip" | "xieshan" | "shed";
export type RoofKitInput = {
  width: number; depth: number; style: RoofStyle; color: string; trimColor?: string; ribs?: boolean; lanterns?: boolean;
  /** 檐口向外出挑（x 跨度向、z 进深向），默认 .6/.5 */
  overhang?: [number, number];
  /** 屋脊高度、坡面曲度、翼角上翘量；缺省按跨度推算 */
  rise?: number; curve?: number; lift?: number;
  /** 攒尖宝顶 */
  spire?: boolean;
  /** 双坡屋面两端山墙板颜色；缺省山墙与屋面同色 */
  gableWall?: string;
  /** 部件名前缀，便于在模型里区分多层屋面 */
  label?: string;
  /** 飞檐下的圆瓦当与内收的封檐板。 */
  eaveTiles?: boolean;
  /** 茅草屋面：厚缘、无翘角与脊饰，草束瓦垄；shed 单坡以 +x 侧为高边（靠墙一侧） */
  thatch?: boolean;
  /** 非中式的平直坡屋面：无翘角、无脊饰，薄檐口，瓦垄改为顺脊线的横向瓦行；shed/gable 可用 */
  plain?: boolean;
};

const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: P, b: P): P => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: P, b: P) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: P): P => { const length = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / length, a[1] / length, a[2] / length]; };
export const roundCoordinate = (value: number) => Math.round(value * 10000) / 10000;
const UP: P = [0, 1, 0];

export function shade(hex: string, factor: number) {
  const value = parseInt(hex.slice(1), 16);
  const channel = (shift: number) => Math.max(0, Math.min(255, Math.round(((value >> shift) & 255) * factor)));
  return `#${[16, 8, 0].map(shift => channel(shift).toString(16).padStart(2, "0")).join("")}`;
}

export class Soup {
  vertices: { x: number; y: number; z: number }[] = [];
  indices: number[] = [];
  vertex(p: P) { this.vertices.push({ x: roundCoordinate(p[0]), y: roundCoordinate(p[1]), z: roundCoordinate(p[2]) }); return this.vertices.length - 1; }
  point(index: number): P { const v = this.vertices[index]!; return [v.x, v.y, v.z]; }
  // 三角形朝向由 hint 方向校正，避免逐面推算绕序；退化三角形直接丢弃（模型校验不接受）。
  tri(a: number, b: number, c: number, hint: P) {
    const n = cross(sub(this.point(b), this.point(a)), sub(this.point(c), this.point(a)));
    if (dot(n, n) < 1e-16) return;
    if (dot(n, hint) < 0) this.indices.push(a, c, b); else this.indices.push(a, b, c);
  }
  quad(a: number, b: number, c: number, d: number, hint: P) { this.tri(a, b, c, hint); this.tri(a, c, d, hint); }
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number) {
    this.boxYaw(cx, cy, cz, sx, sy, sz, 0);
  }
  // 绕竖轴旋转 yaw 度的长方体：中心 (cx,cy,cz)，局部尺寸 (sx,sy,sz)，局部 x 轴转到 (cosθ,0,-sinθ)。
  boxYaw(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, yawDeg: number) {
    const angle = yawDeg * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
    this.boxFaces([sx, sy, sz], (x, y, z) => [cx + x * c + z * s, cy + y, cz - x * s + z * c], (x, y, z) => [x * c + z * s, y, -x * s + z * c]);
  }
  // 斜梁、窗框等共用八个角点，渲染时按直角拆分法线。位置变换包含平移，方向变换只取朝向。
  boxFaces(size: P, point: Transform, direction: Transform) {
    const hx = size[0] / 2, hy = size[1] / 2, hz = size[2] / 2;
    const at = (x: number, y: number, z: number) => this.vertex(point(x, y, z));
    const a = at(-hx, -hy, -hz), b = at(hx, -hy, -hz), c = at(hx, -hy, hz), d = at(-hx, -hy, hz);
    const e = at(-hx, hy, -hz), f = at(hx, hy, -hz), g = at(hx, hy, hz), h = at(-hx, hy, hz);
    this.quad(a, b, c, d, direction(0, -1, 0));
    this.quad(e, f, g, h, direction(0, 1, 0));
    this.quad(a, b, f, e, direction(0, 0, -1));
    this.quad(d, c, g, h, direction(0, 0, 1));
    this.quad(a, e, h, d, direction(-1, 0, 0));
    this.quad(b, f, g, c, direction(1, 0, 0));
  }
  // 筒瓦的半圆截面沿坡面走向铺设。下缘埋入瓦面，两端封口，檐下能看到逐垄的瓦当。
  tile(path: P[], lateral: P, half: number, rise: number) {
    const rows = path.map(([x, y, z]) => [-1, -.7071, 0, .7071, 1].map((offset, i) => {
      const h = i === 0 || i === 4 ? -.022 : i === 2 ? rise : rise * .7071;
      return this.vertex([x + lateral[0] * half * offset, y + h, z + lateral[2] * half * offset]);
    }));
    for (let k = 1; k < rows.length; k++) {
      const a = rows[k - 1]!, b = rows[k]!;
      for (let i = 0; i < 4; i++) this.quad(a[i]!, a[i + 1]!, b[i + 1]!, b[i]!, UP);
    }
    for (const k of [0, rows.length - 1]) {
      const row = rows[k]!, out = sub(path[k]!, path[k === 0 ? 1 : 0]!);
      for (let i = 1; i < 4; i++) this.tri(row[0]!, row[i]!, row[i + 1]!, [out[0], 0, out[2]]);
    }
  }
  // 沿路径扫掠的小管，半径逐点变化，用于脊条、戗脊与卷曲脊饰。
  sweep(path: P[], radii: number[], sides = 16) {
    if (path.length < 2) return;
    // 仅保留相邻两圈的临时数据，闭环额外记住首圈。
    let first: number[] = [], previousRing: number[] = [], previousDirs: P[] = [];
    const join = (ring: number[]) => {
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        this.quad(previousRing[i]!, previousRing[j]!, ring[j]!, ring[i]!, previousDirs[i]!);
      }
    };
    const last = path.length - 1, closed = last >= 3 && radii[0] === radii[last] && Math.hypot(...sub(path[0]!, path[last]!)) < 1e-8;
    // 闭环共用首尾截面，平面环从所在平面的法线开始。弯管沿切线传递截面，避免靠近竖直方向时突然翻面。
    let previous = closed ? norm(cross(sub(path[1]!, path[0]!), sub(path[last - 1]!, path[0]!))) : undefined;
    for (let k = 0; k < (closed ? last : path.length); k++) {
      const before = k ? k - 1 : closed ? last - 1 : 0;
      const tangent = norm(sub(path[Math.min(last, k + 1)]!, path[before]!));
      const projected: P = previous ? cross(tangent, cross(previous, tangent)) : [0, 0, 0];
      const n: P = norm(dot(projected, projected) > 1e-8 ? projected : cross(Math.abs(tangent[1]) < .9 ? UP : [1, 0, 0], tangent));
      previous = n;
      const b = cross(tangent, n), ring: number[] = [], dirs: P[] = [];
      for (let s = 0; s < sides; s++) {
        const angle = s / sides * Math.PI * 2, c = Math.cos(angle), si = Math.sin(angle);
        const dir: P = [n[0] * c + b[0] * si, n[1] * c + b[1] * si, n[2] * c + b[2] * si];
        dirs.push(dir); ring.push(this.vertex([path[k]![0] + dir[0] * radii[k]!, path[k]![1] + dir[1] * radii[k]!, path[k]![2] + dir[2] * radii[k]!]));
      }
      if (k === 0) first = ring; else join(ring);
      previousRing = ring; previousDirs = dirs;
    }
    if (closed) join(first);
  }
  sphere(center: P, radius: number, segments = 20, rings = 12) {
    let previous = [this.vertex([center[0], center[1] + radius, center[2]])];
    for (let r = 1; r <= rings; r++) {
      const angle = Math.PI * r / rings, y = center[1] + radius * Math.cos(angle), width = radius * Math.sin(angle);
      const row: number[] = [];
      for (let i = 0; i < (r === rings ? 1 : segments); i++) {
        const theta = Math.PI * 2 * i / segments;
        row.push(this.vertex([center[0] + width * Math.cos(theta), y, center[2] + width * Math.sin(theta)]));
      }
      for (let i = 0; i < segments; i++) {
        const j = (i + 1) % segments, a = previous[r === 1 ? 0 : i]!, hint = sub(this.point(a), center);
        if (r === 1) this.tri(a, row[i]!, row[j]!, hint);
        else if (r === rings) this.tri(a, row[0]!, previous[j]!, hint);
        else this.quad(a, row[i]!, row[j]!, previous[j]!, hint);
      }
      previous = row;
    }
  }
  toPart(name: string, color: string, extra: Partial<ModelPart> = {}): ModelPart | undefined {
    if (this.indices.length < 3) return undefined;
    return part(name, "mesh", color, [0, 0, 0], [1, 1, 1], [0, 0, 0], { vertices: this.vertices, indices: this.indices, ...extra });
  }
}

type Shape = { a: number; b: number; H: number; p: number; rh: number; rg: number; lift: number; kk: number; style: RoofStyle; thatch: boolean; plain: boolean };

function shapeOf(input: RoofKitInput): Shape {
  const { width, depth, style } = input, a = width / 2 + (input.overhang?.[0] ?? .6), b = depth / 2 + (input.overhang?.[1] ?? .5), H = input.rise ?? Math.max(.55, width * .2);
  const thatch = input.thatch === true, plain = input.plain === true && !thatch, tame = (value: number) => thatch ? Math.min(value, .12) : plain ? 0 : value;
  if (style === "shed") return { a, b, H, p: input.curve ?? (plain ? 1 : 1.25), rh: b, rg: b, lift: input.lift ?? tame(Math.min(.22, .04 * a + .08)), kk: 2.6, style, thatch, plain };
  if (style === "gable") return { a, b, H, p: input.curve ?? (thatch ? 1.2 : plain ? 1 : 1.6), rh: b, rg: b, lift: input.lift ?? tame(Math.min(.4, .05 * a + .14)), kk: 2.6, style, thatch, plain };
  const lift = input.lift ?? tame(Math.min(.95, .12 * a + .22));
  if (style === "hip") { const rh = Math.max(.4, b - a); return { a, b, H, p: input.curve ?? (thatch ? 1.25 : 1.7), rh: Math.min(rh, b - .8), rg: Math.min(rh, b - .8), lift, kk: 2.6, style, thatch, plain: false }; }
  const rh = Math.min(b - 1.1, Math.max(.5, b - a));
  return { a, b, H: input.rise ?? H * 1.05, p: input.curve ?? (thatch ? 1.25 : 1.6), rh, rg: rh + (b - rh) * .45, lift, kk: 2.6, style, thatch, plain: false };
}

/** 屋面上任意点的高度（局部坐标，y=0 为屋面基线），供栏杆、灯具等贴合屋面。 */
export function roofHeight(input: RoofKitInput, x: number, z: number) { return heightAt(shapeOf(input), x, z); }

// 翼角上翘量：双坡/庑殿/歇山在四角抬起；单坡只在低边（x=-a）两角抬起。
function liftAt(s: Shape, x: number, z: number) {
  const w = Math.min(1, Math.abs(z) / s.b);
  if (s.style === "shed") return s.lift * Math.pow(1 - Math.min(1, Math.max(0, (x + s.a) / (2 * s.a))), s.kk) * Math.pow(w, s.kk);
  return s.lift * Math.pow(Math.min(1, Math.abs(x) / s.a) * w, s.kk);
}

// 局部坐标：x 跨度、z 进深；y=0 为屋面基线（墙顶在 -.22）。out=false 取歇山山花墙内侧一列。
function heightAt(s: Shape, x: number, z: number, out = true) {
  const az = Math.abs(z);
  if (s.style === "shed") return s.H * Math.pow(Math.min(1, Math.max(0, (x + s.a) / (2 * s.a))), s.p) + liftAt(s, x, z);
  const u = Math.min(1, Math.abs(x) / s.a);
  let h = s.H * Math.pow(1 - u, s.p);
  if (s.rh < s.b) {
    const hip = s.style === "hip" || az > s.rg + 1e-9 || (Math.abs(az - s.rg) <= 1e-9 && out);
    if (hip) h = Math.min(h, az <= s.rh ? s.H : s.H * Math.pow(Math.max(0, 1 - (az - s.rh) / (s.b - s.rh)), s.p));
  }
  return h + liftAt(s, x, z);
}

const roofColumns = (s: Shape) => Array.from({ length: 33 }, (_, i) => s.a * Math.sin(Math.PI / 2 * (i - 16) / 16));

function buildSurface(s: Shape) {
  const xs = roofColumns(s);
  const half: { z: number; out: boolean }[] = [];
  const specials = [s.rh, s.rg].filter(v => v > .25 && v < s.b - .25);
  for (let j = 0; j <= 16; j++) { const z = s.b * (1 - Math.pow(1 - j / 16, 1.35)); if (j === 0 || j === 16 || !specials.some(v => Math.abs(v - z) < .4)) half.push({ z, out: true }); }
  if (s.style === "xieshan") half.push({ z: s.rg, out: false }, { z: s.rg, out: true }, { z: s.rh, out: true });
  else if (s.rh < s.b - .25) half.push({ z: s.rh, out: true });
  half.sort((p, q) => p.z - q.z || Number(p.out) - Number(q.out));
  const rows = [...half.filter(r => r.z > 0).reverse().map(r => ({ z: -r.z, out: r.out })), ...half];
  const soup = new Soup(), grid: number[][] = [];
  for (const row of rows) grid.push(xs.map(x => soup.vertex([x, heightAt(s, x, row.z, row.out), row.z])));
  for (let j = 0; j + 1 < rows.length; j++) {
    const vertical = Math.abs(rows[j]!.z - rows[j + 1]!.z) < 1e-9, hint: P = vertical ? [0, 0, rows[j]!.z >= 0 ? 1 : -1] : UP;
    for (let i = 0; i + 1 < xs.length; i++) soup.quad(grid[j]![i]!, grid[j + 1]![i]!, grid[j + 1]![i + 1]!, grid[j]![i + 1]!, hint);
  }
  // 周边环（逆时针看自上而下）：用于裙边、底面和檐口装饰。
  const nz = rows.length, nx = xs.length, ring: [number, number][] = [];
  for (let i = 0; i < nx; i++) ring.push([i, 0]);
  for (let j = 1; j < nz; j++) ring.push([nx - 1, j]);
  for (let i = nx - 2; i >= 0; i--) ring.push([i, nz - 1]);
  for (let j = nz - 2; j >= 1; j--) ring.push([0, j]);
  const edge = ring.map(([i, j]) => { const x = xs[i]!, z = rows[j]!.z, y = heightAt(s, x, z, rows[j]!.out); return { x, y, z, bottom: Math.min(y - .08, -.25 + liftAt(s, x, z)) }; });
  // 裙边共用屋面与底面的边界。
  const skirtTop = ring.map(([i, j]) => grid[j]![i]!), skirtBottom = edge.map(e => soup.vertex([e.x, e.bottom, e.z])), center = soup.vertex([0, -.25, 0]);
  for (let k = 0; k < edge.length; k++) {
    const n = (k + 1) % edge.length, here = edge[k]!, outward: P = norm([Math.abs(here.x) >= s.a - 1e-6 ? Math.sign(here.x) : 0, 0, Math.abs(here.z) >= s.b - 1e-6 ? Math.sign(here.z) : 0]);
    soup.quad(skirtTop[k]!, skirtTop[n]!, skirtBottom[n]!, skirtBottom[k]!, outward);
    soup.tri(center, skirtBottom[k]!, skirtBottom[n]!, [0, -1, 0]);
  }
  return { soup, edge, xs, rows };
}

const tileSpacing = (s: Shape) => (s.thatch ? 1.3 : 1) * Math.max(.36, Math.min(.5, s.a / 10));

function ribSoups(s: Shape) {
  const soups: Soup[] = [new Soup()];
  const spacing = tileSpacing(s), half = s.thatch ? .11 : s.plain ? .06 : .085, tall = s.thatch ? .07 : s.plain ? .045 : .11;
  const rib = (path: P[], lateral: P) => {
    if (path.length < 2) return;
    let soup = soups[soups.length - 1]!;
    if (soup.vertices.length >= meshBatchSize) soups.push(soup = new Soup());
    soup.tile(path, lateral, half, tall);
  };
  const samples = 12;
  // 左右两坡：沿 x 向脊线爬升，垄间沿 z 排布；翼角区止于戗脊交线。
  const zCount = Math.max(1, Math.floor((s.b - .35) / spacing));
  if (s.plain) {
    // 平直坡屋面：沿脊线方向一行行横向瓦行，近坡口密、近脊稀的差别忽略，取等距。
    const courseSpacing = Math.max(.28, Math.min(.42, s.a / 12)), zEnd = s.b - .22, lines: number[] = [];
    if (s.style === "shed") { const lo = -s.a * .96, hi = s.a - .35, count = Math.max(2, Math.floor((hi - lo) / courseSpacing)); for (let n = 0; n < count; n++) lines.push(lo + (hi - lo) * (n + .5) / count); }
    else { const hi = s.a * .96, lo = .45, count = Math.max(2, Math.floor((hi - lo) / courseSpacing)); for (let n = 0; n < count; n++) { const x = hi - (hi - lo) * (n + .5) / count; lines.push(x, -x); } }
    for (const x of lines) rib([-zEnd, 0, zEnd].map(z => [x, heightAt(s, x, z) + .01, z] as P), [1, 0, 0]);
    return soups;
  }
  if (s.style === "shed") {
    // 单坡：自低边向靠墙高边一条条爬升
    for (let n = -zCount; n <= zCount; n++) {
      const z = n * (s.b - .35) / zCount, startX = -s.a * .97, endX = s.a - .3;
      rib(Array.from({ length: samples }, (_, k) => { const x = startX + (endX - startX) * k / (samples - 1); return [x, heightAt(s, x, z) + .015, z] as P; }), [0, 0, 1]);
    }
    return soups;
  }
  for (let n = -zCount; n <= zCount; n++) {
    const z = n * spacing * (s.b - .35) / (zCount * spacing) , az = Math.abs(z);
    for (const side of [-1, 1]) {
      const startX = side * s.a * .97;
      let endU = .06;
      if (s.rh < s.b && az > s.rh && (s.style === "hip" || az > s.rg)) endU = Math.max(endU, (az - s.rh) / (s.b - s.rh));
      const endX = side * (s.a * endU + .3);
      if (Math.abs(startX - endX) < .5) continue;
      rib(Array.from({ length: samples }, (_, k) => { const x = startX + (endX - startX) * k / (samples - 1); return [x, heightAt(s, x, z) + .015, z] as P; }), [0, 0, 1]);
    }
  }
  // 前后两坡（歇山/庑殿）：沿 z 向脊端爬升。
  if (s.rh < s.b) {
    const xCount = Math.max(1, Math.floor((s.a - .35) / spacing));
    for (let n = -xCount; n <= xCount; n++) {
      const x = n * (s.a - .35) / xCount, u = Math.abs(x) / s.a;
      for (const side of [-1, 1]) {
        const startZ = side * s.b * .97, creaseZ = side * (s.rh + u * (s.b - s.rh) + .3), topZ = s.style === "xieshan" ? side * (s.rg + .25) : side * (s.rh + .25);
        const endZ = Math.abs(creaseZ) < Math.abs(topZ) ? topZ : creaseZ;
        if (Math.abs(startZ - endZ) < .5) continue;
        rib(Array.from({ length: samples }, (_, k) => { const z = startZ + (endZ - startZ) * k / (samples - 1); return [x, heightAt(s, x, z) + .015, z] as P; }), [1, 0, 0]);
      }
    }
  }
  return soups;
}

function edgeTrim(s: Shape, edge: { x: number; y: number; z: number }[], recessed: boolean) {
  const soup = new Soup();
  // 檐口缘板：沿屋面周边抬起一圈，向外略探。
  const drop = s.thatch ? .34 : s.plain ? .16 : .25, lip = s.thatch ? .14 : s.plain ? .03 : .1, reach = s.thatch ? .12 : s.plain ? .05 : .08;
  const sections = edge.map(e => {
    const out: P = norm([Math.abs(e.x) >= s.a - 1e-6 ? Math.sign(e.x) : 0, 0, Math.abs(e.z) >= s.b - 1e-6 ? Math.sign(e.z) : 0]);
    const inX = e.x - out[0] * .4, inZ = e.z - out[2] * .4;
    const at = (offset: number, h: number) => soup.vertex([e.x + out[0] * offset, e.y + h, e.z + out[2] * offset]);
    const low = at(reach, -drop), top = at(reach, lip);
    const front = recessed ? [low, at(.035, -.17), at(.035, .04), top] : [low, top];
    return { front, top, inner: soup.vertex([inX, heightAt(s, inX, inZ) + lip - .01, inZ]), out, high: s.style === "shed" && e.x >= s.a - 1e-6 };
  });
  for (let k = 0; k < sections.length; k++) {
    const a = sections[k]!, b = sections[(k + 1) % sections.length]!;
    if (a.high || b.high) continue;
    for (let i = 1; i < a.front.length; i++) soup.quad(a.front[i - 1]!, a.front[i]!, b.front[i]!, b.front[i - 1]!, a.out);
    soup.quad(a.top, a.inner, b.inner, b.top, UP);
  }
  return soup;
}

// 瓦当按瓦垄的间距落在封檐板的凹槽内，沿翼角弧线抬起，外缘不超过原檐口。
function addTileEnds(soup: Soup, s: Shape) {
  const spacing = tileSpacing(s);
  function row(acrossX: boolean, side: number) {
    const span = (acrossX ? s.a : s.b) - .35;
    const count = Math.max(1, Math.floor(span / spacing));
    const out: P = acrossX ? [0, 0, side] : [side, 0, 0];
    for (let i = -count; i <= count; i++) {
      const x = acrossX ? span * i / count : s.a * side;
      const z = acrossX ? s.b * side : span * i / count;
      const y = heightAt(s, x, z) - .065;
      const center = soup.vertex([x + out[0] * .079, y, z + out[2] * .079]);
      const ring = Array.from({ length: 8 }, (_, k) => {
        const t = Math.cos(k * Math.PI / 4) * .083;
        return soup.vertex([x + out[0] * .028 + out[2] * t, y + Math.sin(k * Math.PI / 4) * .083, z + out[2] * .028 + out[0] * t]);
      });
      for (let k = 0; k < ring.length; k++) soup.tri(center, ring[k]!, ring[(k + 1) % ring.length]!, out);
    }
  }
  for (const side of [-1, 1]) {
    row(false, side);
    if (s.rh < s.b) row(true, side);
  }
}

function ridgeWork(s: Shape, spire = false) {
  const soup = new Soup();
  if (s.style === "shed") {
    // 靠墙高边：压顶泛水条
    soup.box(s.a - .14, s.H + .05, 0, s.thatch ? .36 : .3, s.thatch ? .24 : .16, s.b * 2 - .1);
    return soup;
  }
  const ridgeHalf = s.style === "gable" ? s.b - .05 : s.style === "xieshan" ? s.rg : Math.max(.3, s.rh);
  if (s.plain) {
    // 平直屋面：一道扣脊瓦，不加鸱吻
    soup.box(0, s.H + .05, 0, .34, .12, ridgeHalf * 2 + .06);
    return soup;
  }
  if (s.thatch) {
    // 草顶：脊上压一道粗大的草束，两端略下垂；戗脊处用细一些的草束收口
    soup.sweep([[0, s.H + .02, -ridgeHalf - .12], [0, s.H + .16, -ridgeHalf + .1], [0, s.H + .2, 0], [0, s.H + .16, ridgeHalf - .1], [0, s.H + .02, ridgeHalf + .12]], [.2, .26, .27, .26, .2]);
    if (s.style !== "gable") for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const startZ = s.style === "xieshan" ? s.rg : s.rh, path: P[] = [], radii: number[] = [];
      for (let k = 0; k <= 14; k++) { const t = k / 14, z = startZ + (s.b - startZ) * t, x = s.a * (z - s.rh) / (s.b - s.rh); path.push([sx * x, heightAt(s, x, z) + .06, sz * z]); radii.push(.15 - .05 * t); }
      soup.sweep(path, radii);
    }
    return soup;
  }
  soup.box(0, s.H + .06, 0, s.style === "gable" ? .62 : .54, .2, ridgeHalf * 2 + .16);
  soup.box(0, s.H + .24, 0, s.style === "gable" ? .4 : .34, .2, ridgeHalf * 2);
  soup.tile([[0, s.H + .34, -ridgeHalf], [0, s.H + .34, ridgeHalf]], [1, 0, 0], .15, .105);
  // 戗脊：从脊端（歇山为山花墙底角）沿交线下行至翼角，并随翼角上翘。
  if (s.style !== "gable") {
    const startZ = s.style === "xieshan" ? s.rg : s.rh;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const path: P[] = [], radii: number[] = [];
      for (let k = 0; k <= 16; k++) {
        const t = k / 16, z = startZ + (s.b - startZ) * t, x = s.a * (z - s.rh) / (s.b - s.rh);
        path.push([sx * x, heightAt(s, x, z) + .07, sz * z]); radii.push(.1 - .035 * t);
      }
      soup.sweep(path, radii);
      // 翼角卷头
      const c = path[path.length - 1]!, d = norm([sx, 0, sz]);
      soup.sweep([[c[0], c[1], c[2]], [c[0] + d[0] * .16, c[1] + .16, c[2] + d[2] * .16], [c[0] + d[0] * .3, c[1] + .38, c[2] + d[2] * .3], [c[0] + d[0] * .3, c[1] + .58, c[2] + d[2] * .3], [c[0] + d[0] * .18, c[1] + .64, c[2] + d[2] * .18]], [.06, .052, .045, .036, .025]);
    }
  }
  if (spire) {
    // 攒尖宝顶：仰莲座、宝珠与刹尖。
    soup.box(0, s.H + .3, 0, .62, .16, .62);
    soup.sphere([0, s.H + .62, 0], .26);
    soup.sweep([[0, s.H + .8, 0], [0, s.H + 1.15, 0], [0, s.H + 1.55, 0]], [.09, .06, .015]);
  }
  // 鸱吻：脊端上卷，向脊心回勾；小屋面按比例缩小。
  const fs = Math.min(1, Math.max(.5, s.b / 3.4));
  for (const sz of spire ? [] : [-1, 1]) {
    const z0 = sz * ridgeHalf, y0 = s.H + .26;
    soup.sweep([[0, y0, z0], [0, y0 + .22 * fs, z0 + sz * .05 * fs], [0, y0 + .44 * fs, z0 + sz * .12 * fs], [0, y0 + .62 * fs, z0 + sz * .08 * fs], [0, y0 + .7 * fs, z0 - sz * .06 * fs], [0, y0 + .62 * fs, z0 - sz * .17 * fs], [0, y0 + .5 * fs, z0 - sz * .13 * fs]], [.12, .105, .095, .08, .068, .052, .034].map(r => r * fs));
  }
  return soup;
}

function gableFaces(s: Shape) {
  const soup = new Soup();
  if (s.style !== "xieshan") return soup;
  for (const sz of [-1, 1]) {
    // 山花：歇山脊端的竖直三角墙，沿坡线逐段取点，外移 2cm 避免与屋面共面闪烁。
    const z = sz * (s.rg + .02), xs = Array.from({ length: 17 }, (_, i) => s.a * i / 16);
    const spans = xs.map(x => ({ x, top: heightAt(s, x, sz * s.rg, false), bottom: heightAt(s, x, sz * s.rg, true) }));
    for (const side of [-1, 1]) for (let i = 0; i + 1 < spans.length; i++) {
      const p = spans[i]!, q = spans[i + 1]!;
      if (p.top - p.bottom < .02 && q.top - q.bottom < .02) continue;
      soup.quad(soup.vertex([side * p.x, p.bottom, z]), soup.vertex([side * q.x, q.bottom, z]), soup.vertex([side * q.x, q.top - .02, z]), soup.vertex([side * p.x, p.top - .02, z]), [0, 0, sz]);
    }
  }
  return soup;
}

// 双坡山墙：屋面端部实心三角面外贴一层墙色板，板顶留出檐口缘板的高度。
function gableWalls(s: Shape) {
  const soup = new Soup();
  if (s.style !== "gable" && s.style !== "shed") return soup;
  const xs = roofColumns(s);
  for (const sz of [-1, 1]) {
    const z = sz * (s.b + .012), row = xs.map(x => {
      const top = heightAt(s, x, sz * s.b) - (s.thatch ? .36 : .26), bottom = -.25 + liftAt(s, x, sz * s.b) + .02;
      return [soup.vertex([x, bottom, z]), soup.vertex([x, Math.max(top, bottom + .05), z])] as const;
    });
    for (let i = 0; i + 1 < row.length; i++) soup.quad(row[i]![0], row[i + 1]![0], row[i + 1]![1], row[i]![1], [0, 0, sz]);
  }
  return soup;
}

export const lanternPaper = { color: "#d84224", finish: { emissive: "#ff7025", emissiveIntensity: .48, roughness: .72 } };

// 八片弧形灯纸在灯骨处断开，暗色骨架与灯纸共用接缝，不叠加共面薄片。
export function paperLantern(paper: Soup, frame: Soup, [x, y, z]: P, r: number, cord: number) {
  const profile = [[-.86, .54], [-.67, .85], [-.37, .97], [0, 1], [.37, .97], [.67, .85], [.86, .54]] as const;
  const seam = (soup: Soup, angle: number) => profile.map(([h, width]) =>
    soup.vertex([x + r * width * Math.cos(angle), y + r * h, z + r * width * Math.sin(angle)]));
  function strip(soup: Soup, a: number[], b: number[], angle: number) {
    const out: P = [Math.cos(angle), 0, Math.sin(angle)];
    for (let i = 1; i < a.length; i++) soup.quad(a[i - 1]!, b[i - 1]!, b[i]!, a[i]!, out);
  }
  for (let i = 0; i < 8; i++) {
    const angle = (i - .5) * Math.PI / 4;
    strip(frame, seam(frame, angle - .033), seam(frame, angle + .033), angle);
    const mid = seam(paper, angle + Math.PI / 8);
    strip(paper, seam(paper, angle + .033), mid, angle + Math.PI / 16);
    strip(paper, mid, seam(paper, angle + Math.PI / 4 - .033), angle + 3 * Math.PI / 16);
  }
  // 上下收口，吊灯另加绳结和下垂的流苏；坐灯底部直接接灯座。
  for (const s of [-1, 1]) {
    frame.sweep([.8, .85, .95, 1].map<P>(h => [x, y + s * r * h, z]), [.49, .66, .66, 0].map(v => v * r), 10);
  }
  if (cord > 0) {
    frame.box(x, y + r + cord / 2, z, .018, cord + .01, .018);
    frame.sweep([.95, 1.12, 1.22, 1.64, 1.65].map<P>(h => [x, y - r * h, z]), [.04, .105, .06, .14, 0].map(v => v * r), 6);
  }
}

export function chooseStyle(width: number, depth: number): RoofStyle {
  const aspect = depth / width;
  if (width < 3.2) return "gable";
  if (aspect <= 1.45 && width >= 4.5) return "xieshan";
  if (aspect <= 1.9) return "hip";
  return "gable";
}

export function roofKitParts(input: RoofKitInput): ModelPart[] {
  const s = shapeOf(input);
  const trim = input.trimColor ?? "#b5a584";
  const surface = buildSurface(s);
  const fascia = edgeTrim(s, surface.edge, !!input.eaveTiles);
  if (input.eaveTiles) addTileEnds(surface.soup, s);
  const lamps = new Soup();
  if (input.lanterns !== false && !input.thatch && input.style !== "gable" && input.style !== "shed" && input.width >= 4.5) {
    const x = s.a - .22, z = s.b - .22, y = s.lift - .56;
    const cord = Math.max(.02, Math.min(.22, heightAt(s, x, z) - .03 - (y + .16)));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      paperLantern(lamps, fascia, [sx * x, y, sz * z], .16, cord);
    }
  }
  const body = surface.soup.toPart("曲面瓦屋顶", input.color, { roughness: .85 });
  if (!body) return [];
  const named = (value: ModelPart | undefined) => { if (value && input.label) value.name = `${input.label}${value.name}`; return value; };
  const parts: (ModelPart | undefined)[] = [
    named(body),
    named(fascia.toPart("檐口缘板", trim, { roughness: .8 })),
    named(ridgeWork(s, input.spire).toPart("屋脊戗脊与鸱吻", trim, { roughness: .8 })),
  ];
  parts.push(named(gableFaces(s).toPart("歇山山花板", "#cfc5ad", { roughness: .9 })));
  if (input.gableWall) parts.push(named(gableWalls(s).toPart("悬山山墙", input.gableWall, { roughness: .92 })));
  if (input.ribs !== false) for (const soup of ribSoups(s)) parts.push(named(soup.toPart("瓦垄", shade(input.color, 1.1), { roughness: .85 })));
  parts.push(named(lamps.toPart("檐角宫灯", lanternPaper.color, lanternPaper.finish)));
  return parts.filter((value): value is ModelPart => value !== undefined);
}
