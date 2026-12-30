import type { P } from "./ruinKit";
import { CLEAR, FH, PT, SLAB, WB, WT, door, white, win, type Op, type Rect } from "./whitebox";
import { bld, parapet } from "./whiteboxBuildings";
import { whiteAnc } from "./whiteboxAncientKit";
import type { ArchitecturePrototype } from "./structures";

// 建筑白模·现代城市：高层住宅塔楼和办公塔楼（整栋 + 可垂直堆叠的标准层 / 屋顶层模块）、骑楼街、握手楼、烂尾楼、停车楼、机关柱廊大楼，
// 以及加油站、高架桥、隧道。层高统一 3.0（楼板 0.2 + 净高 2.8），标准层模块的楼板底面在 y=0、上下对齐，可以直接叠成任意层数。
const lo = Math.min, hi = Math.max;
const site = (name: string, what: string, build: (b: WB) => void, tags: string[]) => white(`白模·场地·${name}`, `白模预演城市场地建筑：${what}；原点在平面中心，+z 为正面，地面标高 0，层高 3.0`, "现代", build, ["场地", ...tags]);

/** 整面外墙：沿 axis（"x" 沿 x、z 固定；"z" 沿 z、x 固定）从 from 到 to，底 y0、高 h、厚 t；洞口保留侧壁、内外饰面和一片双面玻璃。 */
export function facade(b: WB, axis: "x" | "z", fixed: number, from: number, to: number, y0: number, h: number, t: number, ops: Op[], key = "wall") {
  const pt = (u: number, y: number, s: number): P => axis === "x" ? [u, y, fixed + s * t / 2] : [fixed + s * t / 2, y, u];
  const nr = (s: number): P => axis === "x" ? [0, 0, s] : [s, 0, 0], nu = (s: number): P => axis === "x" ? [s, 0, 0] : [0, 0, s];
  const face = (ua: number, ub: number, ya: number, yb: number) => { if (ub - ua < .01 || yb - ya < .01) return; for (const s of [1, -1]) b.quad4(key, pt(ua, ya, s), pt(ub, ya, s), pt(ub, yb, s), pt(ua, yb, s), nr(s)); };
  let cur = from;
  for (const o of [...ops].sort((p, q) => p.c - q.c)) {
    const a = Math.max(from, o.c - o.w / 2), e = Math.min(to, o.c + o.w / 2); if (e <= a + .01) continue;
    const ya = y0 + o.sill, yb = ya + o.h;
    face(cur, a, y0, y0 + h); face(a, e, y0, ya); face(a, e, yb, y0 + h);
    b.quad4(key, pt(a, ya, 1), pt(a, ya, -1), pt(a, yb, -1), pt(a, yb, 1), nu(1)); b.quad4(key, pt(e, ya, 1), pt(e, ya, -1), pt(e, yb, -1), pt(e, yb, 1), nu(-1));
    if (o.sill > .01) b.quad4(key, pt(a, ya, 1), pt(e, ya, 1), pt(e, ya, -1), pt(a, ya, -1), [0, 1, 0]);
    b.quad4(key, pt(a, yb, 1), pt(e, yb, 1), pt(e, yb, -1), pt(a, yb, -1), [0, -1, 0]);
    if (o.glass) for (const s of [1, -1]) b.quad4("glass", pt(a, ya, 0), pt(e, ya, 0), pt(e, yb, 0), pt(a, yb, 0), nr(s));
    cur = Math.max(cur, e);
  }
  face(cur, to, y0, y0 + h);
  for (const [u, s] of [[from, -1], [to, 1]] as [number, number][]) b.quad4(key, pt(u, y0, -1), pt(u, y0, 1), pt(u, y0 + h, 1), pt(u, y0 + h, -1), nu(s));
  // 内外两面原有的八个角点共用索引，封闭窗框、门套与线脚的侧边。
  const sorted = [...ops].sort((p, q) => p.c - q.c);
  const strip = (k: string, ua: number, ub: number, ya: number, yb: number, depth = t + .024) => {
    if (ub - ua <= .005 || yb - ya <= .005) return;
    const u = (ua + ub) / 2, y = (ya + yb) / 2;
    if (axis === "x") b.box(k, u, y, fixed, ub - ua, yb - ya, depth);
    else b.box(k, fixed, y, u, depth, yb - ya, ub - ua);
  };
  const band = (ya: number, yb: number, blocked: (o: Op) => boolean) => {
    let cur = from;
    for (const o of sorted) {
      if (!blocked(o)) continue;
      const a = Math.max(from, o.c - o.w / 2), e = Math.min(to, o.c + o.w / 2);
      if (e <= a) continue;
      strip("trim", cur, a, ya, yb, t + .06);
      cur = Math.max(cur, e);
    }
    strip("trim", cur, to, ya, yb, t + .06);
  };
  for (const o of sorted) {
    const a = Math.max(from, o.c - o.w / 2), e = Math.min(to, o.c + o.w / 2);
    if (e <= a + .3 || !o.glass && (o.sill >= .05 || o.h < 1.8)) continue;
    const ya = y0 + o.sill, yb = ya + o.h, f = o.glass ? .07 : .08;
    strip("frame", a - f, a, o.glass ? ya - f : y0, yb + f);
    strip("frame", e, e + f, o.glass ? ya - f : y0, yb + f);
    strip("frame", a, e, yb, yb + f);
    if (o.glass) {
      strip("frame", a, e, ya - f, ya);
      const m = (a + e) / 2, ym = (ya + yb) / 2;
      if (e - a > 1.1) strip("frame", m - .02, m + .02, ya, yb, .04);
      if (o.h > 1.3) strip("frame", a, e, ym - .02, ym + .02, .034);
    }
  }
  if (h >= 2.5) {
    if (y0 < .35) band(y0, y0 + .5, o => o.sill < .5);
    band(y0 + h - .14, y0 + h, o => o.sill + o.h > h - .14);
  }
}

