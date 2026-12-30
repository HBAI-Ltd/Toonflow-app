import { CLEAR, DEG, FH, PT, SLAB, WT, door, win, type Op } from "./whitebox";
import { parapet } from "./whiteboxBuildings";
import { facade } from "./whiteboxCity";
import { whiteAnc, type AB } from "./whiteboxAncientKit";
import { fenceRun } from "./whiteboxCompounds";
import { cone, ringSlab } from "./whiteboxRegional";
import type { ArchitecturePrototype } from "./structures";

// 建筑白模·现代院区：校园、医院院区、住宅小区、厂区、军营、农场。每个院区是十来栋楼加围墙、院门、旗杆等，按真实院区的楼距和楼间距摆好，
// 多层楼都设置贯通的双跑楼梯，各层从楼梯前室接户门或走廊。轴线以楼栋自身的外墙为准。
const tan = (d: number) => Math.tan(d * DEG);
type Mass = { x0: number; z0: number; x1: number; z1: number; floors: number; pitch?: number; door?: "+z" | "-z" | "+x" | "-x"; roof?: "flat" | "gable"; gpitch?: number; plan?: "school" | "ward" | "clinic" | "emergency" | "dorm" | "library" | "office" | "home"; portico?: boolean; balconies?: boolean; winW?: number };
/** 出挑的弧形楼板，前沿和两端的栏板、扶手沿楼板收进。顶层只留遮阳板。 */
function balcony(b: AB, x: number, y: number, z: number, shade: boolean) {
  const half = 2.18, segments = 14, bottom = y - (shade ? .14 : SLAB);
  const front = (t: number) => z + 1.85 - .86 * t * t;
  const rail = (x0: number, z0: number, x1: number, z1: number) => {
    const length = Math.hypot(x1 - x0, z1 - z0), yaw = Math.atan2(z0 - z1, x1 - x0) / DEG;
    b.boxYaw("rail", (x0 + x1) / 2, y + 1.08, (z0 + z1) / 2, length + .008, .06, .075, yaw);
    b.boxYaw("frame", (x0 + x1) / 2, y + .12, (z0 + z1) / 2, length + .008, .12, .085, yaw);
    for (const sign of [-1, 1]) b.quad4("glass", [x0, y + .18, z0], [x1, y + .18, z1], [x1, y + 1.05, z1], [x0, y + 1.05, z0], [sign * (z0 - z1), 0, sign * (x1 - x0)]);
  };
  for (let i = 0; i <= segments; i++) {
    const u = i * 2 / segments - 1, a = x + half * u, za = front(u);
    const rx = a - u * .08, rz = za - .09;
    if (!shade && i % 2 === 0) b.post("rail", rx, y, y + 1.08, rz, .052);
    if (i === segments) break;
    const v = u + 2 / segments, e = x + half * v, ze = front(v);
    b.quad4("trim", [a, bottom, za], [e, bottom, ze], [e, y, ze], [a, y, za], [0, 0, 1]);
    for (const h of [bottom, y]) b.quad4("floor", [a, h, z], [e, h, z], [e, h, ze], [a, h, za], [0, h === y ? 1 : -1, 0]);
    if (!shade) rail(rx, rz, e - v * .08, ze - .09);
  }
  for (const side of [-1, 1]) {
    const end = x + side * half, rx = end - side * .08;
    b.quad4("trim", [end, bottom, z], [end, bottom, front(1)], [end, y, front(1)], [end, y, z], [side, 0, 0]);
    if (!shade) rail(rx, z + WT / 2, rx, front(1) - .09);
  }
}

