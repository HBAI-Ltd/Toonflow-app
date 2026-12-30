import type { ModelPart } from "../assetModelParts";
import type { AssetTheme } from "../sceneDocument";
import { Builder } from "./chineseArchKit";
import { design, type ArchitecturePrototype } from "./structures";
import type { P } from "./ruinKit";
import { paintParts } from "./whiteboxPalette";

// 建筑白模库的共用套件：以构件截面和真实的开口表达比例、结构及进深；统一尺度、轴向和材质组，便于检索和拼装。
// 约定（单位 m）：
//   层高 3.0 = 楼板 0.2 + 净高 2.8；第 k 层楼板占 y∈[3k, 3k+0.2]，墙从 3k+0.2 立到 3k+3.0；
//   平面模数 3.0，承重墙厚 0.2、隔墙厚 0.1，墙中心线落在 3m 格线上；
//   原点在平面中心、底面 y=0，+z 是正面（外立面、镜头一侧），+x 向右；
//   标准洞口：单门 1.0×2.1，双开门 1.8×2.1，窗 1.5×1.5（窗台 0.9），落地窗 2.4×2.4（窗台 0.1）；
//   楼梯踏步高 FH/18、宽 0.28、梯段净宽 1.2。
export const FH = 3.0, SLAB = .2, CLEAR = 2.8, WT = .2, PT = .1, RISE = FH / 18, RUN = .28, DEG = Math.PI / 180;

export type Rect = [number, number, number, number];
export type Op = { c: number; w: number; h: number; sill: number; glass: boolean; swing?: -1 | 1 };
export const door = (c: number, w = 1.0, h = 2.1): Op => ({ c, w, h, sill: 0, glass: false });
export const win = (c: number, w = 1.5, h = 1.5, sill = .9): Op => ({ c, w, h, sill, glass: true });

const finishers: [RegExp, (b: WB) => void][] = [];
/** 登记收尾细化：素材名称匹配 re 时，在素材建好之后调用 f 追加异形素材的专用细部。 */
export const addFinish = (re: RegExp, f: (b: WB) => void) => { finishers.push([re, f]); };
export function buildWhitebox<B extends WB>(name: string, b: B, build: (b: B) => void): ModelPart[] {
  build(b);
  for (const [re, finish] of finishers) if (re.test(name)) finish(b);
  return paintParts(b.parts(), name);
}