// 塔楼核心筒（住宅和办公共用）：楼梯在 x∈[-4.5,-1.5]、z∈[-3,3]（门开向东侧电梯厅），两部电梯井在 x∈[1.8,4.2]，电梯厅宽 3.3m 夹在中间。
const shafts: [number, number][] = [[-3, -.6], [.6, 3]];
const shaftWalls = (b: WB, y: number) => { for (const [a, e] of shafts) { b.wall("z", 1.8, a, e, y, CLEAR, WT, [door((a + e) / 2, 1.2, 2.1)]); b.wall("z", 4.2, a, e, y, CLEAR, WT); b.wall("x", a, 1.8, 4.2, y, CLEAR, WT); b.wall("x", e, 1.8, 4.2, y, CLEAR, WT); } };
const towerHoles = (b: WB): Rect[] => [b.coreRect(-3, 0, {}, -2.9, .92, 1.4), ...shafts.map(([a, e]) => [1.8, a, 4.2, e] as Rect)];
const stairCore = (b: WB, y: number) => b.doglegCore(-3, 0, y, { door: false, window: false, sideOps: [[], [door(2, 1, 2.1)]] });

// 门套落在洞口两边，雨棚的下缘高于门楣，支臂都从两侧门垛出挑。
function entryCanopy(b: WB, face: number, y: number, opening: number, reach: number) {
  const width = opening + 1.6, jamb = opening / 2 + .22;
  const level = y + 2.58;
  b.box("roof", 0, level, face + reach / 2, width, .12, reach);
  b.box("trim", 0, level - .035, face + reach, width + .08, .2, .12);
  b.box("struct", 0, y + 2.49, face + .1, width - .7, .18, .38);
  for (const s of [-1, 1]) {
    b.box("struct", s * jamb, y + 1.22, face + .085, .32, 2.44, .37);
    b.box("frame", s * (jamb + .05), y + 1.22, face + .282, .095, 2.44, .05);
    b.strut("rail", [s * jamb, y + 2.75, face], [s * jamb, level + .05, face + reach - .15], .065, .065);
  }
}

// 楼板边沿与女儿墙外侧分开收口，标准层底部和屋顶模块共用同一个叠放基准。
function slabEdge(b: WB, half: number, y: number, projection: number, key: string) {
  for (const s of [-1, 1]) {
    b.box(key, 0, y - SLAB / 2, s * (half + projection / 2), 2 * (half + projection), SLAB, projection);
    b.box(key, s * (half + projection / 2), y - SLAB / 2, 0, projection, SLAB, 2 * half);
  }
}

function towerRoof(b: WB, y: number, half: number, x: number, z: number, entry: Op) {
  slabEdge(b, half, y, .45, "trim");
  parapet(b, -half, -half, half, half, y);
  b.wall("x", z, -x, x, y, CLEAR, WT, [entry]);
  b.wall("x", -z, -x, x, y, CLEAR, WT);
  for (const s of [-1, 1]) {
    b.wall("z", s * x, -z, z, y, CLEAR, WT);
    b.box("equip", s * (x + .12), y + 1.55, 0, .07, 1.25, z);
    for (let i = 0; i < 6; i++) b.box("frame", s * (x + .2), y + 1.05 + .2 * i, 0, .19, .055, z + .08);
  }
  // 电梯井在机房内独立封顶；到达屋顶时第二跑的出口留在西边，东侧缺口设护栏。
  if (z > 3) for (const side of [-1, 1]) b.wall("x", side * 3, 1.8, 4.2, y, CLEAR, PT);
  for (const edge of [1.8, 4.2]) b.wall("z", edge, -3, 3, y, CLEAR, PT);
  b.rail(-2.96, .98, -1.54, .98, y);
  b.rail(-1.54, -2.9, -1.54, .98, y);
  if (z > 3) {
    b.rail(-4.46, -2.94, -1.54, -2.94, y);
    b.rail(-4.46, -2.94, -4.46, .98, y);
  }
  b.slab(-x - .35, -z - .35, x + .35, z + .35, y + FH, SLAB, undefined, "roof");
  b.box("trim", entry.c, y + entry.h + .2, z + .48, entry.w + .7, .12, .98);
}

// 一梯四户。由内向外依次是入户厅、起居区和双卧区，卫浴紧靠井道，厨房的开窗在阳台凹口旁。
function towerFlat(b: WB, y: number, side: number, facing: number) {
  const hall = side === 1 ? 1.8 : 1.5, core = side === 1 ? 4.2 : 4.5;
  const across = (z: number, a: number, e: number, ops: Op[] = []) =>
    b.wall("x", z * facing, side > 0 ? a : -e, side > 0 ? e : -a, y, CLEAR, PT, ops);
  const along = (x: number, a: number, e: number, ops: Op[] = []) =>
    b.wall("z", x * side, facing > 0 ? a : -e, facing > 0 ? e : -a, y, CLEAR, PT, ops);
  along(hall, 3, 11.9, [door(facing * 7.5)]);
  along(8.15, 0, 6.35, [door(facing * 1.48, .92), door(facing * 5.4, .92)]);
  across(2.7, 8.15, 11.9);
  across(6.35, 8.15, 11.9);
  along(6.48, 0, 3, [door(facing * 1.68, .9)]);
  across(3, core, 6.48);
  across(5.62, hall, 4.7, [door(side * 3.75, .9)]);
  along(4.7, 3, 5.62);
  // 厨房门洞和透空传菜口分别接到餐厅，避开阳台门扇。
  along(5.54, 9.05, 11.9);
  across(9.05, hall, 5.54, [door(side * 2.65, 1.18), { c: side * 4.45, w: 1.3, h: 1.17, sill: .95, glass: false }]);
}