/** 板楼一梯两户。居室朝后，客餐厅朝前；两间卧室之间的卫生间都从户内通道进入。 */
function slabFlats(b: AB, cx: number, z: number, y: number) {
  for (const sign of [-1, 1]) {
    const along = (x: number, from: number, to: number, ops: Op[] = []) => b.wall("z", cx + sign * x, z + from, z + to, y, CLEAR, PT, ops);
    const across = (a: number, e: number, d: number, ops: Op[] = []) =>
      b.wall("x", z + d, cx + (sign < 0 ? -e : a), cx + (sign < 0 ? -a : e), y, CLEAR, PT, ops);
    const entry = (x: number, w = .95) => door(cx + sign * x, w);
    along(1.5, 6.05, 11.9, [door(z + 7.44, 1.12)]);
    for (const x of [6, 12]) along(x, .1, 5.14);
    across(1.5, 17.9, 5.14, [entry(3.6), entry(7.35), entry(10.72, .86), entry(13.24, .86), entry(16.5)]);
    // 湿区共用中间管墙，给卧室保留完整外窗。
    for (const x of [9.6, 14.4]) along(x, 2.86, 5.14);
    across(9.6, 14.4, 2.86);
    along(6, 7.65, 11.9, [door(z + 9.12, 1.36)]);
    along(12, 7.65, 11.9, [door(z + 9.12, 1.36)]);
    across(6, 12, 7.65, [entry(7.35, 1.28), { c: cx + sign * 10.03, w: 2.24, h: 1.16, sill: 1, glass: false }]);
  }
}

/** 根据房间用途把外窗开间分到两翼。穿过中间前室，可连续走到东西两端。 */
function roomWings(b: AB, m: Mass, y: number, stairX: number, step: number) {
  const { x0, x1, z0, z1, plan } = m, cx = (x0 + x1) / 2;
  const medical = plan === "ward" || plan === "clinic" || plan === "emergency";
  const rear = z0 + 6.05, front = z1 - z0 >= 14 ? z1 - 5.5 : z0 + 8.32;
  const bank = (a: number, e: number, back: boolean) => {
    const corridor = back ? rear : front, outside = back ? z0 + .1 : z1 - .1;
    const wide = plan === "library" || (back && plan === "school");
    const bays = Math.max(1, Math.round((e - a) / (wide ? 2 * step : step)));
    const cuts = [a];
    for (let k = 1; k < bays; k++) {
      const axis = x0 + step * Math.round((a + (e - a) * k / bays - x0) / step);
      if (axis - cuts[cuts.length - 1]! > 2.68 && e - axis > 2.68) cuts.push(axis);
    }
    cuts.push(e);
    const doors: Op[] = [];
    for (let k = 1; k < cuts.length; k++) {
      const x = cuts[k - 1]!, end = cuts[k]!, span = end - x;
      if (k > 1) b.wall("z", x, Math.min(corridor, outside), Math.max(corridor, outside), y, CLEAR, PT);
      if (wide && span > 7.2) {
        doors.push(door(x + 1.13, 1.16), win((x + end) / 2, span - 4.35, .66, 1.73), door(end - 1.13, 1.16));
      } else {
        doors.push(door((x + end) / 2, medical ? 1.5 : 1.04, 2.2));
      }
    }
    b.wall("x", corridor, a, e, y, CLEAR, PT, doors);
  };
  const gap = medical ? 2.46 : 1.6;
  if (plan === "clinic") {
    // 北侧保留二层连廊正对的轴线，楼梯间移至西侧一跨。
    b.wall("z", cx + gap, z0 + .1, rear, y, CLEAR, PT);
    bank(x0 + .1, stairX - 1.5, true);
    bank(cx + gap, x1 - .1, true);
  } else if (m.floors > 1) {
    bank(x0 + .1, stairX - 1.5, true);
    bank(stairX + 1.5, x1 - .1, true);
  } else bank(x0 + .1, x1 - .1, true);
  if (z1 - z0 < 11.7) return;
  for (const side of [-1, 1]) {
    b.wall("z", cx + side * gap, front, z1 - .1, y, CLEAR, PT);
    bank(side > 0 ? cx + gap : x0 + .1, side > 0 ? x1 - .1 : cx - gap, false);
  }
}

/** 顶层只留已经到达的梯口和平台，不再把一跑台阶顶入屋顶板。 */
function campusStair(b: AB, x: number, z: number, y: number, last: boolean) {
  if (!last) return b.doglegCore(x, z, y, { back: false, window: false });
  for (const side of [-1, 1]) b.wall("z", x + side * 1.5, z - 3, z + 3, y, CLEAR, WT);
  b.wall("x", z + 3, x - 1.4, x + 1.4, y, CLEAR, PT, [door(x)]);
  b.rail(x + .08, z + .98, x + 1.36, z + .98, y);
}

