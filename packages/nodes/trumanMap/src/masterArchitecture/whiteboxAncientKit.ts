import type { ModelPart } from "../assetModelParts";
import type { AssetTheme } from "../sceneDocument";
import type { P } from "./ruinKit";
import { DEG, WB, buildWhitebox, type Rect } from "./whitebox";
import { design, type ArchitecturePrototype } from "./structures";

// 古建白模套件（在白模套件 WB 上扩展）：开间 4.5m、进深间 3.0m；台基 0.45–1.5m（踏步级高 0.15、级宽 0.30）；
// 檐柱径 0.4–0.6、柱高 3.6–5.4；薄壳屋面保留室内的抬梁架和通高，檐口、筒瓦、戗脊按原坡度收口。
export class AB extends WB {
  constructor() { super(); this.group("base", "台基", "#b3b0a9", { roughness: .95 }); }

  /** 台基：实心长方体，顶面标高 h。 */
  base(x0: number, z0: number, x1: number, z1: number, h: number) { this.box("base", (x0 + x1) / 2, h / 2, (z0 + z1) / 2, x1 - x0, h, z1 - z0); if (x1 - x0 > 2 && z1 - z0 > 2 && h >= .3) this.box("trim", (x0 + x1) / 2, h - .02, (z0 + z1) / 2, x1 - x0 + .12, .06, z1 - z0 + .12); }
  /** 殿堂石台的落脚、束腰、出挑压顶连成同一个断面，四角切去尖棱。 */
  dais(x0: number, z0: number, x1: number, z1: number, h: number, floor = 0) {
    const soup = this.soup("base"), band = Math.min(.3, h * .36);
    const section = (y: number, offset: number) => {
      const l = x0 - offset, r = x1 + offset, a = z0 - offset, b = z1 + offset, c = .13;
      const outline: [number, number][] = [[l + c, a], [r - c, a], [r, a + c], [r, b - c], [r - c, b], [l + c, b], [l, b - c], [l, a + c]];
      return outline.map(([x, z]) => soup.vertex([x, floor + y, z]));
    };
    const rings = [
      section(0, .04), section(band * .4, .04), section(band * .7, -.05), section(band, -.05),
      section(band + .015, -.1), section(h - band, -.1), section(h - band * .8, -.015),
      section(h - band * .58, -.015), section(h - band * .42, .06), section(h, .06),
    ];
    for (let k = 1; k < rings.length; k++) {
      const a = rings[k - 1]!, b = rings[k]!;
      for (let i = 0; i < a.length; i++) {
        const j = (i + 1) % a.length, p = soup.point(a[i]!), q = soup.point(a[j]!);
        soup.quad(a[i]!, a[j]!, b[j]!, b[i]!, [q[2] - p[2], 0, p[0] - q[0]]);
      }
    }
    for (const ring of [rings[0]!, rings[rings.length - 1]!]) {
      for (let i = 1; i + 1 < ring.length; i++) soup.tri(ring[0]!, ring[i]!, ring[i + 1]!, [0, ring === rings[0] ? -1 : 1, 0]);
    }
  }