// 住宅南北面各两座内凹阳台，侧面压住曲边板，沿弧线分片安放栏板。
const RX = 12;
function loggia(b: WB, y: number, side: number, facing: number) {
  const x = side * 8;
  facade(b, "x", facing * 10.5, x - 2.2, x + 2.2, y, CLEAR, WT, [
    door(x - side * 1.23, 1.1, 2.27), win(x + side * .65, 1.8, 1.5, .9),
  ]);
  for (const edge of [x - 2.2, x + 2.2]) {
    b.box("wall", edge, y + CLEAR / 2, facing * 11.45, WT, CLEAR, 2.1);
    b.box("struct", edge, y + CLEAR / 2, facing * 12.47, .24, CLEAR, .18);
  }
  b.box("struct", x, y + CLEAR - .11, facing * 12.26, 4.2, .22, .48);
  const edge = (u: number) => facing * (13.14 - .62 * u * u);
  for (let i = 0; i < 10; i++) {
    const u = i / 5 - 1, v = u + .2;
    const a = x + 2.32 * u, e = x + 2.32 * v, start = edge(u), end = edge(v);
    for (const h of [y - SLAB, y]) b.quad4("floor", [a, h, facing * RX], [e, h, facing * RX], [e, h, end], [a, h, start], [0, h === y ? 1 : -1, 0]);
    b.quad4("trim", [a, y, start], [e, y, end], [e, y - SLAB, end], [a, y - SLAB, start], [0, 0, facing]);
    const from = (height: number): P => [x + 2.1 * u, y + height, start - facing * .06];
    const to = (height: number): P => [x + 2.1 * v, y + height, end - facing * .06];
    b.segment("rail", from(1.1), to(1.1), .072, .06);
    b.segment("frame", from(.08), to(.08), .09, .16);
    for (const sign of [-1, 1]) b.quad4("glass", from(.16), to(.16), to(1.07), from(1.07), [0, 0, sign]);
    if (i > 0 && i % 2 === 0) b.post("rail", x + 2.1 * u, y + .16, y + 1.1, start - facing * .06, .06);
  }
  for (const s of [-1, 1]) {
    const end = x + 2.32 * s;
    b.quad4("trim", [end, y, facing * RX], [end, y, edge(1)], [end, y - SLAB, edge(1)], [end, y - SLAB, facing * RX], [s, 0, 0]);
  }
}

const resFloor = (b: WB, y: number, ground: boolean) => {
  const windowAt = (c: number) => win(c, 1.8, 1.5, .9);
  const centers = [-8, -4, 0, 4, 8];
  for (const facing of [-1, 1]) {
    const front = facing * RX;
    if (ground) {
      const entrance = facing > 0 ? 2.4 : 1.8;
      facade(b, "x", front, -RX, RX, y, CLEAR, WT, centers.map(c => c === 0 ? door(0, entrance, 2.4) : windowAt(c)));
      if (facing > 0) entryCanopy(b, front, y, entrance, 2.15);
    } else {
      facade(b, "x", front, -5.8, 5.8, y, CLEAR, WT, [-4, 0, 4].map(windowAt));
      for (const side of [-1, 1]) {
        b.box("wall", side * 11.1, y + CLEAR / 2, front, 1.8, CLEAR, WT);
        loggia(b, y, side, facing);
      }
    }
    // 中缝落在户间实墙上，两边次卧各留一扇完整采光窗。
    const sideWindows = [-8, -4, 4, 8].map(windowAt).concat([win(-1.32, 1.48), win(1.32, 1.48)]);
    facade(b, "z", front, -RX, RX, y, CLEAR, WT, sideWindows);
    for (const { c: z } of sideWindows) {
      b.box("trim", facing * (RX + .15), y + .86, z, .32, .08, 2.12);
      b.box("struct", facing * (RX + .22), y + 2.52, z, .5, .095, 2.24);
    }
    for (const z of [-9.08, 9.08]) b.box("trim", facing * (RX + .18), y + CLEAR / 2, z, .36, CLEAR, .18);
  }
  stairCore(b, y); shaftWalls(b, y);
  for (const x of [1.8, 4.2]) b.wall("z", x, -.6, .6, y, CLEAR, PT);
  b.wall("x", 0, -11.9, -4.5, y, CLEAR, PT);
  b.wall("x", 0, 4.2, 11.9, y, CLEAR, PT);
  for (const side of [-1, 1]) for (const facing of [-1, 1]) towerFlat(b, y, side, facing);
};

const resRoof = (b: WB, y: number) => {
  towerRoof(b, y, RX, 4.5, 3, door(-3, 1, 2.1));
  b.box("struct", 8, y + .15, 7, 3.35, .3, 3.35);
  b.box("equip", 8, y + 1.3, 7, 3, 2, 3);
  for (const h of [.4, 1.3, 2.3]) b.box("rail", 8, y + h, 7, 3.12, .1, 3.12);
  b.box("equip", -8, y + .6, -7, 2.4, 1.2, 1.6);
};
const resTower = (b: WB, n: number) => {
  for (let k = 0; k <= n; k++) { const y = k * FH + SLAB; b.slab(-RX, -RX, RX, RX, y, SLAB, k ? towerHoles(b) : undefined, k === n ? "roof" : "floor"); if (k === n) { resRoof(b, y); break; } resFloor(b, y, k === 0); }
};

// 办公塔楼的玻璃退到板边内侧，按三米开间分格。主竖梃伸出幕墙，横梁、层间背板和挑檐分别落在不同进深。
const OX = 18;
const glazingLine = OX - .32;