/** 两根圆柱支起向街面外挑的弧形雨棚，踏步和平台在同一轴线上。 */
function entrancePorch(b: AB, x: number, z: number) {
  b.box("base", x, SLAB / 2, z + 1.08, 4.2, SLAB, 2.16);
  b.box("stair", x, .05, z + 2.34, 4.6, .1, .36);
  const front = (t: number, h: number): [number, number, number] => [x + t * 2.4, h, z + 3.12 - .92 * t * t];
  for (const side of [-1, 1]) {
    b.cyl("struct", x + side * 1.56, z + 1.84, SLAB, 2.9, .145, 16);
    b.quad4("trim", [x + side * 2.4, 2.9, z], front(side, 2.9), front(side, 3.1), [x + side * 2.4, 3.1, z], [side, 0, 0]);
  }
  for (let i = 0; i < 16; i++) {
    const a = i / 8 - 1, e = (i + 1) / 8 - 1;
    for (const h of [2.9, 3.1]) b.quad4("roof", [x + a * 2.4, h, z], [x + e * 2.4, h, z], front(e, h), front(a, h), [0, h === 2.9 ? -1 : 1, 0]);
    b.quad4("trim", front(a, 2.9), front(e, 2.9), front(e, 3.1), front(a, 3.1), [0, 0, 1]);
    b.segment("frame", front(a, 3.1), front(e, 3.1), .11, .075);
  }
}