  /** 月台和陛阶共用石栏。端点取台面标高，连续转角只放一根望柱。 */
  stoneRail(a: P, b: P, skipStart = false, skipEnd = false) {
    const length = Math.hypot(b[0] - a[0], b[2] - a[2]), count = Math.max(1, Math.round(length / 1.85));
    const at = (u: number, y: number): P => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u + y, a[2] + (b[2] - a[2]) * u];
    this.strut("base", at(0, .085), at(1, .085), .28, .17);
    this.strut("trim", at(0, .23), at(1, .23), .21, .1);
    this.strut("base", at(0, .71), at(1, .71), .21, .1);
    this.strut("trim", at(0, .81), at(1, .81), .16, .11);
    for (let i = 0; i <= count; i++) {
      if (i < count) for (const f of [.2, .4, .6, .8]) {
        const u = (i + f) / count;
        this.soup("base").sweep([at(u, .25), at(u, .36), at(u, .51), at(u, .63), at(u, .7)], [.08, .055, .085, .05, .075], 8);
      }
      if ((skipStart && !i) || (skipEnd && i === count)) continue;
      const [x, y, z] = at(i / count, 0);
      this.box("base", x, y + .45, z, .24, .91, .24);
      this.box("trim", x, y + .91, z, .29, .085, .29);
      this.soup("base").sphere([x, y + 1.005, z], .123, 10, 6);
    }
  }

  /** 陛阶两侧为垂带石和随坡石栏，位于踏步净宽以外。 */
  courtSteps(c: number, edge: number, dir: "+x" | "-x" | "+z" | "-z", w: number, h: number) {
    this.steps(c, edge, dir, w, h);
    if (h < .9 || w < 3) return;
    const sign = dir.startsWith("+") ? 1 : -1, end = edge + sign * Math.round(h / .15) * .3;
    const start = Math.min(edge, end), finish = Math.max(edge, end);
    const ha = sign === 1 ? h + .1 : .15, hb = sign === 1 ? .15 : h + .1;
    for (const side of [-1, 1]) {
      const u = c + side * (w / 2 + .18);
      if (dir.endsWith("z")) {
        this.ramp(u - .18, start, u + .18, finish, ha, hb, "base");
        this.stoneRail([u, ha, start], [u, hb, finish]);
      } else {
        this.rampX(start, finish, ha, hb, u - .18, u + .18);
        this.stoneRail([start, ha, u], [finish, hb, u]);
      }
    }
  }
  /** 檐廊：柱础、收分柱身、栌斗、两层横拱与挑出的承檐枋。所有柱位对齐墙面的开间分缝。 */
  portico(axis: "x" | "z", fixed: number, facing: number, from: number, to: number, bays: number, floor: number, underside: number, reach: number) {
    const at = (u: number, v: number, y: number): P => axis === "x" ? [u, y, fixed + facing * v] : [fixed + facing * v, y, u];
    const block = (key: string, u: number, v: number, y: number, w: number, h: number, d: number) => {
      const [x, , z] = at(u, v, y);
      this.box(key, x, y, z, axis === "x" ? w : d, h, axis === "x" ? d : w);
    };
    const width = to - from, center = (from + to) / 2, r = reach > 1.5 ? .29 : .215;
    block("struct", center, reach + .19, underside - .1, width + 1.12, .22, .24);
    block("frame", center, reach + .19, underside - .225, width + 1.16, .05, .28);
    const shoulder = underside - .79, lintel = shoulder - .21;
    block("struct", center, reach, lintel + .1, width + .36, .21, .22);
    block("frame", center, reach, lintel + .006, width + .42, .06, .265);
    for (let k = 0; k <= bays; k++) {
      const u = from + width * k / bays;
      for (const sign of [-1, 1]) {
        if (k + sign < 0 || k + sign > bays) continue;
        this.haunch(axis, fixed + facing * reach, u + sign * r * .63, u + sign * Math.min(1.3, width / bays * .42), lintel, Math.min(.66, (lintel - floor) * .2), .145);
      }
      const column = (y: number) => at(u, reach, y);
      block("base", u, reach, floor + .07, 2 * r + .24, .14, 2 * r + .24);
      this.soup("trim").sweep([floor + .13, floor + .19, floor + .25, floor + .31, floor + .34].map(column), [r + .1, r + .115, r + .09, r + .03, r - .01], 24);
      this.soup("struct").sweep([floor + .3, floor + .55, shoulder].map(column), [r, r, r * .88], 28);
      this.soup("frame").sweep([shoulder - .08, shoulder - .04, shoulder].map(column), [r * .9, r, r], 24);
      block("struct", u, reach, shoulder + .08, r * 2 + .13, .17, r * 2 + .13);
      block("struct", u, reach, shoulder + .22, .82, .14, .18);
      for (const side of [-1, 1]) {
        this.strut("struct", column(shoulder + .17), at(u + side * .52, reach, shoulder + .35), .16, .13);
        block("frame", u + side * .48, reach, shoulder + .39, .2, .13, .23);
      }
      block("struct", u, reach, shoulder + .51, 1.36, .14, .18);
      block("struct", u, (reach + .39) / 2, shoulder + .45, .16, .22, reach + .45);
    }
  }
  /** 金柱围成内槽，两侧留出副阶。梁架与屋脊同向，沿进深用抬梁、托木与矮柱接到上檐。 */
  innerHall(axis: "x" | "z", cx: number, cz: number, bays: number, bay: number, depth: number, floor: number, eave: number, upper: boolean) {
    const at = (u: number, y: number, v: number): P => axis === "x" ? [cx + u, y, cz + v] : [cx + v, y, cz + u];
    const fixed = (v: number) => (axis === "x" ? cz : cx) + v;
    const along = (u: number) => (axis === "x" ? cx : cz) + u;
    const half = (bays / 2 - 1) * bay, aisle = depth / 2 - 3, cap = eave - .88;
    const crossAxis = axis === "x" ? "z" : "x";
    const r = upper ? .31 : .245;
    for (const v of [-aisle, aisle]) {
      this.beamH(axis, fixed(v), along(-half - .34), along(half + .34), cap + .13, .31, .41);
      this.beamH(axis, fixed(v), along(-half - .37), along(half + .37), cap - .235, .37, .08, "trim");
      if (upper) this.beamH(axis, fixed(v), along(-half - .2), along(half + .2), eave + 1.4, .39, .4);
    }
    for (let k = 1; k < bays; k++) {
      const u = (k - bays / 2) * bay;
      if (Math.abs(u) < .01) continue; // 偶数开间正中的通道留空。
      this.beamH(crossAxis, along(u), fixed(-depth / 2), fixed(depth / 2), eave - .18, .38, .52);
      for (const v of [-aisle, aisle]) {
        const [x, , z] = at(u, 0, v);
        this.cyl("struct", x, z, floor, cap + .01, r, 12);
        this.cyl("base", x, z, floor, floor + .11, r * 1.65, 8);
        this.beamH(axis, fixed(v), along(u - .55), along(u + .55), cap + .23, .43, .16, "trim");
        this.beamH(crossAxis, along(u), fixed(v - .6), fixed(v + .6), cap + .37, .27, .16);
        for (const sign of [-1, 1]) {
          if (Math.abs(u + sign * bay) <= half + .01) this.haunch(axis, fixed(v), along(u + sign * r * .66), along(u + sign * 1.45), cap - .25, .85, .19);
          this.strut("struct", at(u, cap + .12, v), at(u, cap + .6, v + sign * .91), .175, .18);
        }
        if (upper) {
          this.cyl("struct", x, z, eave - .19, eave + 1.11, .205, 12);
          this.strut("struct", at(u, eave + .25, v), at(u, eave + 1.04, .7 * v), .15, .15);
        }
      }
      if (upper) this.beamH(crossAxis, along(u), fixed(-aisle), fixed(aisle), eave + 1.36, .32, .34);
    }
  }
  /** 台基踏步：dir 是踏步通向的方向（从台基边 edge 向外一级级下到地面），c 是踏步中心线，w 是踏步宽，h 是台基高。 */
  steps(c: number, edge: number, dir: "+x" | "-x" | "+z" | "-z", w: number, h: number, run = .3) {
    const n = Math.max(2, Math.round(h / .15)), rise = h / n, L = n * run;
    if (dir === "+z") this.flight(c, edge + L, "-z", 0, n, w, rise, run, "base");
    else if (dir === "-z") this.flight(c, edge - L, "+z", 0, n, w, rise, run, "base");
    else if (dir === "+x") this.flight(edge + L, c, "-x", 0, n, w, rise, run, "base");
    else this.flight(edge - L, c, "+x", 0, n, w, rise, run, "base");
  }
  /** 一排圆柱：沿 axis 方向、另一坐标固定为 fixed，from→to 均分成 n 段（n+1 根）。 */
  colRow(axis: "x" | "z", fixed: number, from: number, to: number, n: number, y0: number, y1: number, r = .22) {
    for (let i = 0; i <= n; i++) { const u = from + (to - from) * i / n; if (axis === "x") this.cyl("struct", u, fixed, y0, y1, r, 10); else this.cyl("struct", fixed, u, y0, y1, r, 10); }
  }
  /** 抬梁小屋架：梁沿 span 方向跨 v0..v1（另一坐标 fixed），梁顶标高 yBeam，脊高 yRidge；中柱加两道斜撑。 */
  frame(span: "x" | "z", fixed: number, v0: number, v1: number, yBeam: number, yRidge: number) {
    const vc = (v0 + v1) / 2, pt = (v: number): [number, number] => span === "z" ? [fixed, v] : [v, fixed];
    this.beamH(span, fixed, v0, v1, yBeam, .3, .5);
    const [cx, cz] = pt(vc); this.col(cx, cz, yBeam, yRidge - .1, .25);
    for (const g of [-1, 1]) { const [px, pz] = pt(vc + g * (v1 - v0) / 4); this.strut("struct", [px, yBeam, pz], [cx, yRidge - .45, cz], .15, .15); }
  }
  /** 垛口墙：连续矮墙高 hl，其上每 step 一个垛（宽 mw、高到 ht），墙厚 t。 */
  crenel(axis: "x" | "z", fixed: number, from: number, to: number, y: number, t = .5, hl = .9, ht = 2.0, step = 1.5, mw = .9) {
    this.wall(axis, fixed, from, to, y, hl, t);
    const n = Math.max(1, Math.floor((to - from) / step)), sp = (to - from) / n;
    for (let i = 0; i < n; i++) { const u = from + (i + .5) * sp; if (axis === "x") this.box("wall", u, y + (hl + ht) / 2, fixed, mw, ht - hl, t); else this.box("wall", fixed, y + (hl + ht) / 2, u, t, ht - hl, mw); }
  }
  /** 带拱洞的实心墙块：x0..x1、y0..y1、z0..z1，拱洞沿 z 贯通；洞中心 cx、半宽 hw、起拱标高 spring、拱顶标高 crown（半椭圆）。 */
  archBlock(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, cx: number, hw: number, spring: number, crown: number, segs = 24, key = "wall") {
    // 两端墙面与洞内弧面共用边界索引，沿拱弧平滑，洞口边缘保持硬边。
    const soup = this.soup(key), steps = segs * 2;
    const arc = Array.from({ length: steps + 1 }, (_, i) => {
      const a = Math.PI * i / steps, x = cx + hw * Math.cos(a), y = spring + (crown - spring) * Math.sin(a);
      return { x, y, near: soup.vertex([x, y, z0]), far: soup.vertex([x, y, z1]), topNear: soup.vertex([x, y1, z0]), topFar: soup.vertex([x, y1, z1]) };
    });
    const q = (a: P, b: P, c: P, d: P, n: P) => this.quad4(key, a, b, c, d, n);
    for (const [z, n] of [[z1, 1], [z0, -1]] as [number, number][]) {
      q([x0, y0, z], [cx - hw, y0, z], [cx - hw, y1, z], [x0, y1, z], [0, 0, n]);
      q([cx + hw, y0, z], [x1, y0, z], [x1, y1, z], [cx + hw, y1, z], [0, 0, n]);
    }
    q([cx - hw, y0, z1], [cx - hw, y0, z0], [cx - hw, spring, z0], [cx - hw, spring, z1], [1, 0, 0]);
    q([cx + hw, y0, z0], [cx + hw, y0, z1], [cx + hw, spring, z1], [cx + hw, spring, z0], [-1, 0, 0]);
    for (let i = 0; i < steps; i++) {
      const a = arc[i]!, b = arc[i + 1]!;
      soup.quad(a.near, b.near, b.topNear, a.topNear, [0, 0, -1]);
      soup.quad(a.far, b.far, b.topFar, a.topFar, [0, 0, 1]);
      soup.quad(a.near, b.near, b.far, a.far, [cx - a.x, spring - a.y, 0]);
    }
    // 短拱在洞口外加放射状券石，长隧道把连续支撑环放在洞身内，端面留给下一段拼装。
    const span = z1 - z0, tunnel = span >= 12, band = Math.min(.36, hw * .145, .82 * (y1 - crown), cx - hw - x0, x1 - hw - cx);
    if (band > .04 && key === "wall") {
      const n = tunnel ? Math.max(2, Math.round(span / 4)) : 2;
      for (let j = 0; j < n; j++) {
        const z = tunnel ? z0 + (j + .5) * span / n : j ? z1 : z0;
        const width = tunnel ? .16 : .08, inner = tunnel ? -.082 : 0, outer = tunnel ? .02 : band;
        for (const sign of [-1, 1]) {
          const x = cx + sign * (hw + (inner + outer) / 2);
          this.box("trim", x, (spring + y0) / 2, z, outer - inner, spring - y0, 2 * width);
          this.box("struct", x, spring - .09, z, outer - inner + .05, .19, width * 2 + .05);
        }
        for (let i = 0; i < steps; i++) {
          const a = (i + .012) * Math.PI / steps, b = (i + .988) * Math.PI / steps;
          const p = (angle: number, offset: number, depth: number): P => [cx + (hw + offset) * Math.cos(angle), spring + (crown - spring + offset) * Math.sin(angle), z + depth];
          for (const sign of [-1, 1]) {
            const v = sign * width;
            this.quad4("trim", p(a, inner, v), p(a, outer, v), p(b, outer, v), p(b, inner, v), [0, 0, sign]);
            const r = sign > 0 ? outer : inner;
            this.quad4("trim", p(a, r, width), p(b, r, width), p(b, r, -width), p(a, r, -width), [sign * Math.cos(a), sign * Math.sin(a), 0]);
            const t = sign > 0 ? b : a;
            this.quad4("trim", p(t, inner, width), p(t, outer, width), p(t, outer, -width), p(t, inner, -width), [-sign * Math.sin(t), sign * Math.cos(t), 0]);
          }
        }
      }
    }
    q([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, 1, 0]);
    q([x0, y0, z1], [cx - hw, y0, z1], [cx - hw, y0, z0], [x0, y0, z0], [0, -1, 0]); q([cx + hw, y0, z1], [x1, y0, z1], [x1, y0, z0], [cx + hw, y0, z0], [0, -1, 0]);
    q([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0]); q([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0]);
  }
  /** 收分墙体：底面 x0..x1 × z0..z1 在 y0，顶面前后各收进 bz（z0+bz..z1-bz）在 y1，两端面竖直。 */
  taper(x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, bz: number, key = "wall") {
    const A = (x: number, y: number, z: number): P => [x, y, z];
    this.quad4(key, A(x0, y1, z0 + bz), A(x1, y1, z0 + bz), A(x1, y1, z1 - bz), A(x0, y1, z1 - bz), [0, 1, 0]);
    this.quad4(key, A(x0, y0, z0), A(x1, y0, z0), A(x1, y0, z1), A(x0, y0, z1), [0, -1, 0]);
    this.quad4(key, A(x0, y0, z1), A(x1, y0, z1), A(x1, y1, z1 - bz), A(x0, y1, z1 - bz), [0, .3, 1]);
    this.quad4(key, A(x0, y0, z0), A(x1, y0, z0), A(x1, y1, z0 + bz), A(x0, y1, z0 + bz), [0, .3, -1]);
    for (const [x, n] of [[x0, -1], [x1, 1]] as [number, number][]) this.quad4(key, A(x, y0, z0), A(x, y0, z1), A(x, y1, z1 - bz), A(x, y1, z0 + bz), [n, 0, 0]);
  }
  /** 沿 x 的斜坡实体：x0 处高 ha、x1 处高 hb，z0..z1 宽，底面 y=0。 */
  rampX(x0: number, x1: number, ha: number, hb: number, z0: number, z1: number, key = "base") {
    const A = (x: number, y: number, z: number): P => [x, y, z];
    this.quad4(key, A(x0, ha, z0), A(x0, ha, z1), A(x1, hb, z1), A(x1, hb, z0), [0, 1, 0]); this.quad4(key, A(x0, 0, z0), A(x0, 0, z1), A(x1, 0, z1), A(x1, 0, z0), [0, -1, 0]);
    for (const [z, n] of [[z0, -1], [z1, 1]] as [number, number][]) this.quad4(key, A(x0, 0, z), A(x1, 0, z), A(x1, hb, z), A(x0, ha, z), [0, 0, n]);
    for (const [x, h, n] of [[x0, ha, -1], [x1, hb, 1]] as [number, number, number][]) this.quad4(key, A(x, 0, z0), A(x, 0, z1), A(x, h, z1), A(x, h, z0), [n, 0, 0]);
  }

  private shell(t: number, ...pts: P[]) {
    const dn = (p: P): P => [p[0], p[1] - t, p[2]];
    if (pts.length === 4) { this.quad4("roof", pts[0]!, pts[1]!, pts[2]!, pts[3]!, [0, 1, 0]); this.quad4("roof", dn(pts[0]!), dn(pts[1]!), dn(pts[2]!), dn(pts[3]!), [0, -1, 0]); }
    else { this.tri3("roof", pts[0]!, pts[1]!, pts[2]!, [0, 1, 0]); this.tri3("roof", dn(pts[0]!), dn(pts[1]!), dn(pts[2]!), [0, -1, 0]); }
  }
  /** 下檐的四片梯形坡面共用角线，近檐处起翘。瓦垄沿落水方向铺到戗脊为止。 */
  private eaves(outer: Rect, low: number, inner: Rect, high: number, thickness: number, bend = .18) {
    const lift = Math.min(.65, (high - low) * .38);
    for (const alongX of [true, false]) for (const side of [-1, 1]) {
      const edge = (r: Rect) => {
        const a = alongX ? r[0] : r[1], b = alongX ? r[2] : r[3];
        const fixed = alongX ? (side > 0 ? r[3] : r[1]) : (side > 0 ? r[2] : r[0]);
        return { a, b, fixed };
      };
      const out = edge(outer), inside = edge(inner);
      const normal: P = alongX ? [0, 0, side] : [side, 0, 0], across: P = alongX ? [1, 0, 0] : [0, 0, 1];
      const at = (u: number, v: number): P => {
        const start = out.a + (inside.a - out.a) * v, end = out.b + (inside.b - out.b) * v;
        const s = start + (end - start) * u, d = out.fixed + (inside.fixed - out.fixed) * v;
        const upturn = lift * Math.pow(2 * u - 1, 6) * Math.pow(Math.max(0, 1 - v * 2), 2);
        const y = low + (high - low) * v * (1 - bend + bend * v) + upturn;
        return alongX ? [s, y, d] : [d, y, s];
      };
      const soup = this.soup("roof"), columns = 16, rows = 6;
      const grid = Array.from({ length: rows + 1 }, (_, j) => Array.from({ length: columns + 1 }, (_, k) => {
        const p = at(k / columns, j / rows);
        return { top: soup.vertex(p), bottom: soup.vertex([p[0], p[1] - thickness, p[2]]) };
      }));
      for (let j = 0; j < rows; j++) for (let k = 0; k < columns; k++) {
        const a = grid[j]![k]!, b = grid[j]![k + 1]!, c = grid[j + 1]![k + 1]!, d = grid[j + 1]![k]!;
        soup.quad(a.top, b.top, c.top, d.top, [0, 1, 0]);
        soup.quad(a.bottom, b.bottom, c.bottom, d.bottom, [0, -1, 0]);
        if (j === 0) soup.quad(a.top, b.top, b.bottom, a.bottom, normal);
        if (j === rows - 1) soup.quad(c.top, d.top, d.bottom, c.bottom, [-normal[0], 0, -normal[2]]);
      }
      const fascia = grid[0]!.map(p => soup.point(p.bottom));
      this.soup("struct").sweep(fascia, fascia.map(() => .085), 10);
      const count = Math.max(1, Math.round((out.b - out.a) / .46));
      for (let k = 0; k < count; k++) {
        const s = out.a + (out.b - out.a) * (k + .5) / count;
        const end = s < inside.a ? (s - out.a) / (inside.a - out.a) : s > inside.b ? (out.b - s) / (out.b - inside.b) : 1;
        const sections = Math.ceil(rows * end);
        const path = Array.from({ length: sections + 1 }, (_, n) => {
          const v = end * n / sections;
          const start = out.a + (inside.a - out.a) * v, finish = out.b + (inside.b - out.b) * v;
          return at((s - start) / (finish - start), v);
        });
        this.soup("roof").tile(path, across, .085, .08);
        // 椽头沿瓦垄下探，短边遇戗脊提前截到角梁，避免穿出屋面。
        const finish = Math.min(end * .89, 1.08 / Math.abs(inside.fixed - out.fixed));
        const tail = (v: number) => {
          const start = out.a + (inside.a - out.a) * v, last = out.b + (inside.b - out.b) * v;
          const p = at((s - start) / (last - start), v);
          p[1] -= thickness + .042;
          return p;
        };
        if (finish > .035) this.segment("struct", tail(0), tail(finish), .104, .122);
      }
      if (alongX) for (const u of [0, 1]) {
        const path = Array.from({ length: rows + 1 }, (_, j) => {
          const p = at(u, j / rows);
          p[1] += .09;
          return p;
        });
        this.sweep("roof", path, path.map((_, j) => j === 0 ? .16 : .12));
      }
    }
  }
  /** 硬山 / 悬山屋面：脊线沿 axis；檐口方向挑出 oe，山墙方向挑出 og（硬山约 0.1–0.15，悬山约 0.6–0.9）；ends 为真时山墙补三角墙。 */
  roofGable(x0: number, z0: number, x1: number, z1: number, yEave: number, pitch: number, oe: number, og: number, axis: "x" | "z" = "x", t = .15, ends = true) {
    const tp = Math.tan(pitch * DEG), c = Math.cos(pitch * DEG), x = axis === "x";
    const u0 = x ? x0 : z0, u1 = x ? x1 : z1, v0 = x ? z0 : x0, v1 = x ? z1 : x1, vc = (v0 + v1) / 2;
    const half = (v1 - v0) / 2 + oe, rise = (v1 - v0) / 2 * tp, yc = yEave + rise - half * tp / 2, len = half / c, uc = (u0 + u1) / 2, lu = u1 - u0 + og * 2;
    if (x) { this.tilt("roof", [uc, yc, vc + half / 2], [lu, t, len], 0, pitch); this.tilt("roof", [uc, yc, vc - half / 2], [lu, t, len], 0, -pitch); this.box("roof", uc, yEave + rise + .08, vc, lu, .26, .45); }
    else { this.tilt("roof", [vc + half / 2, yc, uc], [lu, t, len], 90, pitch); this.tilt("roof", [vc - half / 2, yc, uc], [lu, t, len], 90, -pitch); this.box("roof", vc, yEave + rise + .08, uc, .45, .26, lu); }
    const nr = Math.floor(lu / .48);
    for (const sign of [-1, 1]) {
      const offset = vc + sign * half, edgeY = yEave - oe * tp;
      for (let i = 0; i < nr; i++) {
        const u = uc - lu / 2 + (i + .5) * lu / nr, top = yEave + rise + t / (2 * c), bottom = edgeY + t / (2 * c);
        const path: P[] = x ? [[u, bottom, offset], [u, top, vc]] : [[offset, bottom, u], [vc, top, u]];
        this.soup("roof").tile(path, x ? [1, 0, 0] : [0, 0, 1], .075, .075);
        const low = edgeY - t / (2 * c) - .043, high = yEave - t / (2 * c) - .043;
        const brace = (v: number, y: number): P => x ? [u, y, v] : [v, y, u];
        this.segment("struct", brace(offset, low), brace(offset - sign * oe, high), .116, .128);
      }
      if (x) this.box("trim", uc, edgeY - .1, offset, lu, .18, .06);
      else this.box("trim", offset, edgeY - .1, uc, .06, .18, lu);
    }
    if (ends) for (const us of [u0, u1]) for (const d of [-1, 1]) { const p = (u: number, v: number, y: number): P => x ? [u, y, v] : [v, y, u]; this.tri3("wall", p(us + d * .1, v0, yEave), p(us + d * .1, v1, yEave), p(us + d * .1, vc, yEave + rise), x ? [d, 0, 0] : [0, 0, d]); }
  }
  /** 歇山屋面：脊线沿 axis，覆盖檐口线 (x0,z0)-(x1,z1)，檐口标高 yEave，坡度 pitch，出檐 over，收山 s（山花退进檐口线 s）。 */
  roofXieshan(x0: number, z0: number, x1: number, z1: number, yEave: number, pitch: number, over: number, s: number, axis: "x" | "z" = "x", t = .14) {
    const tp = Math.tan(pitch * DEG), x = axis === "x";
    const u0 = x ? x0 : z0, u1 = x ? x1 : z1, v0 = x ? z0 : x0, v1 = x ? z1 : x1, vc = (v0 + v1) / 2;
    const at = (u: number, v: number, y: number): P => x ? [u, y, v] : [v, y, u];
    const yR = yEave + (v1 - v0) / 2 * tp, yS = yEave + s * tp, yO = yEave - over * tp;
    this.eaves([x0 - over, z0 - over, x1 + over, z1 + over], yO, [x0 + s, z0 + s, x1 - s, z1 - s], yS, t);
    for (const g of [-1, 1]) {
      const vs = g > 0 ? v1 - s : v0 + s, us = g > 0 ? u1 - s : u0 + s;
      this.shell(t, at(u0 + s, vs, yS), at(u1 - s, vs, yS), at(u1 - s, vc, yR), at(u0 + s, vc, yR));
      const count = Math.round((u1 - u0 + 2 * over) / .46);
      for (let k = 0; k < count; k++) {
        const u = u0 - over + (u1 - u0 + 2 * over) * (k + .5) / count;
        if (u <= u0 + s + .1 || u >= u1 - s - .1) continue;
        this.soup("roof").tile([at(u, vs, yS), at(u, vc, yR)], x ? [1, 0, 0] : [0, 0, 1], .085, .08);
      }
      for (const k of [-1, 1]) this.sweep("roof", [at(us, vc, yR + .08), at(us, vc + k * (v1 - v0 - 2 * s) / 2, yS + .09)], [.15, .12]);
      for (const d of [-1, 1]) this.tri3("wall", at(us + d * .1, v0 + s, yS), at(us + d * .1, v1 - s, yS), at(us + d * .1, vc, yR), x ? [d, 0, 0] : [0, 0, d]);
    }
    const len = u1 - u0 - 2 * s + .6;
    if (x) this.box("roof", (u0 + u1) / 2, yR + .1, vc, len, .3, .5); else this.box("roof", vc, yR + .1, (u0 + u1) / 2, .5, .3, len);
    this.soup("roof").tile([at(u0 + s - .3, vc, yR + .25), at(u1 - s + .3, vc, yR + .25)], x ? [0, 0, 1] : [1, 0, 0], .2, .12);
    for (const g of [-1, 1]) {
      const end = g < 0 ? u0 + s : u1 - s;
      this.sweep("roof", [at(end, vc, yR + .2), at(end + g * .24, vc, yR + .45), at(end + g * .26, vc, yR + .7), at(end + g * .08, vc, yR + .84), at(end - g * .1, vc, yR + .8)], [.22, .16, .12, .08, .025]);
    }
  }
  /** 腰檐 / 披檐：外框 o 在标高 yO，内框 i 在标高 yI，四片斜板（厚 t）。 */
  pent(o: Rect, yO: number, i: Rect, yI: number, t = .12, bend = .18) {
    if (yI > yO) return this.eaves(o, yO, i, yI, t, bend);
    const [ox0, oz0, ox1, oz1] = o, [ix0, iz0, ix1, iz1] = i;
    this.shell(t, [ox0, yO, oz1], [ox1, yO, oz1], [ix1, yI, iz1], [ix0, yI, iz1]); this.shell(t, [ox0, yO, oz0], [ox1, yO, oz0], [ix1, yI, iz0], [ix0, yI, iz0]);
    this.shell(t, [ox0, yO, oz0], [ox0, yO, oz1], [ix0, yI, iz1], [ix0, yI, iz0]); this.shell(t, [ox1, yO, oz0], [ox1, yO, oz1], [ix1, yI, iz1], [ix1, yI, iz0]);
  }
}

/** 登记一件古建白模：和 white() 一样走原始白模口径，只是用古建套件。 */
export const whiteAnc = (name: string, purpose: string, theme: AssetTheme, build: (b: AB) => void, tags: string[] = []): ArchitecturePrototype => ({
  ...design(name, purpose, (): ModelPart[] => buildWhitebox(name, new AB(), build), "建筑", theme), raw: true, state: "原始", tags: ["白模", "预演", "建筑白模", ...tags],
});