function curtainWall(b: WB, axis: "x" | "z", side: number, y: number, entrance: boolean) {
  const place = (key: string, u: number, height: number, offset: number, width: number, h: number, depth: number) => {
    const fixed = side * (glazingLine + offset);
    if (axis === "x") b.box(key, u, y + height, fixed, width, h, depth);
    else b.box(key, fixed, y + height, u, depth, h, width);
  };
  for (let x = -OX; x < OX; x += 3) {
    if (entrance && (x === -3 || x === 0)) continue;
    const a = hi(x + .035, -glazingLine), e = lo(x + 2.965, glazingLine);
    place("glass", (a + e) / 2, 1.25, 0, e - a, 2.32, .04);
  }
  for (let u = -OX + 3; u < OX; u += 3) {
    if (entrance && u === 0) continue;
    const major = u % 6 === 0;
    place("struct", u, CLEAR / 2, major ? .24 : .065, major ? .16 : .09, CLEAR, major ? .61 : .24);
    if (major) {
      // 以幕墙主梃为轴，朝向街角的外遮阳翼板逐步加深，首层中央入口上方不落支件。
      const reach = Math.abs(u) > 10 ? .85 : .52;
      place("frame", u, CLEAR / 2, .552, .095, CLEAR, .024);
      if (u !== 0) {
        const point = (du: number, h: number, out: number): P => axis === "x" ?
          [u + du, y + h, side * (glazingLine + out)] : [side * (glazingLine + out), y + h, u + du];
        const start = point(0, CLEAR / 2, .54), end = point(.45 * Math.sign(u), CLEAR / 2, .54 + reach);
        b.segment("trim", start, end, .095, CLEAR);
        b.segment("struct", point(0, .13, .48), point(.45 * Math.sign(u), .13, .54 + reach), .14, .16);
      }
    }
  }
  const spans: [number, number][] = entrance ? [[-glazingLine, -3], [3, glazingLine]] : [[-glazingLine, glazingLine]];
  for (const [a, e] of spans) {
    place("struct", (a + e) / 2, .06, .052, e - a, .12, .18);
    place("frame", (a + e) / 2, 2.36, .054, e - a, .06, .16);
  }
  place("roof", 0, 2.6, .02, 2 * glazingLine, .4, .13);
  place("struct", 0, 2.745, .21, 2 * glazingLine, .11, .47);
}

function officeLobby(b: WB, y: number) {
  // 首层两跨向内让出门斗，两侧玻璃封回原幕墙，入口仍留 4.8 米净宽。
  const rear = glazingLine - 1.5;
  for (const side of [-1, 1]) {
    b.box("glass", side * 3, y + 1.2, rear + .75, .04, 2.4, 1.5);
    b.box("glass", side * 2.7, y + 1.2, rear, .6, 2.4, .04);
    for (const x of [2.45, 3]) b.box("struct", side * x, y + 1.2, rear, .1, 2.4, .14);
  }
  b.box("ceil", 0, y + 2.47, rear + .75, 6, .14, 1.6);
  b.box("struct", 0, y + 2.51, rear, 6, .22, .18);
  entryCanopy(b, glazingLine, y, 4.8, 3.52);
}

/** 会议室内角退成四分之一圆，让环廊绕开核心筒。面向共享厅的玻璃隔断留通行门洞。 */
function cornerSuite(b: WB, y: number, sx: number, sz: number) {
  const edge = glazingLine - .03, angle = Math.PI / 12;
  b.wall("z", sx * 9, sz < 0 ? -edge : 11, sz < 0 ? -11 : edge, y, CLEAR, PT, [
    door(sz * 12.24, 1.46, 2.42), win(sz * 15.25, 3.76, 2.36, .12),
  ]);
  const at = (i: number, h: number): P => [sx * (11 - 2 * Math.cos(i * angle)), y + h, sz * (11 - 2 * Math.sin(i * angle))];
  for (let i = 0; i < 6; i++) {
    b.segment("trim", at(i, .06), at(i + 1, .06), .115, .12);
    b.segment("wall", at(i, 2.64), at(i + 1, 2.64), .11, .32);
    for (const sign of [-1, 1]) b.quad4("glass", at(i, .12), at(i, 2.48), at(i + 1, 2.48), at(i + 1, .12), [sign * sx, 0, sign * sz]);
    if (i % 2 === 0) b.segment("frame", at(i, .12), at(i, 2.48), .052, .052);
  }
}

function officePlan(b: WB, y: number, ground: boolean) {
  for (const side of [-1, 1]) {
    for (const facing of [-1, 1]) {
      // 入口两边的前场留给大堂，标准层四角设置会议区。
      if (!ground || facing < 0) cornerSuite(b, y, side, facing);
      else b.cyl("struct", side * 9, 12, y, y + CLEAR, .28, 16);
      b.wall("x", facing * 9, side < 0 ? -glazingLine + .03 : 9, side < 0 ? -9 : glazingLine - .03, y, CLEAR, PT);
    }
    const doors: Op[] = [];
    for (const z of [-6, 0, 6]) doors.push(door(z - 1.55, 1.16, 2.26), win(z + .95, 3.05, 1.68, .72));
    b.wall("z", side * 9, -9, 9, y, CLEAR, PT, doors);
    for (const z of [-3, 3]) b.wall("x", z, side < 0 ? -glazingLine + .03 : 9, side < 0 ? -9 : glazingLine - .03, y, CLEAR, PT);
  }
}