export class WB extends Builder {
  constructor() {
    super();
    this.group("wall", "墙体", "#dcdad4", { roughness: .95 }).group("floor", "楼板", "#bab8b2", { roughness: .95 }).group("struct", "柱梁", "#a4a29c", { roughness: .9 })
      .group("stair", "楼梯", "#cfcdc7", { roughness: .95 }).group("rail", "栏杆", "#8a8883", { roughness: .8 }).group("roof", "屋面", "#8d8b86", { roughness: .95 })
      .group("glass", "玻璃", "#b9cfdc", { roughness: .2, opacity: .4 }).group("equip", "设备", "#7c7a75", { roughness: .8 }).group("seat", "座席", "#c4c2bc", { roughness: .95 })
      .group("furn", "家具", "#c9c7c1", { roughness: .95 }).group("ceil", "天花板", "#e4e2dc", { roughness: .95 }).group("rig", "灯位格栅", "#6a6864", { roughness: .7, metalness: .3 }).group("cyc", "环幕", "#f0efe9", { roughness: .95 })
      .group("frame", "窗框", "#f2f0ea", { roughness: .7 }).group("door", "门扇", "#8a6a4b", { roughness: .85 }).group("trim", "线脚", "#d6d1c4", { roughness: .9 });
  }
  /** 墙：沿 x（z=fixed）或沿 z（x=fixed）从 from 到 to，底 y0、高 h、厚 t；ops 是洞口，窗洞补一片薄玻璃。 */
  wall(axis: "x" | "z", fixed: number, from: number, to: number, y0: number, h: number, t: number, ops: Op[] = [], key = "wall") {
    const seg = (a: number, e: number, ya: number, yb: number) => {
      if (e - a < .01 || yb - ya < .01) return;
      const m = (a + e) / 2, ym = (ya + yb) / 2;
      if (axis === "x") this.box(key, m, ym, fixed, e - a, yb - ya, t); else this.box(key, fixed, ym, m, t, yb - ya, e - a);
    };
    let cur = from;
    for (const o of [...ops].sort((p, q) => p.c - q.c)) {
      if (o.c + o.w / 2 <= from + .001 || o.c - o.w / 2 >= to - .001) continue;
      const a = Math.max(from, o.c - o.w / 2), e = Math.min(to, o.c + o.w / 2);
      seg(cur, a, y0, y0 + h); seg(a, e, y0, y0 + o.sill); seg(a, e, y0 + o.sill + o.h, y0 + h);
      if (o.glass) { const m = (a + e) / 2, ym = y0 + o.sill + o.h / 2; if (axis === "x") this.box("glass", m, ym, fixed, e - a, o.h, .03); else this.box("glass", fixed, ym, m, .03, o.h, e - a); }
      cur = Math.max(cur, e);
    }
    seg(cur, to, y0, y0 + h);
    this.dress(axis, fixed, from, to, y0, h, t, ops, key);
  }
  /** 将线脚的标高、半宽截面沿墙挤出，斜面和出檐用同一条边界，端面按层封口。 */
  private mould(key: string, axis: "x" | "z", fixed: number, from: number, to: number, profile: [number, number][]) {
    if (to <= from) return;
    const soup = this.soup(key), x = axis === "x";
    const at = (u: number, y: number, v: number) => soup.vertex(x ? [u, y, fixed + v] : [fixed + v, y, u]);
    const sections = profile.map(([y, r]) => [at(from, y, -r), at(to, y, -r), at(to, y, r), at(from, y, r)] as const);
    const directions: P[] = x ? [[0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0]] : [[-1, 0, 0], [0, 0, 1], [1, 0, 0], [0, 0, -1]];
    for (let k = 1; k < sections.length; k++) {
      const a = sections[k - 1]!, b = sections[k]!;
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        soup.quad(a[i]!, a[j]!, b[j]!, b[i]!, directions[i]!);
      }
    }
    soup.quad(...sections[0]!, [0, -1, 0]);
    soup.quad(...sections[sections.length - 1]!, [0, 1, 0]);
  }
  /** 窗框、中梃、窗台线脚、门套和外墙门扇。外门向外敞开，保持室内通畅。 */
  private dress(axis: "x" | "z", fixed: number, from: number, to: number, y0: number, h: number, t: number, ops: Op[], key: string) {
    const bx = (k: string, u: number, y: number, du: number, dy: number, dn: number, off = 0) => { if (axis === "x") this.box(k, u, y, fixed + off, du, dy, dn); else this.box(k, fixed + off, y, u, dn, dy, du); };
    for (const o of ops) {
      if (o.c + o.w / 2 <= from + .001 || o.c - o.w / 2 >= to - .001) continue;
      const a = Math.max(from, o.c - o.w / 2), e = Math.min(to, o.c + o.w / 2), w = e - a, c = (a + e) / 2, ya = y0 + o.sill, yb = ya + o.h;
      if (w < .5 || o.h < .5) continue;
      if (o.glass) {
        const f = .06, d = Math.min(t, .14), ym = (ya + yb) / 2;
        // 压条嵌在窗框内沿，保留原来的洞口净宽、净高和框体总厚度。
        const bead = .018;
        bx("frame", a + f - bead / 2, ym, bead, o.h - 2 * f, d);
        bx("frame", e - f + bead / 2, ym, bead, o.h - 2 * f, d);
        bx("frame", c, ya + f - bead / 2, w - 2 * f + bead * 2, bead, d);
        bx("frame", c, yb - f + bead / 2, w - 2 * f + bead * 2, bead, d);
        const outer = f - bead;
        bx("frame", a + outer / 2, ym, outer, o.h, d * .85);
        bx("frame", e - outer / 2, ym, outer, o.h, d * .85);
        bx("frame", c, ya + outer / 2, w - 2 * outer, outer, d * .85);
        bx("frame", c, yb - outer / 2, w - 2 * outer, outer, d * .85);
        if (w > 1.1) bx("frame", c, ym, .035, o.h - 2 * f, .05);
        if (o.h > 1.3) bx("frame", c, ym, w - 2 * f, .035, .044);
        if (o.sill > .3) {
          const r = t / 2;
          this.mould("trim", axis, fixed, a - .12, e + .12, [[ya - .12, r + .018], [ya - .065, r + .12], [ya - .016, r + .12], [ya + .005, r + .012]]);
          if (t >= .18 && h >= 2.4) {
            for (const u of [a - .046, e + .046]) bx("trim", u, ym, .092, o.h, t + .092);
            if (yb + .15 < y0 + h) this.mould("trim", axis, fixed, a - .13, e + .13, [[yb, r + .045], [yb + .07, r + .05], [yb + .115, r + .096], [yb + .15, r + .096]]);
          }
        }
      } else if (o.sill < .05 && o.h >= 1.8 && w <= 3.3) {
        const f = .08, dd = t + .04;
        bx("frame", a - f / 2 - .003, y0 + o.h / 2, f, o.h, dd); bx("frame", e + f / 2 + .003, y0 + o.h / 2, f, o.h, dd);
        if (o.h + f <= h) {
          const top = y0 + o.h, r = dd / 2;
          this.mould("frame", axis, fixed, a - f - .003, e + f + .003, [[top, r], [top + .04, r], [top + .062, r + .022], [top + f, r + .022]]);
        }
        if (t >= .19) {
          const leafThickness = .045, ext = o.swing ?? (fixed > 0 ? 1 : -1);
          const leaf = (hu: number, len: number) => {
            const pivot = t / 2 + .02;
            bx("door", hu, y0 + o.h / 2, leafThickness, o.h - .06, len, ext * (pivot + len / 2));
            // 框梃与中横档在薄门板两侧出线，开扇后的侧面也能看清镶板。
            for (const n of [.067, len - .067]) bx("door", hu, y0 + o.h / 2, .064, o.h - .06, .114, ext * (pivot + n));
            for (const n of [.13, o.h * .42, o.h - .1]) bx("door", hu, y0 + n, .064, n === .13 ? .2 : .13, len - .248, ext * (pivot + len / 2));
            const handle = ext * (pivot + len - .09), y = y0 + Math.min(1, o.h * .48);
            bx("frame", hu, y, .115, .034, .034, handle);
            for (const side of [-1, 1]) bx("frame", hu + side * .057, y, .021, .024, .12, handle - ext * .05);
          };
          if (w >= 1.5) {
            leaf(a + leafThickness / 2, w / 2 - .03);
            leaf(e - leafThickness / 2, w / 2 - .03);
          } else leaf(c < (from + to) / 2 ? e - leafThickness / 2 : a + leafThickness / 2, w - .03);
        }
      }
    }
    if (key === "wall" && h >= 2.5) {
      const sorted = [...ops].sort((p, q) => p.c - q.c);
      const run = (yc: number, hh: number, dep: number, blocked: (o: Op) => boolean) => {
        let cur = from;
        const put = (a: number, e: number) => {
          if (e - a <= .05) return;
          const base = yc - hh / 2, top = yc + hh / 2, rim = dep / 2;
          const profile: [number, number][] = base > y0 + 1
            ? [[base, t / 2 + .01], [base + .052, rim - .022], [base + .065, rim - .022], [base + .086, rim], [top, rim]]
            : [[base, rim], [top - .058, rim], [top - .028, rim * .95], [top - .024, rim + .008], [top - .008, rim + .008], [top, t / 2]];
          this.mould("trim", axis, fixed, a + .004, e - .004, profile);
        };
        for (const o of sorted) { if (!blocked(o)) continue; const a = Math.max(from, o.c - o.w / 2), e = Math.min(to, o.c + o.w / 2); if (e <= a) continue; put(cur, a); cur = Math.max(cur, e); }
        put(cur, to);
      };
      if (t >= .19) { run(y0 + .22, .44, t + .06, o => o.sill < .44); run(y0 + h - .06, .14, t + .12, o => o.sill + o.h > h - .14); } else run(y0 + .06, .12, t + .02, o => o.sill < .12);
    }
    // 低墙（女儿墙、矮墙栏板、院墙、窗台围护）墙顶补压顶石。
    if (key === "wall" && h < 2.5 && h >= .35 && t >= .09 && !ops.length) {
      const top = y0 + h, r = t / 2;
      this.mould("trim", axis, fixed, from - .02, to + .02, [[top - .045, r + .01], [top + .005, r + .056], [top + .04, r + .056], [top + .06, r + .034]]);
    }
  }
  /** 楼板：顶面标高 yTop、厚 t，可挖一个或几个矩形洞 [x0,z0,x1,z1]（楼梯、电梯井）。 */
  slab(x0: number, z0: number, x1: number, z1: number, yTop: number, t = SLAB, hole?: Rect | Rect[], key = "floor") {
    const y = yTop - t / 2;
    let pieces: Rect[] = [[x0, z0, x1, z1]];
    for (const h of hole ? (Array.isArray(hole[0]) ? hole as Rect[] : [hole as Rect]) : []) pieces = pieces.flatMap(([a, c, d, g]) => {
      const [hx0, hz0, hx1, hz1] = h;
      if (hx1 <= a || hx0 >= d || hz1 <= c || hz0 >= g) return [[a, c, d, g] as Rect];
      return ([[a, c, d, Math.max(c, hz0)], [a, Math.min(g, hz1), d, g], [a, Math.max(c, hz0), Math.max(a, hx0), Math.min(g, hz1)], [Math.min(d, hx1), Math.max(c, hz0), d, Math.min(g, hz1)]] as Rect[]).filter(r => r[2] - r[0] > .01 && r[3] - r[1] > .01);
    });
    for (const [a, c, d, g] of pieces) this.box(key, (a + d) / 2, y, (c + g) / 2, d - a, t, g - c);
  }
  col(x: number, z: number, y0: number, y1: number, s = .4, key = "struct") {
    if (key !== "struct" || s < .3 || y1 - y0 < 1.8) {
      this.box(key, x, (y0 + y1) / 2, z, s, y1 - y0, s);
      return;
    }
    // 方柱保留轴线和柱宽，切角贯穿柱身，柱头向托板方向放大。
    const soup = this.soup(key);
    const ring = (y: number, r: number) => {
      const c = s * .09;
      return [[-r + c, -r], [r - c, -r], [r, -r + c], [r, r - c], [r - c, r], [-r + c, r], [-r, r - c], [-r, -r + c]].map(([dx, dz]) => soup.vertex([x + dx!, y, z + dz!]));
    };
    const levels = [ring(y0 + .1, s * .594), ring(y0 + .21, s * .5), ring(y1 - .31, s * .5), ring(y1 - .095, s * .61)];
    for (let k = 1; k < levels.length; k++) for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8, a = levels[k - 1]!, b = levels[k]!, p = soup.point(a[i]!);
      soup.quad(a[i]!, a[j]!, b[j]!, b[i]!, [p[0] - x, 0, p[2] - z]);
    }
    this.box("trim", x, y0 + .055, z, s * 1.25, .11, s * 1.25);
    this.box("trim", x, y1 - .05, z, s * 1.25, .1, s * 1.25);
  }
  /** 圆柱与多边形柱。 */
  cyl(key: string, x: number, z: number, y0: number, y1: number, r: number, sides = 12) {
    this.cylBase(key, x, z, y0, y1, r, sides);
    if (key === "struct" && r >= .14 && y1 - y0 >= 1.8) {
      const section = (levels: [number, number][]) => this.soup("trim").sweep(levels.map(([y]): P => [x, y, z]), levels.map(([, factor]) => r * factor), sides < 10 ? sides : 24);
      this.cylBase("trim", x, z, y0, y0 + .083, r * 1.3, sides);
      section([[y0 + .08, 1.23], [y0 + .12, 1.29], [y0 + .17, 1.26], [y0 + .2, 1.14], [y0 + .235, 1.12], [y0 + .26, .99]]);
      section([[y1 - .32, .99], [y1 - .29, 1.1], [y1 - .24, 1.07], [y1 - .16, 1.18], [y1 - .09, 1.28]]);
      this.box("trim", x, y1 - .05, z, r * 2.6, .1, r * 2.6);
    }
  }
  private cylBase(key: string, x: number, z: number, y0: number, y1: number, r: number, sides: number) {
    // 五、六、八边形保留棱线，细小圆饰按直径适当减小分段密度。
    const smooth = sides >= 10;
    // 端盖与侧壁共用上下两圈顶点，渲染时按面夹角拆分硬边。
    const count = smooth ? Math.ceil(sides * (r >= .05 ? 8 / 3 : 4 / 3)) * 2 : sides;
    const s = this.soup(key);
    // 从圆心封口，避免从边缘拉出的细长三角形取整后退化。
    const base = s.vertex([x, y0, z]), cap = s.vertex([x, y1, z]);
    const ring = Array.from({ length: count }, (_, i) => {
      const angle = i / count * Math.PI * 2, dx = Math.cos(angle), dz = Math.sin(angle);
      const bottom: P = [x + dx * r, y0, z + dz * r], top: P = [bottom[0], y1, bottom[2]];
      return { lower: s.vertex(bottom), upper: s.vertex(top), dx, dz };
    });
    for (let i = 0; i < count; i++) {
      const a = ring[i]!, b = ring[(i + 1) % count]!;
      const lower = smooth ? b.lower : s.vertex(s.point(b.lower));
      const upper = smooth ? b.upper : s.vertex(s.point(b.upper));
      const outward: P = [a.dx + b.dx, 0, a.dz + b.dz];
      // 交替对角线，让相邻侧面对同一列上下顶点的法线权重一致。
      if (i % 2) s.quad(lower, upper, a.upper, a.lower, outward);
      else s.quad(a.lower, lower, upper, a.upper, outward);
      s.tri(base, a.lower, b.lower, [0, -1, 0]);
      s.tri(cap, a.upper, b.upper, [0, 1, 0]);
    }
  }
  /** 回转薄壳按径向给定壁厚，内外层分开绕制。半径在喉部由缩小改为放大时法线仍指向塔外。 */
  shellOfRevolution(key: string, profile: [number, number][], thickness: number, count: number) {
    const soup = this.soup(key);
    const rows = profile.map(([y, radius]) => Array.from({ length: count }, (_, i) => {
      const angle = (i - .5) * Math.PI * 2 / count, dx = Math.sin(angle), dz = Math.cos(angle);
      const at = (r: number) => soup.vertex([dx * r, y, dz * r]);
      return { dx, dz, outer: at(radius), inner: at(radius - thickness) };
    }));
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      for (let k = 1; k < rows.length; k++) {
        const a = rows[k - 1]![i]!, b = rows[k - 1]![j]!, c = rows[k]![j]!, d = rows[k]![i]!;
        soup.quad(a.outer, b.outer, c.outer, d.outer, [a.dx, 0, a.dz]);
        soup.quad(a.inner, b.inner, c.inner, d.inner, [-a.dx, 0, -a.dz]);
        if (k === 1) soup.quad(a.inner, b.inner, b.outer, a.outer, [0, -1, 0]);
        if (k === rows.length - 1) soup.quad(c.inner, d.inner, d.outer, c.outer, [0, 1, 0]);
      }
    }
  }
  /** 梁下凹弧形托臂。根部埋入支柱，末端与梁底搭接，弧面沿托臂宽度封边。 */
  haunch(axis: "x" | "z", fixed: number, root: number, tip: number, top: number, depth: number, width: number, key = "struct") {
    const soup = this.soup(key), dir = Math.sign(tip - root);
    const normal = (u: number, y: number, v: number): P => axis === "x" ? [u, y, v] : [v, y, u];
    const section = (f: number) => {
      const u = root + f * (tip - root), low = top - depth * (.09 + .91 * (1 - Math.sqrt(1 - (1 - f) ** 2)));
      const point = (y: number, sign: number) => soup.vertex(normal(u, y, fixed + sign * width / 2));
      return [point(low, -1), point(low, 1), point(top, 1), point(top, -1)] as const;
    };
    let prev = section(0);
    soup.quad(...prev, normal(-dir, 0, 0));
    for (let k = 1; k <= 8; k++) {
      const next = section(1 - Math.cos(k * Math.PI / 16));
      soup.quad(prev[0], prev[1], next[1], next[0], [0, -1, 0]);
      soup.quad(prev[1], prev[2], next[2], next[1], normal(0, 0, 1));
      soup.quad(prev[2], prev[3], next[3], next[2], [0, 1, 0]);
      soup.quad(prev[3], prev[0], next[0], next[3], normal(0, 0, -1));
      prev = next;
    }
    soup.quad(...prev, normal(dir, 0, 0));
  }
  /** 水平梁：沿 x 或 z 方向，顶面 yTop，断面 w×h。 */
  beamH(axis: "x" | "z", fixed: number, from: number, to: number, yTop: number, w = .3, h = .5, key = "struct") {
    if (axis === "x") this.box(key, (from + to) / 2, yTop - h / 2, fixed, to - from, h, w); else this.box(key, fixed, yTop - h / 2, (from + to) / 2, w, h, to - from);
  }
  /** 按实际走向布置栏杆，两端的扶手收进端柱，栏柱下设锚板。 */
  rail(x0: number, z0: number, x1: number, z1: number, y: number, h = 1.05, endY = y) {
    const dx = x1 - x0, dz = z1 - z0, length = Math.hypot(dx, dz);
    if (length < .06) return;
    const n = Math.max(1, Math.ceil(length / 1.2));
    for (let k = 0; k <= n; k++) {
      const x = x0 + dx * k / n, z = z0 + dz * k / n, bottom = y + (endY - y) * k / n, end = k === 0 || k === n;
      this.box("rail", x, bottom + .022, z, .104, .044, .104);
      this.box("rail", x, bottom + h / 2, z, end ? .072 : .045, h, end ? .072 : .045);
    }
    const at = (s: number, down: number): P => [x0 + dx * s / length, y + (endY - y) * s / length + h - down, z0 + dz * s / length];
    const d = Math.min(length / 3, .09);
    const handrail = [at(0, d), at(.16 * d, .48 * d), at(.48 * d, .16 * d), at(d, 0), at(length - d, 0), at(length - .48 * d, .16 * d), at(length - .16 * d, .48 * d), at(length, d)];
    this.soup("rail").sweep(handrail, handrail.map(() => .034), 10);
    for (const f of [.21, .56]) this.segment("rail", [x0, y + h * f, z0], [x1, endY + h * f, z1], .036, .032);
  }
  /** 直跑梯段：从 (x,z) 向 dir 上行，起点标高 y0、n 级、梯段宽 w；默认每级是落地的实心踏步，open 为带侧梁的镂空钢梯。 */
  flight(x: number, z: number, dir: "+x" | "-x" | "+z" | "-z", y0: number, n: number, w = 1.2, rise = RISE, run = RUN, key = "stair", open = false) {
    const sx = dir === "+x" ? 1 : dir === "-x" ? -1 : 0, sz = dir === "+z" ? 1 : dir === "-z" ? -1 : 0, yaw = { "+z": 0, "+x": 90, "-z": 180, "-x": 270 }[dir], ang = Math.atan2(rise, run) / DEG, L = n * run / Math.cos(ang * DEG);
    for (let k = 0; k < n; k++) {
      const off = (k + .5) * run, h = (k + 1) * rise;
      if (open) this.box(key, x + sx * off, y0 + h - .03, z + sz * off, sx ? run : w, .06, sx ? w : run); else this.box(key, x + sx * off, y0 + h / 2, z + sz * off, sx ? run : w, h, sx ? w : run);
      if (!open) this.box("trim", x + sx * (k * run + .01), y0 + h - .01, z + sz * (k * run + .01), sx ? .05 : w - .02, .03, sx ? w - .02 : .05);
    }
    if (open) for (const s of [-1, 1]) { const ox = sz ? s * (w / 2 - .03) : 0, oz = sx ? s * (w / 2 - .03) : 0; this.tilt(key, [x + sx * n * run / 2 + ox, y0 + n * rise / 2 + rise / 2 - .1, z + sz * n * run / 2 + oz], [.05, .22, L], yaw, -ang); }
  }
  /** 梯段栏杆：沿梯段两侧（sides 取 -1/1，-1 在行进方向的垂直 -轴一侧）立柱加斜扶手。 */
  stairRails(x: number, z: number, dir: "+x" | "-x" | "+z" | "-z", y0: number, n: number, w = 1.2, sides: (-1 | 1)[] = [-1, 1], rise = RISE, run = RUN) {
    const sx = dir === "+x" ? 1 : dir === "-x" ? -1 : 0, sz = dir === "+z" ? 1 : dir === "-z" ? -1 : 0;
    for (const s of sides) {
      const ox = sz ? s * (w / 2 - .03) : 0, oz = sx ? s * (w / 2 - .03) : 0;
      const at = (k: number, h: number): P => [x + sx * (k + .5) * run + ox, y0 + (k + 1) * rise + h, z + sz * (k + .5) * run + oz];
      for (let k = 0; k < n; k++) {
        const end = !k || k === n - 1;
        if (!end && k % 3) continue;
        this.box("rail", ...at(k, .022), .095, .044, .095);
        this.soup("rail").sweep([at(k, .03), at(k, .9)], end ? [.041, .035] : [.026, .026], 10);
      }
      if (n < 2) continue;
      this.segment("rail", at(0, .45), at(n - 1, .45), .035, .032);
      this.soup("rail").sweep([at(-.4, .9 + rise * .4), at(0, .9), at(n - 1, .9), at(n - .6, .9 - rise * .4)], [.032, .032, .032, .032], 12);
      for (const p of [at(-.4, .9 + rise * .4), at(n - .6, .9 - rise * .4)]) this.soup("rail").sphere(p, .032, 8, 4);
    }
  }
  /** 沿 z 的斜坡实体：x0..x1 宽、z0..z1 长，坡面高度从 z0 处的 ha 线性升到 z1 处的 hb，底面 y=0。 */
  ramp(x0: number, z0: number, x1: number, z1: number, ha: number, hb: number, key = "floor") {
    const A = (x: number, y: number, z: number): P => [x, y, z];
    this.quad4(key, A(x0, ha, z0), A(x1, ha, z0), A(x1, hb, z1), A(x0, hb, z1), [0, 1, 0]); this.quad4(key, A(x0, 0, z0), A(x1, 0, z0), A(x1, 0, z1), A(x0, 0, z1), [0, -1, 0]);
    this.quad4(key, A(x0, 0, z0), A(x1, 0, z0), A(x1, ha, z0), A(x0, ha, z0), [0, 0, -1]); this.quad4(key, A(x0, 0, z1), A(x1, 0, z1), A(x1, hb, z1), A(x0, hb, z1), [0, 0, 1]);
    for (const [x, n] of [[x0, -1], [x1, 1]] as [number, number][]) this.quad4(key, A(x, 0, z0), A(x, 0, z1), A(x, hb, z1), A(x, ha, z0), [n, 0, 0]);
    if (Math.abs(hb - ha) > .01) { const L = Math.hypot(hb - ha, z1 - z0), pitch = Math.atan2(hb - ha, z1 - z0) / DEG; for (const x of [x0 + .06, x1 - .06]) this.tilt("trim", [x, (ha + hb) / 2 + .05, (z0 + z1) / 2], [.1, .1, L], 0, -pitch); }
  }
  /** 天花板：厚 t，底面标高 yBottom，可挖洞（灯槽、检修口）。 */
  ceiling(x0: number, z0: number, x1: number, z1: number, yBottom: number, t = .1, hole?: Rect | Rect[]) {
    this.slab(x0, z0, x1, z1, yBottom + t, t, hole, "ceil");
    if (x1 - x0 > 1 && z1 - z0 > 1) {
      const profile: [number, number][] = [[yBottom - .077, .022], [yBottom - .064, .035], [yBottom - .025, .046], [yBottom, .079]];
      for (const z of [z0 + .08, z1 - .08]) this.mould("trim", "x", z, x0, x1, profile);
      for (const x of [x0 + .08, x1 - .08]) this.mould("trim", "z", x, z0 + .12, z1 - .12, profile);
    }
  }
  /** 灯位格栅：钢管网格，沿 x 每 sx、沿 z 每 sz 一根（管径 0.05），位于标高 y。 */
  lightGrid(x0: number, z0: number, x1: number, z1: number, y: number, sx = 1.2, sz = 1.2) {
    for (let x = x0; x <= x1 + .01; x += sx) this.soup("rig").sweep([[x, y, z0], [x, y, z1]], [.025, .025], 12);
    for (let z = z0; z <= z1 + .01; z += sz) this.soup("rig").sweep([[x0, y + .05, z], [x1, y + .05, z]], [.025, .025], 12);
  }
  /** 斜杆：a→b（落在平行于 x 或 z 的竖直面内），断面 w×h。 */
  strut(key: string, a: P, b: P, w = .12, h = .12) {
    const alongX = Math.abs(b[0] - a[0]) > Math.abs(b[2] - a[2]);
    if (alongX ? b[0] < a[0] : b[2] < a[2]) [a, b] = [b, a];
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], c: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    if (alongX) this.tilt(key, c, [w, h, Math.hypot(dx, dy)], 90, -Math.atan2(dy, dx) / DEG); else this.tilt(key, c, [w, h, Math.hypot(dz, dy)], 0, -Math.atan2(dy, dz) / DEG);
  }
  /** 桁架屋面：桁架沿 z（跨度 z0..z1）、沿 x 每 spacing 一榀，下弦标高 yBase，上面铺双坡屋面板。 */
  trussRoof(x0: number, z0: number, x1: number, z1: number, yBase: number, spacing = 6, pitch = 12, over = .5) {
    const tp = Math.tan(pitch * DEG), zc = (z0 + z1) / 2, rise = (z1 - z0) / 2 * tp, n = Math.max(1, Math.round((x1 - x0) / spacing));
    for (let i = 0; i <= n; i++) {
      const x = x0 + (x1 - x0) * i / n;
      this.box("struct", x, yBase + .15, zc, .2, .3, z1 - z0); this.strut("struct", [x, yBase, z0], [x, yBase + rise, zc], .2, .25); this.strut("struct", [x, yBase, z1], [x, yBase + rise, zc], .2, .25);
      this.box("struct", x, yBase + rise / 2, zc, .15, rise, .15); for (const s of [-1, 1]) this.strut("struct", [x, yBase + .3, zc + s * (z1 - z0) * .25], [x, yBase + rise, zc], .12, .12);
    }
    this.gable(x0, z0, x1, z1, yBase, pitch, over, .12, "roof");
  }
  /** 四坡屋面（歇山简化为庑殿）：覆盖 (x0,z0)-(x1,z1)，檐口标高 yEave，坡度 pitch°，外挑 over，屋面板厚 t。 */
  hip(x0: number, z0: number, x1: number, z1: number, yEave: number, pitch: number, over = .5, t = .12, key = "roof") {
    const tp = Math.tan(pitch * DEG), W = x1 - x0, D = z1 - z0, m = Math.min(W, D) / 2, yR = yEave + m * tp, yE = yEave - over * tp, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const A: P = [x0 - over, yE, z0 - over], B: P = [x1 + over, yE, z0 - over], C: P = [x1 + over, yE, z1 + over], Dp: P = [x0 - over, yE, z1 + over];
    const R0: P = W >= D ? [x0 + m, yR, cz] : [cx, yR, z0 + m], R1: P = W >= D ? [x1 - m, yR, cz] : [cx, yR, z1 - m];
    const face = (...pts: P[]) => { const dn = (p: P): P => [p[0], p[1] - t, p[2]]; if (pts.length === 4) { this.quad4(key, pts[0]!, pts[1]!, pts[2]!, pts[3]!, [0, 1, 0]); this.quad4(key, dn(pts[0]!), dn(pts[1]!), dn(pts[2]!), dn(pts[3]!), [0, -1, 0]); } else { this.tri3(key, pts[0]!, pts[1]!, pts[2]!, [0, 1, 0]); this.tri3(key, dn(pts[0]!), dn(pts[1]!), dn(pts[2]!), [0, -1, 0]); } };
    if (W >= D) { face(A, B, R1, R0); face(Dp, C, R1, R0); face(A, Dp, R0); face(B, C, R1); } else { face(A, Dp, R1, R0); face(B, C, R1, R0); face(A, B, R0); face(Dp, C, R1); }
    // 瓦垄在四条斜脊处截断，四角向正脊收拢；方形攒尖屋顶不另加短正脊。
    const lift = (p: P, h: number): P => [p[0], p[1] + h, p[2]];
    if (Math.abs(W - D) > .05) this.soup(key).tile([lift(R0, .045), lift(R1, .045)], W >= D ? [0, 0, 1] : [1, 0, 0], .128, .125);
    for (const corner of [A, B, C, Dp]) {
      const ridge = (W >= D ? corner[0] < cx : corner[2] < cz) ? R0 : R1;
      this.soup(key).sweep([lift(corner, .01), lift(ridge, .03)], [.104, .098], 10);
    }
    for (const x of [true, false]) for (const side of [-1, 1]) {
      const axis = x ? "x" : "z", width = (x ? W : D) + 2 * over, mid = x ? cx : cz;
      const end = (x ? cz : cx) + side * ((x ? D : W) / 2 + over);
      const at = (u: number, y: number, d: number): P => x ? [u, y, end - side * d] : [end - side * d, y, u];
      this.mould("trim", axis, end, mid - width / 2, mid + width / 2, [[yE - t - .08, .038], [yE - t, .076], [yE, .076]]);
      const count = Math.max(1, Math.round(width / .4));
      for (let k = 0; k < count; k++) {
        const s = (k + .5) * width / count, run = Math.min(s, width - s, m + over);
        if (run < .15) continue;
        const u = mid - width / 2 + s;
        this.soup(key).tile([at(u, yE, 0), at(u, yE + run * tp, run)], x ? [1, 0, 0] : [0, 0, 1], .051, .058);
      }
    }
  }
  /** 筒拱屋面与内肋共用圆心。截面之间直接连面，内外弧连续，端面和侧缘保留直角。 */
  vault(x0: number, x1: number, z0: number, z1: number, yEave: number, rise: number, segs = 16, t = .15, key = "roof") {
    const w = z1 - z0, radius = (rise * rise + w * w / 4) / (2 * rise), angle = 2 * Math.atan(2 * rise / w);
    const zc = (z0 + z1) / 2, yc = yEave + rise - radius, steps = segs * 2;
    const arc = Array.from({ length: steps + 1 }, (_, k) => {
      const a = angle * (2 * k / steps - 1);
      return { cos: Math.cos(a), sin: Math.sin(a) };
    });
    const shell = (group: string, left: number, right: number, outer: number, inner: number) => {
      const soup = this.soup(group);
      const rows = arc.map(({ cos, sin }) => {
        const vertex = (x: number, r: number) => soup.vertex([x, yc + r * cos, zc + r * sin]);
        return [vertex(left, outer), vertex(right, outer), vertex(right, inner), vertex(left, inner)] as const;
      });
      for (let k = 0; k < steps; k++) {
        const a = rows[k]!, b = rows[k + 1]!, { cos, sin } = arc[k]!;
        soup.quad(a[0], a[1], b[1], b[0], [0, cos, sin]);
        soup.quad(a[3], a[2], b[2], b[3], [0, -cos, -sin]);
        soup.quad(a[0], a[3], b[3], b[0], [-1, 0, 0]);
        soup.quad(a[1], a[2], b[2], b[1], [1, 0, 0]);
      }
      soup.quad(...rows[0]!, [0, arc[0]!.sin, -arc[0]!.cos]);
      soup.quad(...rows[steps]!, [0, -arc[steps]!.sin, arc[steps]!.cos]);
    };
    const underside = radius - t / 2;
    shell(key, x0, x1, radius + t / 2, underside);
    const ribs = Math.max(2, Math.round((x1 - x0) / 3));
    for (let i = 0; i <= ribs; i++) {
      const x = x0 + (x1 - x0) * i / ribs;
      shell("trim", x - .1, x + .1, underside, underside - .12);
      shell("struct", x - .048, x + .048, radius + t / 2 + .069, radius + t / 2);
      if (i < ribs) {
        const spacing = (x1 - x0) / ribs;
        shell("roof", x + spacing / 2 - .02, x + spacing / 2 + .02, radius + t / 2 + .037, radius + t / 2);
      }
    }
  }
  /** 锯齿屋面：沿 z 排 teeth 个锯齿，坡面向 +z 升起，每齿高端是竖直采光玻璃，檐口标高 yBase。 */
  sawtooth(x0: number, z0: number, x1: number, z1: number, yBase: number, teeth: number, pitch = 20, t = .15) {
    const tw = (z1 - z0) / teeth, rise = tw * Math.tan(pitch * DEG), len = tw / Math.cos(pitch * DEG), cx = (x0 + x1) / 2;
    for (let i = 0; i < teeth; i++) { const za = z0 + i * tw, zb = za + tw; this.tilt("roof", [cx, yBase + rise / 2, (za + zb) / 2], [x1 - x0, t, len], 0, -pitch); this.box("glass", cx, yBase + rise / 2, zb, x1 - x0, rise, .04); this.box("struct", cx, yBase + rise, zb, x1 - x0, .15, .15); }
    for (let i = 0; i < teeth; i++) {
      const start = z0 + i * tw, end = start + tw;
      this.box("struct", cx, yBase + .08, end, x1 - x0, .16, .17);
      for (const x of [x0, x1]) {
        for (const sign of [-1, 1]) this.tri3("wall", [x, yBase, start], [x, yBase, end], [x, yBase + rise, end], [sign, 0, 0]);
        this.strut("trim", [x, yBase, start], [x, yBase + rise, end], .12, t + .1);
      }
      const strips = Math.round((x1 - x0) / .78);
      for (let j = 1; j < strips; j++) {
        const x = x0 + (x1 - x0) * j / strips;
        this.strut("roof", [x, yBase + t * .56, start], [x, yBase + rise + t * .56, end], .045, .065);
      }
    }
    const n = Math.max(1, Math.round((x1 - x0) / 3)); for (let i = 0; i <= n; i++) for (let j = 0; j < teeth; j++) this.box("frame", x0 + (x1 - x0) * i / n, yBase + rise / 2, z0 + (j + 1) * tw, .06, rise, .08);
  }

  /** 任意方向的细杆：a→b，断面 w×h（偏航加俯仰，和 tilt 同一约定）。 */
  segment(key: string, a: P, b: P, w = .05, h = .05) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], L = Math.hypot(dx, dy, dz); if (L < .01) return;
    this.tilt(key, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], [w, h, L], Math.atan2(dx, dz) / DEG, -Math.asin(dy / L) / DEG);
  }
  tri3(key: string, a: P, b: P, c: P, hint: P) { const s = this.soup(key); s.tri(s.vertex(a), s.vertex(b), s.vertex(c), hint); }
  quad4(key: string, a: P, b: P, c: P, d: P, hint: P) { const s = this.soup(key); s.quad(s.vertex(a), s.vertex(b), s.vertex(c), s.vertex(d), hint); }
  /** 带俯仰和偏航的长方体：先绕 x 俯仰（正值压低 +z 端），再绕竖轴偏航；size 是沿局部 x、y、z 的尺寸。 */
  tilt(key: string, c: P, size: P, yaw: number, pitch: number) {
    const s = this.soup(key), cy = Math.cos(yaw * DEG), sy = Math.sin(yaw * DEG), cp = Math.cos(pitch * DEG), sp = Math.sin(pitch * DEG);
    const D = (lx: number, ly: number, lz: number): P => { const y2 = ly * cp - lz * sp, z2 = ly * sp + lz * cp; return [lx * cy + z2 * sy, y2, -lx * sy + z2 * cy]; };
    const T = (lx: number, ly: number, lz: number): P => { const d = D(lx, ly, lz); return [c[0] + d[0], c[1] + d[1], c[2] + d[2]]; };
    s.boxFaces(size, T, D);
  }
  /** 双坡屋面：axis=x 时脊线沿 x、山墙朝 ±x，axis=z 时脊线沿 z；覆盖 (x0,z0)-(x1,z1)，檐口标高 yEave、坡度 pitch°、四周外挑 over；两侧山墙补成三角墙。 */
  gable(x0: number, z0: number, x1: number, z1: number, yEave: number, pitch: number, over = .5, t = .15, key = "roof", axis: "x" | "z" = "x") {
    const tp = Math.tan(pitch * DEG);
    const x = axis === "x", len = (x ? x1 - x0 : z1 - z0) + 2 * over, halfSpan = (x ? z1 - z0 : x1 - x0) / 2 + over;
    const mid = x ? (x0 + x1) / 2 : (z0 + z1) / 2, center = x ? (z0 + z1) / 2 : (x0 + x1) / 2;
    const base = yEave - over * tp, peak = base + halfSpan * tp, lift = t * .5 / Math.cos(pitch * DEG);
    const point = (u: number, d: number, y: number): P => x ? [mid + u, y, center + d] : [center + d, y, mid + u];
    this.soup(key).tile([point(-len / 2, 0, peak + lift), point(len / 2, 0, peak + lift)], x ? [0, 0, 1] : [1, 0, 0], .147, .095);
    const seams = Math.max(1, Math.round(len / .65));
    for (const sign of [-1, 1]) {
      for (let i = 0; i < seams; i++) {
        const u = len * ((i + .5) / seams - .5);
        this.segment(key, point(u, halfSpan * sign, base + lift), point(u, 0, peak + lift), .052, .067);
      }
      for (const u of [-len / 2, len / 2]) {
        this.segment("trim", point(u, halfSpan * sign, base - .042), point(u, 0, peak - .042), .105, t + .14);
      }
    }
    if (axis === "x") {
      const zc = (z0 + z1) / 2, half = (z1 - z0) / 2 + over, rise = (z1 - z0) / 2 * tp, yc = yEave + rise - half * tp / 2, len = half / Math.cos(pitch * DEG), cx = (x0 + x1) / 2, lx = x1 - x0 + over * 2;
      this.tilt(key, [cx, yc, zc + half / 2], [lx, t, len], 0, pitch); this.tilt(key, [cx, yc, zc - half / 2], [lx, t, len], 0, -pitch);
      for (const s of [-1, 1]) this.box("trim", cx, yEave - over * tp - .1, zc + s * half, lx, .18, .06);
      for (const xs of [x0, x1]) for (const g of [-1, 1]) this.tri3("wall", [xs + g * .1, yEave, z0], [xs + g * .1, yEave, z1], [xs + g * .1, yEave + rise, zc], [g, 0, 0]);
    } else {
      const xc = (x0 + x1) / 2, half = (x1 - x0) / 2 + over, rise = (x1 - x0) / 2 * tp, yc = yEave + rise - half * tp / 2, len = half / Math.cos(pitch * DEG), cz = (z0 + z1) / 2, lz = z1 - z0 + over * 2;
      this.tilt(key, [xc + half / 2, yc, cz], [lz, t, len], 90, pitch); this.tilt(key, [xc - half / 2, yc, cz], [lz, t, len], 90, -pitch);
      for (const s of [-1, 1]) this.box("trim", xc + s * half, yEave - over * tp - .1, cz, .06, .18, lz);
      for (const zs of [z0, z1]) for (const g of [-1, 1]) this.tri3("wall", [x0, yEave, zs + g * .1], [x1, yEave, zs + g * .1], [xc, yEave + rise, zs + g * .1], [0, 0, g]);
    }
  }
  /** 栏栅（牢房栏杆等）：沿轴线每 step 一根细立柱加上下横档，gaps 是留出的门洞范围。 */
  bars(axis: "x" | "z", fixed: number, from: number, to: number, y: number, h: number, gaps: [number, number][] = [], step = .24) {
    const n = Math.max(1, Math.round((to - from) / step));
    for (let k = 0; k <= n; k++) { const t = from + (to - from) * k / n; if (gaps.some(([a, e]) => t > a - .01 && t < e + .01)) continue; if (axis === "x") this.box("rail", t, y + h / 2, fixed, .04, h, .04); else this.box("rail", fixed, y + h / 2, t, .04, h, .04); }
    let cur = from; const segs: [number, number][] = [];
    for (const [a, e] of [...gaps].sort((p, q) => p[0] - q[0])) { segs.push([cur, a]); cur = e; } segs.push([cur, to]);
    for (const [a, e] of segs) if (e - a > .05) for (const yy of [y + .05, y + h - .05]) { if (axis === "x") this.box("rail", (a + e) / 2, yy, fixed, e - a, .06, .05); else this.box("rail", fixed, yy, (a + e) / 2, .05, .06, e - a); }
  }
  /** 楼梯间局部矩形 u∈[-hw,hw]、v∈[v0,v1] 映射到世界 [x0,z0,x1,z1]。 */
  coreRect(cx: number, cz: number, o: { swap?: boolean; flip?: boolean }, v0: number, v1: number, hw: number): Rect {
    const sw = !!o.swap, fl = o.flip ? -1 : 1, X = (u: number, v: number) => sw ? cx + fl * v : cx + u, Z = (u: number, v: number) => sw ? cz + u : cz + fl * v, xs = [X(-hw, v0), X(hw, v1)], zs = [Z(-hw, v0), Z(hw, v1)];
    return [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];
  }
  /** 双跑楼梯间（含墙 3m×6m）：平面中心 (cx,cz)、起点楼面标高 y0；swap 把长边转到 x 方向，flip 把门所在的正面反向；
   *  sideOps 是两侧长墙（局部 -u、+u）的洞口（世界坐标），back=false 不画背墙，upper 补上层平台楼板。 */
  doglegCore(cx: number, cz: number, y0: number, o: { swap?: boolean; flip?: boolean; door?: boolean; window?: boolean; back?: boolean; sideOps?: [Op[], Op[]]; upper?: boolean } = {}) {
    const sw = !!o.swap, fl = o.flip ? -1 : 1, X = (u: number, v: number) => sw ? cx + fl * v : cx + u, Z = (u: number, v: number) => sw ? cz + u : cz + fl * v;
    const dir = (sg: number): "+x" | "-x" | "+z" | "-z" => sw ? (sg * fl > 0 ? "+x" : "-x") : (sg * fl > 0 ? "+z" : "-z");
    const side = (u: number, ops: Op[]) => sw ? this.wall("x", cz + u, cx - 3, cx + 3, y0, CLEAR, WT, ops) : this.wall("z", cx + u, cz - 3, cz + 3, y0, CLEAR, WT, ops);
    side(-1.5, o.sideOps?.[0] ?? []); side(1.5, o.sideOps?.[1] ?? []);
    const end = (v: number, ops: Op[]) => sw ? this.wall("z", cx + fl * v, cz - 1.4, cz + 1.4, y0, CLEAR, WT, ops) : this.wall("x", cz + fl * v, cx - 1.4, cx + 1.4, y0, CLEAR, WT, ops);
    end(3, o.door === false ? [] : [door(sw ? cz : cx)]);
    if (o.back !== false) end(-3, o.window === false ? [] : [win(sw ? cz : cx, 1.2, 1.2, 1.5)]);
    // 双跑楼梯上下叠置，踏步由侧梁承托，腾出下层走人所需的净高。
    this.flight(X(.7, .92), Z(.7, .92), dir(-1), y0, 9, 1.2, RISE, RUN, "stair", true); this.stairRails(X(.7, .92), Z(.7, .92), dir(-1), y0, 9, 1.2, [-1]);
    this.box("stair", X(0, -2.25), y0 + 1.42, Z(0, -2.25), sw ? 1.3 : 2.8, .16, sw ? 2.8 : 1.3);
    this.flight(X(-.7, -1.6), Z(-.7, -1.6), dir(1), y0 + 1.5, 9, 1.2, RISE, RUN, "stair", true); this.stairRails(X(-.7, -1.6), Z(-.7, -1.6), dir(1), y0 + 1.5, 9, 1.2, [1]);
    if (o.upper) { const r = this.coreRect(cx, cz, o, .92, 3, 1.5); this.slab(r[0], r[1], r[2], r[3], y0 + FH, SLAB); }
  }
  /** 楼梯间所在的楼板（3m×6m），hole 为真时挖出梯段洞口。 */
  doglegSlab(cx: number, cz: number, yTop: number, o: { swap?: boolean; flip?: boolean } = {}, hole = true) {
    const r = this.coreRect(cx, cz, o, -3, 3, 1.5); this.slab(r[0], r[1], r[2], r[3], yTop, SLAB, hole ? this.coreRect(cx, cz, o, -2.9, .92, 1.4) : undefined);
  }
}

/** 登记一件白模：不走通用细化（raw），状态原始，标签统一。 */
export const white = (name: string, purpose: string, theme: AssetTheme, build: (b: WB) => void, tags: string[] = []): ArchitecturePrototype => ({
  ...design(name, purpose, (): ModelPart[] => buildWhitebox(name, new WB(), build), "建筑", theme), raw: true, state: "原始", tags: ["白模", "预演", "建筑白模", ...tags],
});