/** 每层楼板都按梯段开洞，外墙和隔墙沿同一套窗轴排布。 */
export function mass(b: AB, m: Mass) {
  const { x0, z0, x1, z1 } = m, W = x1 - x0, D = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, p = m.pitch ?? 4.5, ww = m.winW ?? 2.4, door0 = m.door ?? "+z";
  const scx = m.plan === "clinic" ? cx - p : cx, scz = z0 + 3.05;
  const step = W / Math.max(1, Math.floor(W / p));
  const wins = (len: number, mid: number): number[] => { const n = Math.max(1, Math.floor(len / p)); return Array.from({ length: n }, (_, i) => mid - len / 2 + (i + .5) * len / n); };
  const isBalcony = (c: number) => Math.abs(c - cx) < p || Math.abs(c - cx) > W / 2 - p;
  const opsFor = (side: "+z" | "-z" | "+x" | "-x", k: number): Op[] => {
    const alongX = side.endsWith("z"), len = alongX ? W : D, mid = alongX ? cx : cz, cs = wins(len, mid);
    if (m.balconies && side === "+z" && k > 0) {
      const ops: Op[] = [win(mid, 1.38, 2.42, .12)];
      for (const c of cs) {
        if (isBalcony(c)) ops.push(door(c - .96, 1, 2.35), win(c + .62, 1.82, 2.2, .15));
        else ops.push(win(c, 3.12, 1.84, .56));
      }
      return ops;
    }
    const link = k === 1 && ((m.plan === "ward" && side === "+z") || (m.plan === "clinic" && side === "-z"));
    const entry = link || (side === door0 && k === 0);
    const opening = link ? 4.4 : 1.8;
    const at = !alongX && m.plan === "dorm" ? z0 + 8 : mid;
    const ops = entry ? [door(at, opening, 2.4)] : [];
    const seams: number[] = [];
    if (side === "-z" && m.floors > 1) seams.push(scx - 1.5, scx + 1.5);
    if (side === "-z" && m.plan === "clinic") seams.push(cx + 2.46);
    if (side === "+z" && m.plan && D >= 11.7) {
      const gap = m.plan === "clinic" || m.plan === "ward" || m.plan === "emergency" ? 2.46 : 1.6;
      seams.push(cx - gap, cx + gap);
    }
    if (!alongX && m.plan) seams.push(z0 + (m.balconies ? 5.14 : 6.05), D >= 14 ? z1 - 5.5 : z0 + 8.32);
    for (const c of cs) {
      let a = c - ww / 2, e = c + ww / 2;
      if (entry && Math.abs(c - at) < (opening + ww) / 2 + .2) continue;
      for (const joint of seams) {
        if (joint < c) a = Math.max(a, joint + .22);
        else e = Math.min(e, joint - .22);
      }
      if (e - a > .72) ops.push(win((a + e) / 2, e - a, 1.5, .9));
    }
    if (alongX && !entry && m.floors > 1) {
      const axis = side === "-z" ? scx : cx;
      if (ops.every(op => Math.abs(op.c - axis) > op.w / 2 + .95)) ops.push(win(axis, 1.42, 2.12, .23));
    }
    return ops;
  };
  for (let k = 0; k <= m.floors; k++) {
    const y = k * FH + SLAB;
    b.slab(x0, z0, x1, z1, y, SLAB, k > 0 && k < m.floors ? [b.coreRect(scx, scz, {}, -2.9, .92, 1.4)] : undefined, k === m.floors ? "roof" : "floor");
    if (m.balconies && k > 0) for (const c of wins(W, cx).filter(isBalcony)) balcony(b, c, y, z1, k === m.floors);
    if (k === m.floors) { if (m.roof === "gable") b.roofGable(x0, z0, x1, z1, y, m.gpitch ?? 25, .6, .4, W >= D ? "x" : "z"); else parapet(b, x0, z0, x1, z1, y); break; }
    facade(b, "z", x0, z0, z1, y, CLEAR, WT, opsFor("-x", k));
    facade(b, "z", x1, z0, z1, y, CLEAR, WT, opsFor("+x", k));
    for (const sign of [-1, 1]) {
      const front = sign === 1, z = front ? z1 : z0;
      const openings = opsFor(front ? "+z" : "-z", k);
      facade(b, "x", z, x0, x1, y, CLEAR, WT, openings);
      if (m.floors < 2) continue;
      for (const op of openings) {
        if (!op.glass || op.sill < .3) continue;
        const depth = front ? .68 : .34;
        b.box("trim", op.c, y + op.sill - .09, z + sign * .23, op.w + .36, .12, .32);
        b.box("frame", op.c, y + op.sill + op.h + .14, z + sign * (depth / 2 + .09), op.w + .54, .11, depth);
        if (front) for (const side of [-1, 1]) b.box("trim", op.c + side * (op.w / 2 + .12), y + op.sill + op.h / 2, z + .26, .13, op.h + .17, .35);
      }
    }
    if (m.floors > 1) campusStair(b, scx, scz, y, k === m.floors - 1);
    if (m.balconies) slabFlats(b, cx, z0, y);
    else if (m.plan) roomWings(b, m, y, scx, step);
  }
  if (m.floors < 2 || m.roof === "gable") return;
  const top = m.floors * FH + SLAB;
  for (const sign of [-1, 1]) {
    const x = sign < 0 ? x0 : x1, z = sign < 0 ? z0 : z1;
    b.box("trim", cx, top - .12, z + sign * .28, W + 1.12, .16, .56);
    b.box("trim", x + sign * .28, top - .12, cz, .56, .16, D);
    if (m.balconies) b.box("struct", cx + sign * .96, top / 2 + .5, z1 + .28, .25, top + 1, .58);
    if (m.portico && !m.balconies) b.box("struct", cx + sign * 1.1, (top + 2.9) / 2, z1 + .27, .19, top - 2.9, .54);
    b.box("trim", scx + sign * 1.5, top / 2, z0 - .19, .18, top, .38);
  }
  if (m.portico) entrancePorch(b, cx, z1);
}
/** 住院楼与门诊楼二层共用同一个楼面标高。中跨用玻璃拼接，两侧 V 形支架让出首层通道。 */
function hospitalLink(b: AB) {
  const deck = FH + SLAB, roof = 2 * FH;
  b.slab(-3, -12, 3, 4, deck, .3, undefined, "floor");
  b.slab(-3.2, -12, 3.2, 4, roof + SLAB, SLAB, undefined, "roof");
  for (const sign of [-1, 1]) {
    const x = sign * 2.9;
    b.box("struct", x, deck - .27, -4, .2, .48, 16);
    b.box("frame", x, deck + .12, -4, .16, .24, 16);
    b.box("frame", x, roof - .09, -4, .16, .18, 16);
    for (let i = 0; i < 8; i++) {
      const z = -12 + i * 2;
      b.box("glass", x, (deck + roof) / 2, z + 1, .032, CLEAR - .31, 1.95);
      if (i > 0) b.col(x, z, deck, roof, .115);
    }
    for (const z of [-8, 0]) {
      b.cyl("struct", x, z, 0, 1.55, .2, 16);
      for (const side of [-1, 1]) b.strut("struct", [x, 1.45, z], [x, deck - .43, z + 1.18 * side], .2, .18);
    }
  }
}