const offFloor = (b: WB, y: number, ground: boolean) => {
  for (const s of [-1, 1]) {
    curtainWall(b, "x", s, y, ground && s > 0);
    curtainWall(b, "z", s, y, false);
    for (const corner of [-1, 1]) b.box("struct", corner * 17.84, y + CLEAR / 2, s * 17.84, .46, CLEAR, .46);
  }
  if (ground) officeLobby(b, y);
  officePlan(b, y, ground);
  slabEdge(b, OX, y, .28, "frame");
  for (const s of [-1, 1]) b.wall("x", s * 6, -6, 6, y, CLEAR, WT, [door(.15, 1.8, 2.4)]);
  for (const s of [-1, 1]) b.wall("z", s * 6, -6, 6, y, CLEAR, WT);
  stairCore(b, y); shaftWalls(b, y);
};

const offRoof = (b: WB, y: number) => {
  // 机房围住梯井和电梯洞，停机坪偏到屋顶一角，避开机房门、挑檐和女儿墙。
  towerRoof(b, y, OX, 4.7, 3.4, door(.15, 1.8, 2.4));
  const cx = -10.1, cz = 10.1;
  b.cyl("floor", cx, cz, y, y + .3, 7.5, 64);
  for (const x of [-1.4, 1.4]) b.box("frame", cx + x, y + .32, cz, .5, .04, 6);
  b.box("frame", cx, y + .32, cz, 2.3, .04, .5);
};

const offTower = (b: WB, n: number) => {
  for (let k = 0; k <= n; k++) {
    const y = k * FH + SLAB;
    b.slab(-OX, -OX, OX, OX, y, SLAB, k ? towerHoles(b) : undefined, k === n ? "roof" : "floor");
    if (k === n) offRoof(b, y);
    else offFloor(b, y, k === 0);
  }
};