/** 厂房外壳：单层高墙（净高 h）、屋面双坡或锯齿、正面 n 个大门、各面高窗。 */
export function shed(b: AB, x0: number, z0: number, x1: number, z1: number, h: number, o: { roof?: "gable" | "saw"; pitch?: number; doors?: number; doorW?: number } = {}) {
  const W = x1 - x0, D = z1 - z0, n = o.doors ?? 1, dw = o.doorW ?? 4, hi = Math.min(h - 1.68, Math.max(2.6, h - 2.4));
  const dh = Math.min(4.2, h - .62), entries = Array.from({ length: n }, (_, i) => x0 + (i + .5) * W / n);
  b.slab(x0, z0, x1, z1, .3, .3);
  const hw = (len: number, from: number) => Array.from({ length: Math.max(1, Math.floor(len / 6)) }, (_, i) => from + (i + .5) * len / Math.max(1, Math.floor(len / 6))).map(c => win(c, 2, 1.4, hi));
  const windows = hw(W, x0).filter(c => entries.every(d => Math.abs(d - c.c) > dw / 2 + 1.35));
  facade(b, "x", z1, x0, x1, .3, h, .3, [...entries.map(c => door(c, dw, dh)), ...windows]);
  // 门头罩壳、卷帘导轨与悬挑卸货雨棚，侧支臂落在门垛上，保留全部通行宽度。
  for (const c of entries) {
    const top = .3 + dh, reach = Math.min(1.9, dw * .56);
    b.box("struct", c, top + .18, z1 + .28, dw + .56, .32, .4);
    b.strut("roof", [c, top + .32, z1 + .2], [c, top + .16, z1 + reach], dw + .88, .08);
    b.box("trim", c, top + .14, z1 + reach, dw + .92, .15, .09);
    for (const side of [-1, 1]) {
      const x = c + side * (dw / 2 + .15);
      b.box("struct", x, .3 + dh / 2, z1 + .2, .22, dh, .22);
      b.box("frame", x, .3 + dh / 2, z1 + .32, .115, dh, .04);
      b.strut("rail", [x, top - reach * .38, z1 + .26], [x, top + .12, z1 + reach - .09], .075, .075);
    }
  }
  facade(b, "x", z0, x0, x1, .3, h, .3, hw(W, x0)); facade(b, "z", x0, z0, z1, .3, h, .3, hw(D, z0)); facade(b, "z", x1, z0, z1, .3, h, .3, hw(D, z0));
  if (o.roof === "saw") b.sawtooth(x0, z0, x1, z1, .3 + h, Math.max(2, Math.round(D / 6)), 20); else b.roofGable(x0, z0, x1, z1, .3 + h, o.pitch ?? 12, .5, .3, W >= D ? "x" : "z");
}
const mk = (name: string, what: string, build: (b: AB) => void, tags: string[]) => whiteAnc(`白模·院区·${name}`, `白模预演现代院区：${what}；原点在院区中心，+z 为正面（院门一侧），地面标高 0`, "现代", build, ["院区", "建筑群", ...tags]);

export const whiteCampusDesigns: ArchitecturePrototype[] = [
  mk("校园·校门教学楼图书馆食堂宿舍操场·110m×84m", "中小学校园：围墙 110m×84m 厚 0.3 高 2.4（正面 10m 宽的校门洞、门柱 1.2m 见方高 5m 两根、传达室一间），门内旗杆一根（高 12m），自 +z 向 -z：两栋三层教学楼（各 40m×12m、每层四间双门教室、办公室、中走廊和楼梯间，正面朝校门）、两层图书馆（24m×18m）、单层坡顶食堂（28m×16m）、四层宿舍楼（30m×10m），院后一个椭圆煤渣跑道（外缘 60m×18m、红色），青春、校园、悬疑和成长戏", b => {
    b.group("track", "跑道", "#b5503a", { roughness: .95 });
    mass(b, { x0: -45, z0: 8, x1: -5, z1: 20, floors: 3, plan: "school", portico: true }); mass(b, { x0: 5, z0: 8, x1: 45, z1: 20, floors: 3, plan: "school", portico: true });
    mass(b, { x0: -12, z0: -20, x1: 12, z1: -2, floors: 2, plan: "library", pitch: 4 }); mass(b, { x0: -52, z0: -26, x1: -24, z1: -10, floors: 1, roof: "gable", door: "+x" }); mass(b, { x0: 22, z0: -30, x1: 52, z1: -20, floors: 4, door: "-x", plan: "dorm" }); mass(b, { x0: -14, z0: 32, x1: -8, z1: 37, floors: 1 });
    for (const x of [-5, 5]) b.box("struct", x, 2.5, 40, 1.2, 5, 1.2); b.cyl("struct", 0, 26, 0, 12, .12, 8); b.box("base", 0, .3, 26, 3, .6, 3);
    ringSlab(b, "track", 20, 24, .06, .06, 48, [0, -34], { sc: [1.25, .38] });
    fenceRun(b, -55, 40, -5, 40, 2.4, .3); fenceRun(b, 5, 40, 55, 40, 2.4, .3); fenceRun(b, -55, -42, 55, -42, 2.4, .3); for (const x of [-55, 55]) fenceRun(b, x, -42, x, 40, 2.4, .3);
  }, ["校园", "学校", "青春", "教学楼"]),

  mk("医院院区·门诊急诊住院医技·110m×66m", "综合医院院区：围墙 110m×66m 厚 0.4 高 2.4（正面 12m 宽的大门），门诊楼（四层 54m×16m、门口 12m×6m 的雨棚）、住院楼（八层 42m×14m、与门诊楼用 6m 宽的二层连廊相连）、急诊楼（单层 20m×14m、救护车雨棚 12m×6m）、医技楼（三层 20m×20m）、太平间（单层 10m×10m），门诊楼和住院楼各带楼梯间和候诊走廊，二层连廊两端设通行门洞，医疗、悬疑、末日和现代都市戏", b => {
    mass(b, { x0: -27, z0: 4, x1: 27, z1: 20, floors: 4, plan: "clinic", pitch: 4.5 }); b.slab(-6, 20, 6, 26, 3.4, .2, undefined, "roof"); for (const x of [-5.6, 5.6]) b.col(x, 25.6, SLAB, 3.4, .3);
    mass(b, { x0: -21, z0: -26, x1: 21, z1: -12, floors: 8, plan: "ward", pitch: 4.2 });
    hospitalLink(b);
    mass(b, { x0: -50, z0: 4, x1: -30, z1: 18, floors: 1, door: "+z", plan: "emergency" }); b.slab(-48, 18, -36, 24, 3.4, .2, undefined, "roof"); for (const x of [-47.6, -36.4]) b.col(x, 23.6, SLAB, 3.4, .3);
    mass(b, { x0: 32, z0: -8, x1: 52, z1: 12, floors: 3, door: "-x", plan: "office" }); mass(b, { x0: 38, z0: -30, x1: 48, z1: -20, floors: 1, door: "-x" });
    fenceRun(b, -55, 32, -6, 32, 2.4, .4); fenceRun(b, 6, 32, 55, 32, 2.4, .4); fenceRun(b, -55, -34, 55, -34, 2.4, .4); for (const x of [-55, 55]) fenceRun(b, x, -34, x, 32, 2.4, .4);
  }, ["医院", "院区", "门诊", "急诊"]),

  mk("住宅小区·六栋板楼·会所·门岗·124m×80m", "住宅小区：围墙 124m×80m 厚 0.3 高 2.0（正面 12m 宽的小区大门、两侧各一间 3m×3m 的门岗），六栋五层板楼（各 36m×12m、两排三列、开间 6m、一梯两户、每户三间卧室及独立厨卫，南向带弧形阳台和入口柱廊）和一栋两层会所（24m×14m），楼距 20m，都市生活、邻里、悬疑和家庭戏", b => {
    for (const [x0, x1] of [[-58, -22], [-18, 18], [22, 58]] as [number, number][]) for (const [z0, z1] of [[-30, -18], [0, 12]] as [number, number][]) mass(b, { x0, z0, x1, z1, floors: 5, pitch: 6, plan: "home", balconies: true, portico: true });
    mass(b, { x0: -12, z0: 24, x1: 12, z1: 38, floors: 2, plan: "library", pitch: 4 }); for (const x of [-9, 9]) mass(b, { x0: x - 1.5, z0: 40.4, x1: x + 1.5, z1: 43.4, floors: 1, door: x < 0 ? "+x" : "-x" });
    fenceRun(b, -62, 44, -8, 44, 2, .3); fenceRun(b, 8, 44, 62, 44, 2, .3); fenceRun(b, -62, -36, 62, -36, 2, .3); for (const x of [-62, 62]) fenceRun(b, x, -36, x, 44, 2, .3);
  }, ["小区", "住宅", "邻里", "家庭"]),

  mk("厂区·车间锯齿屋面·办公楼·烟囱·仓库·门房·110m×70m", "工厂厂区：围墙 110m×70m 厚 0.4 高 2.8（正面 8m 宽的厂门、门房一间），两座单层车间（36m×18m 净高 8、一座双坡一座锯齿屋面、每座两个 4m 宽的大门）、三层办公楼（30m×12m 带楼梯间）、仓库（24m×14m 净高 6、一个 5m 大门）、一座高 45m 的砖烟囱（底径 4.8 顶径 2.6），工业、劳资、罢工和工厂犯罪戏", b => {
    shed(b, -50, -12, -14, 6, 8, { roof: "gable", doors: 2 }); shed(b, -50, -34, -14, -16, 8, { roof: "saw", doors: 2 }); mass(b, { x0: -10, z0: 10, x1: 20, z1: 22, floors: 3, plan: "office", portico: true });
    shed(b, 8, -26, 32, -12, 6, { roof: "gable", doors: 1, doorW: 5 }); b.base(33, -3, 39, 3, .8); cone(b, "wall", 2.4, .8, 1.3, 45, 16, .35, [36, 0]);
    mass(b, { x0: 5, z0: 29.5, x1: 11, z1: 34.5, floors: 1, door: "-x" }); fenceRun(b, -55, 35, -4, 35, 2.8, .4); fenceRun(b, 4, 35, 55, 35, 2.8, .4); fenceRun(b, -55, -35, 55, -35, 2.8, .4); for (const x of [-55, 55]) fenceRun(b, x, -35, x, 35, 2.8, .4);
  }, ["厂区", "工厂", "车间", "罢工"]),

  mk("军营·营房指挥楼车库操场哨塔·120m×80m", "军营：围墙 120m×80m 厚 0.4 高 3.0（正面 10m 宽的营门、门岗一间、四角四座 6m 高的木哨塔），四栋两层营房（40m×10m、窗距 4.5m）、三层指挥楼（24m×12m 带楼梯间）、车库（36m×16m 四个 4m 大门）、旗杆一根（高 14m）、椭圆跑道（外缘 40m×14m），战争、军旅、训练和军事基地戏", b => {
    b.group("track", "跑道", "#b5503a", { roughness: .95 });
    for (const [x0, z0] of [[-52, -32], [-52, -16], [12, -32], [12, -16]] as [number, number][]) mass(b, { x0, z0, x1: x0 + 40, z1: z0 + 10, floors: 2, door: "+z", plan: "dorm" });
    mass(b, { x0: -12, z0: 8, x1: 12, z1: 20, floors: 3, plan: "office", portico: true }); shed(b, -52, 10, -16, 26, 5, { roof: "gable", doors: 4 });
    b.cyl("struct", 0, 28, 0, 14, .14, 8); b.box("base", 0, .3, 28, 3, .6, 3); ringSlab(b, "track", 14, 17, .06, .06, 36, [36, 20], { sc: [1.4, .5] });
    mass(b, { x0: 8, z0: 35.4, x1: 14, z1: 39.4, floors: 1, door: "-z" });
    for (const [x, z] of [[-58, -38], [58, -38], [-58, 38], [58, 38]] as [number, number][]) { for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.strut("struct", [x + sx * 1.6, 0, z + sz * 1.6], [x + sx * 1.3, 6, z + sz * 1.3], .26, .26); b.slab(x - 1.7, z - 1.7, x + 1.7, z + 1.7, 6.2, .2, undefined, "floor"); b.wall("x", z + 1.6, x - 1.6, x + 1.6, 6.2, 2.2, .1, [win(x, 2, 1, 1)]); b.wall("x", z - 1.6, x - 1.6, x + 1.6, 6.2, 2.2, .1); for (const sx of [-1, 1]) b.wall("z", x + sx * 1.6, z - 1.6, z + 1.6, 6.2, 2.2, .1); b.hip(x - 1.7, z - 1.7, x + 1.7, z + 1.7, 8.4, 28, .7, .1); }
    fenceRun(b, -60, 40, -5, 40, 3, .4); fenceRun(b, 5, 40, 60, 40, 3, .4); fenceRun(b, -60, -40, 60, -40, 3, .4); for (const x of [-60, 60]) fenceRun(b, x, -40, x, 40, 3, .4);
  }, ["军营", "营房", "军旅", "训练"]),

  mk("农场·农舍谷仓马厩筒仓围栏·90m×56m", "农场牧场：一栋两层农舍（14m×9m、25° 双坡屋面带门廊 3m 深）、谷仓（20m×14m 墙高 6、两个 4m 宽 4.5m 高的大门、22° 双坡屋面）、马厩（24m×8m 单层 六个 1.2m 马栏门）、两座径 6.4 高 16 的筒仓（顶带浅锥顶），牧场四周一圈 1.3m 高的木围栏（立柱每 3m 一根、上下两道横栏、正面留 6m 宽的入口），美国乡村、西部、牧场和恐怖戏", b => {
    mass(b, { x0: -14, z0: 2, x1: 2, z1: 11, floors: 2, plan: "home", roof: "gable", gpitch: 25 }); b.slab(-9, 11, -3, 14, .3, .2, undefined, "floor"); for (const x of [-8.6, -3.4]) b.col(x, 13.6, .3, 3, .2); b.slab(-9.4, 11, -2.6, 14.4, 3.1, .15, undefined, "roof");
    shed(b, 10, -12, 30, 2, 6, { roof: "gable", pitch: 22, doors: 2, doorW: 4 }); shed(b, -30, -12, -6, -4, 3.2, { roof: "gable", pitch: 20, doors: 6, doorW: 1.2 });
    for (const z of [-2, 9]) { b.cyl("wall", 38, z, 0, 16, 3.2, 16); cone(b, "roof", 3.4, 16, 0, 18, 16, .15, [38, z]); }
    for (let x = -45; x <= 45.1; x += 3) for (const z of [-28, 28]) b.col(x, z, 0, 1.3, .12, "rail"); for (let z = -28; z <= 28.1; z += 3) for (const x of [-45, 45]) b.col(x, z, 0, 1.3, .12, "rail");
    for (const y of [.5, 1.1]) { b.beamH("x", -28, -45, 45, y + .05, .06, .08, "rail"); b.beamH("z", -45, -28, 28, y + .05, .06, .08, "rail"); b.beamH("z", 45, -28, 28, y + .05, .06, .08, "rail"); b.beamH("x", 28, -45, -3, y + .05, .06, .08, "rail"); b.beamH("x", 28, 3, 45, y + .05, .06, .08, "rail"); }
  }, ["农场", "牧场", "谷仓", "乡村"]),
];

void tan;