export const whiteCityDesigns: ArchitecturePrototype[] = [
  bld("高层住宅塔楼·16层·点式·24m方·高49m", "一梯两井点式住宅塔楼：16 层、24m×24m 平面、总高 49.2m（含屋面机房 52m），每层四户（双卧、起居厅、独立厨卫，户门 1.0m 开向南北向 3.3m 走廊），东西侧卧室分窗，标准层南北面每户一座内凹阳台，中央核心筒（双跑楼梯间加两部电梯井、电梯厅 3.3m），首层南面 2.4m 大门，屋面 1.0m 女儿墙加楼梯电梯机房和水箱，屋顶追逐、楼梯间戏和住宅楼走廊", "现代", b => resTower(b, 16), ["高层", "塔楼", "住宅", "屋顶"]),
  bld("高层办公塔楼·24层·玻璃幕墙·36m方·高72m", "玻璃幕墙办公塔楼：24 层、36m×36m 平面、总高 72.2m，通长玻璃幕墙（玻璃内退 0.32m、3m 一根竖梃）、中央 12m×12m 核心筒（南北各一扇 1.8m 门、双跑楼梯间加两部电梯井）、首层南面设内退门斗和雨棚，入口净宽 4.8m，环廊连接两翼六间独立办公室、转角弧形玻璃会议室、南北共享厅，屋面 1.0m 女儿墙带直升机停机坪（直径 15m）和 3m 高设备机房，企业总部、天台对峙、直升机戏", "现代", b => offTower(b, 24), ["高层", "塔楼", "办公", "幕墙", "停机坪"]),
  bld("塔楼模块·住宅标准层·24m方·层高3.0m", "住宅塔楼标准层模块：24m×24m、楼板（带楼梯和电梯井洞口）厚 0.2 在底、净高 2.8，四户双卧、起居厅、独立厨卫、核心筒、南北内凹阳台，模块底面 y=0、上下楼板对齐，直接垂直堆叠成任意层数，最下面一层换成首层，最上面放「屋顶层」", "现代", b => { b.slab(-RX, -RX, RX, RX, SLAB, SLAB, towerHoles(b)); resFloor(b, SLAB, false); }, ["塔楼", "标准层", "模块", "住宅"]),
  bld("塔楼模块·住宅屋顶层·24m方", "住宅塔楼屋顶层模块：24m×24m 屋面楼板（带楼梯和电梯井洞口）、1.0m 女儿墙、楼梯电梯机房、水箱和设备体量，模块底面 y=0，放在最上一层「标准层」上面", "现代", b => { b.slab(-RX, -RX, RX, RX, SLAB, SLAB, towerHoles(b), "roof"); resRoof(b, SLAB); }, ["塔楼", "屋顶层", "模块", "住宅"]),
  bld("塔楼模块·办公标准层·36m方·幕墙·层高3.0m", "办公塔楼标准层模块：36m×36m、通长玻璃幕墙一圈（3m 一根竖梃）、楼板（带楼梯和电梯井洞口）厚 0.2 在底、净高 2.8、中央 12m 核心筒、环廊、六间办公室和四处弧形玻璃会议室，模块底面 y=0、上下楼板对齐，直接垂直堆叠成任意层数", "现代", b => { b.slab(-OX, -OX, OX, OX, SLAB, SLAB, towerHoles(b)); offFloor(b, SLAB, false); }, ["塔楼", "标准层", "模块", "办公", "幕墙"]),
  bld("塔楼模块·办公屋顶层·36m方·停机坪", "办公塔楼屋顶层模块：36m×36m 屋面楼板（带楼梯和电梯井洞口）、1.0m 女儿墙、核心筒出屋面机房、直径 15m 的直升机停机坪（带 H 标线），模块底面 y=0，放在最上一层「标准层」上面", "现代", b => { b.slab(-OX, -OX, OX, OX, SLAB, SLAB, towerHoles(b), "roof"); offRoof(b, SLAB); }, ["塔楼", "屋顶层", "模块", "办公", "停机坪"]),

  bld("骑楼街·两侧三层·街宽9m·长24m", "岭南和南洋骑楼街：24m 长、中间 9m 宽车行道、两侧各 3m 宽骑楼人行道（0.5m 方柱每 4m 一根、首层净高 2.8）、每侧三间 8m 宽的店铺（首层 4.0m 宽卷帘门洞、后门）、二三层悬挑在人行道上空（前窗六扇 1.5m×1.8m、后窗六扇），店间隔墙 0.2 厚，每间两跑直梯上楼，平屋面 1.0m 女儿墙，港片追逐、南洋市井、老城区街景", "现代", b => {
    for (const s of [-1, 1] as const) {
      const zf = s * 4.5, zs = s * 7.5, zb = s * 16.5, za = lo(zf, zb), zz = hi(zf, zb), sc = [-8, 0, 8], rooms = [-10, -6, -2, 2, 6, 10];
      b.slab(-12, za, 12, zz, SLAB, SLAB);
      b.beamH("x", zf, -12, 12, FH, .58, .3);
      for (let x = -12; x <= 12; x += 4) {
        b.col(x, zf, SLAB, FH + SLAB, .5);
        b.strut("struct", [x, 2.26, zf], [x, 2.96, zf + s * 1.04], .25, .21);
      }
      const shops = sc.flatMap(c => [door(c, 4, 2.7), win(c - 3, 1.4, 2.05, .35), win(c + 3, 1.4, 2.05, .35)]);
      b.wall("x", zs, -12, 12, SLAB, CLEAR, WT, shops);
      b.wall("x", zb, -12, 12, SLAB, CLEAR, WT, sc.map(c => door(c, 1, 2.1)));
      for (const c of sc) {
        b.box("trim", c, SLAB + 2.75, zs - s * .17, 7.85, .09, .25);
        for (const side of [-1, 1]) b.box("struct", c + side * 3, SLAB + .15, zs - s * .16, 1.75, .3, .32);
      }
      for (const x of [-12, -4, 4, 12]) b.wall("z", x, lo(zs, zb), hi(zs, zb), SLAB, CLEAR, WT);
      for (let k = 1; k <= 3; k++) {
        const y = k * FH + SLAB, off = k % 2 ? 3 : -3, holes = sc.map(c => [c + off - .5, lo(s * 10.7, s * 16), c + off + .5, hi(s * 10.7, s * 16)] as Rect);
        b.slab(-12, za, 12, zz, y, SLAB, holes, k === 3 ? "roof" : "floor");
        for (const c of sc) b.flight(c + off, s * 16, s > 0 ? "-z" : "+z", y - FH, 18, 1, FH / 18, .28);
        if (k === 3) { parapet(b, -12, za, 12, zz, y); break; }
        b.wall("x", zf, -12, 12, y, CLEAR, WT, rooms.map(c => win(c, 1.5, 1.8, .6))); b.wall("x", zb, -12, 12, y, CLEAR, WT, rooms.map(c => win(c, 1.2, 1.2, 1.0)));
        for (const x of rooms) {
          b.box("trim", x, y + 2.55, zf - s * .28, 2.1, .105, .58);
          for (const side of [-1, 1]) b.strut("struct", [x + side * .90, y + 2.22, zf], [x + side * .90, y + 2.53, zf - s * .45], .075, .075);
        }
        for (const x of [-12, -4, 4, 12]) b.wall("z", x, za, zz, y, CLEAR, WT);
      }
    }
  }, ["骑楼", "街景", "港片", "追逐", "商铺"]),

  bld("握手楼·三栋并立·楼间距0.9m·七八六层", "城中村握手楼：三栋 6m×12m 的窄楼并立、楼间距只有 0.9m（可侧身通过、可从窗口对跳），分别是 7、8、6 层，每层前后墙各两扇窗、侧墙（对着邻楼的窄缝）各两扇窗、每栋一座 3m×6m 双跑楼梯间贴后墙，首层前面是 3m 宽门面，楼上有临街阳台，屋面 1.0m 女儿墙加水箱，逼仄的市井追逐、窗口对视和楼缝打斗", "现代", b => {
    for (const d of [{ cx: -6.9, n: 7 }, { cx: 0, n: 8 }, { cx: 6.9, n: 6 }]) {
      const x0 = d.cx - 3, x1 = d.cx + 3, Z = 6;
      for (let k = 0; k <= d.n; k++) {
        const y = k * FH + SLAB;
        b.slab(x0, -Z, x1, Z, y, SLAB, k ? b.coreRect(d.cx, -3, {}, -2.9, .92, 1.4) : undefined, k === d.n ? "roof" : "floor");
        if (k) b.box(k === d.n ? "roof" : "floor", d.cx, y - SLAB / 2, Z + .65, 5.64, SLAB, 1.3);
        if (k === d.n) { parapet(b, x0, -Z, x1, Z, y); b.box("equip", d.cx + 1.2, y + 1.1, 3.5, 1.6, 2.2, 1.6); break; }
        b.doglegCore(d.cx, -3, y, { back: false });
        // 阳台只向临街面出挑，楼间窄巷和两侧跳窗原样留空。
        const front = k ? [win(d.cx - 1.5), door(d.cx, 1.05, 2.25), win(d.cx + 1.5)] : [door(d.cx, 3, 2.7)];
        facade(b, "x", Z, x0, x1, y, CLEAR, WT, front);
        if (k) {
          b.rail(d.cx - 2.73, Z + 1.2, d.cx + 2.73, Z + 1.2, y);
          for (const side of [-1, 1]) {
            b.wall("z", d.cx + side * 2.73, Z, Z + 1.16, y, 1, .14);
            b.strut("struct", [d.cx + side * 2.62, y + 2.32, Z], [d.cx + side * 2.62, y + CLEAR, Z + .95], .12, .15);
          }
        } else {
          for (const s of [-1, 1]) b.box("struct", d.cx + s * 1.74, y + 1.35, Z + .1, .33, 2.7, .37);
        }
        b.wall("x", -Z, x0, x1, y, CLEAR, WT, [win(d.cx - 2.25, 1, 1.5), win(d.cx + 2.25, 1, 1.5)]);
        for (const x of [x0, x1]) b.wall("z", x, -Z, Z, y, CLEAR, WT, [win(-3, 1.2, 1.5), win(3, 1.2, 1.5)]);
      }
    }
  }, ["握手楼", "城中村", "窄巷", "追逐", "市井"]),

  bld("烂尾楼·框架结构·八层·无外墙", "烂尾楼：36m×18m、8 层现浇混凝土框架（0.6m 方柱 7×4 共 28 根通高、柱距 6m、楼板 0.2 厚外挑 0.3），无外墙无围护，+x 端一座已浇好的核心筒（双跑楼梯加两部电梯井、墙到顶），首层和二层后墙砌了一半砖墙（带窗洞）和两道隔墙，屋面无女儿墙，绑架、解救、终局对决的经典场景", "现代", b => {
    const xs = [-18, -12, -6, 0, 6, 12, 18], zs = [-9, -3, 3, 9], n = 8, o = { swap: true, flip: true };
    for (const x of xs) for (const z of zs) b.col(x, z, 0, n * FH + SLAB, .6);
    const holes = (): Rect[] => [b.coreRect(15, 0, o, -2.9, .92, 1.4), [13.8, 3.3, 16.2, 5.7], [13.8, -5.7, 16.2, -3.3]];
    for (let k = 0; k <= n; k++) {
      const y = k * FH + SLAB;
      b.slab(-18.3, -9.3, 18.3, 9.3, y, SLAB, k ? holes() : undefined, k === n ? "roof" : "floor");
      if (k === n) break;
      b.doglegCore(15, 0, y, { ...o, window: false });
      for (const z of [4.5, -4.5]) { b.wall("x", z + 1.2, 13.8, 16.2, y, CLEAR, WT); b.wall("x", z - 1.2, 13.8, 16.2, y, CLEAR, WT); b.wall("z", 13.8, z - 1.2, z + 1.2, y, CLEAR, WT); b.wall("z", 16.2, z - 1.2, z + 1.2, y, CLEAR, WT); }
    }
    for (let k = 0; k < 2; k++) { const y = k * FH + SLAB; b.wall("x", -9, -18, 12, y, CLEAR, .2, [win(-14, 1.5, 1.5), win(-8, 1.5, 1.5), win(-2, 1.5, 1.5), win(4, 1.5, 1.5)]); b.wall("z", -6, -9, 3, y, CLEAR, .1, [door(-3)]); b.wall("x", 3, -12, -6, y, CLEAR, .1, [door(-9)]); }
  }, ["烂尾楼", "框架", "绑架", "对决", "毛坯"]),

  bld("停车楼·五层·36m×18m·双向坡道·楼梯塔", "五层敞开式停车楼：36m×18m 每层楼板（外挑 0.3）、7×3 共 21 根 0.5m 方柱通高、每层 1.0m 高车挡墙，层高 3.0；相邻两层用 5m 宽的实心斜坡板连接（坡度 0.25，偶数层坡道在 +x 一端、奇数层在 -x 一端，上层楼板在坡口留洞），+x 外挂一座双跑楼梯塔、每层有门，飞车追逐、地下交易、狙击对峙的典型场景", "现代", b => {
    const X = 18, Z = 9, n = 4, o = { swap: true, flip: true };
    for (const x of [-18, -12, -6, 0, 6, 12, 18]) for (const z of [-9, 0, 9]) b.col(x, z, 0, n * FH + SLAB, .5);
    for (let k = 0; k <= n; k++) {
      const y = k * FH + SLAB;
      b.slab(-X - .3, -Z - .3, X + .3, Z + .3, y, SLAB, k ? [k % 2 ? [3, -8.5, 15, -3.5] : [-15, -8.5, -3, -3.5]] : undefined, k === n ? "roof" : "floor");
      b.doglegSlab(21, 6, y, o, k > 0); if (k < n) b.doglegCore(21, 6, y, o);
      if (k > 0) {
        for (const s of [-1, 1]) b.wall("x", s * (Z + .1), -X, X, y, 1.0, .2);
        b.wall("z", -X, -Z, Z, y, 1.0, .2); b.wall("z", X, -Z, Z, y, 1.0, .2, [door(6, 1.4, 1.0)]);
      }
      if (k < n) { const up = k % 2 === 0, xa = up ? 15 : -15, xb = up ? 3 : -3; b.strut("floor", [xa, y - .15, -6], [xb, y + FH - .15, -6], 5, .3); }
    }
  }, ["停车楼", "车库", "追逐", "交易", "坡道"]),

  bld("机关大楼·六柱柱廊·十二级台阶·四层", "机关柱廊大楼（法院、银行、警局、政府）：36m×18m 主体 4 层、2.0m 高台基（正面 15m 宽 12 级台阶）、前门廊 18m×6.5m 带六根径 1.0 高 9m 的圆柱和 15° 山花屋面，首层三扇 2.4m 大门，各层开敞平面加两端各一座双跑楼梯间，平屋面 1.2m 女儿墙，台阶上的对峙、抗议、押解和记者围堵", "现代", b => {
    const PH = 2, X = 18, Z = 9, n = 4;
    b.box("floor", 0, PH / 2, 2.5, 39, PH, 26);
    for (let k = 0; k <= n; k++) {
      const y = PH + k * FH + SLAB, front: Op[] = k ? [-15, -12, -9, -6, -3, 0, 3, 6, 9, 12, 15].map(c => win(c, 1.5, 1.8, .6)) : [door(-4.5, 2.4, 2.7), door(0, 2.4, 2.7), door(4.5, 2.4, 2.7), ...[-15, -12, -9, 9, 12, 15].map(c => win(c, 1.5, 2.1, .6))];
      b.slab(-X, -Z, X, Z, y, SLAB, k && k < n ? [b.coreRect(-15, 0, {}, -2.9, .92, 1.4), b.coreRect(15, 0, {}, -2.9, .92, 1.4)] : undefined, k === n ? "roof" : "floor");
      if (k === n) { parapet(b, -X, -Z, X, Z, y); break; }
      facade(b, "x", Z, -X, X, y, CLEAR, WT, front); facade(b, "x", -Z, -X, X, y, CLEAR, WT, [-15, -12, -9, -6, -3, 0, 3, 6, 9, 12, 15].map(c => win(c, 1.5, 1.8, .6)));
      for (const s of [-1, 1]) facade(b, "z", s * X, -Z, Z, y, CLEAR, WT, [-6, -3, 0, 3, 6].map(c => win(c, 1.5, 1.8, .6)));
      if (k < n - 1) for (const x of [-15, 15]) b.doglegCore(x, 0, y, { back: false, door: true, window: false });
    }
    const yT = PH + 3 * FH;
    for (const x of [-7.5, -4.5, -1.5, 1.5, 4.5, 7.5]) b.cyl("struct", x, 14.5, PH, yT, .5, 12);
    b.beamH("x", 14.5, -9, 9, yT + .8, 1, .8); b.gable(-9.5, 9, 9.5, 15.5, yT + .8, 15, .3, .2, "roof", "z");
    b.flight(0, 15.5 + 12 * .3, "-z", 0, 12, 15, PH / 12, .3, "stair");
  }, ["机关", "柱廊", "台阶", "法院", "银行", "警局"]),

  site("加油站·罩棚24m×12m·站房·四台加油机", "加油站：24m×12m 平屋面罩棚（板厚 0.3、净高 5.5、四根 0.6m 方柱在岛端）、两座 20m×1.2m 加油岛（高 0.2）各两台 0.8m×1.6m×0.5m 的加油机，罩棚后面 12m×8m 站房（前面一整排 7m 宽落地窗加一扇 1.8m 门、净高 3.4、平屋面），路边 7m 高的价格牌塔，夜景、追车、劫案和对峙", b => {
    b.slab(-12, -6, 12, 6, 5.8, .3, undefined, "roof");
    for (const x of [-8, 8]) for (const z of [-2.4, 2.4]) b.col(x, z, 0, 5.5, .6);
    for (const z of [-2.4, 2.4]) { b.box("floor", 0, .1, z, 20, .2, 1.2); for (const x of [-3, 3]) b.box("equip", x, 1.0, z, .8, 1.6, .5); }
    b.slab(-6, -14, 6, -6, SLAB, SLAB);
    b.wall("x", -6, -6, 6, SLAB, 3.4, WT, [win(-1.5, 7, 2.6, .4), door(4.5, 1.8, 2.4)]); b.wall("x", -14, -6, 6, SLAB, 3.4, WT, [door(0, 1, 2.1)]);
    for (const x of [-6, 6]) b.wall("z", x, -14, -6, SLAB, 3.4, WT, [win(-10, 1.5, 1.2, 1.2)]);
    b.slab(-6.6, -14.6, 6.6, -5.4, SLAB + 3.4 + .3, .3, undefined, "roof"); b.box("equip", 16, 3.5, 4, 1.2, 7, .4);
  }, ["加油站", "夜景", "追车", "劫案"]),

  site("高架桥·双向四车道·宽15m·三跨72m", "城市高架桥：长 72m（三跨各 24m）、桥面宽 15m（双向四车道、中央 0.6m 宽混凝土分隔墩高 0.8）、箱梁厚 1.2、桥面标高 8.0、两侧 1.0m 高防撞护栏，桥墩每 24m 一排（两端和 ±12m 共四排、每排两根 1.6m 方柱带盖梁），沿 x 向首尾可连，桥上追车、桥下躲藏、坠落和跳桥", b => {
    b.slab(-36, -7.5, 36, 7.5, 8, 1.2, undefined, "floor");
    for (const s of [-1, 1]) b.wall("x", s * 7.3, -36, 36, 8, 1, .4); b.wall("x", 0, -36, 36, 8, .8, .6);
    for (const x of [-36, -12, 12, 36]) { for (const z of [-3.75, 3.75]) b.col(x, z, 0, 6.8, 1.6); b.box("struct", x, 6.4, 0, 1.8, .8, 12); }
  }, ["高架桥", "桥", "追车", "市政"]),
];

// 隧道段：用古建套件里的拱洞墙块，一个洞口加洞身；写在这里是因为它属于城市交通场景。
export const whiteTunnelDesigns: ArchitecturePrototype[] = [
  whiteAnc("白模·场地·隧道·单洞双车道·洞身段长30m", "公路隧道洞身段：外廓 16m 宽 9.0m 高 30m 长的实心体量，贯通一个 9m 宽、拱脚 3.5m、拱顶 7.0m 的半椭圆拱洞（16 段），洞内两侧各一条 1.0m 宽 0.75m 高的检修道，沿 z 贯通可首尾相连，追车、枪战、塌方和逃生；原点在平面中心，洞口朝 ±z，地面标高 0", "现代", b => {
    b.archBlock(-8, 8, 0, 9, -15, 15, 0, 4.5, 3.5, 7, 16);
    for (const s of [-1, 1]) b.box("floor", s * 4, .375, 0, 1, .75, 30);
  }, ["白模", "场地", "隧道", "追车", "市政"]),
];
