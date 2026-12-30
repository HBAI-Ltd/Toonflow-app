import type { FacadeLook, Opening, Volume } from "./facadeKit";
import { DEG } from "./partMath";
import { ShapeBuilder, WORLD, type P } from "./shapeKit";
import type { Shell, ShellKeys } from "./shellKit";

// 平面局部坐标从入口所在的墙朝内，u 从梯间一侧开始，v 向后墙递增。
type Layout = { width: number; depth: number; yaw: number; side: number; flight: number; start: number; steps: number; openings: Boundary[] };
type Boundary = { edge: "front" | "back" | "left" | "right"; a: number; b: number; door: boolean; y0: number; y1: number };
type Box = (key: string, u: number, y: number, v: number, w: number, h: number, d: number) => void;
type Point = (u: number, y: number, v: number) => P;

function chooseLayout(body: Volume, holes: Opening[], thick: number, floors: number): Layout {
  const entry = holes.find(o => o.kind === "door")?.face ?? 0;
  const rise = (body.y1 - body.y0) / floors, steps = Math.ceil(rise / .38);
  const option = (front: number, side: number): Layout => {
    const swap = front >= 2, facing = front % 2 ? -1 : 1;
    const width = 2 * ((swap ? body.hz : body.hx) - thick), depth = 2 * ((swap ? body.hx : body.hz) - thick);
    const yaw = body.yaw + [0, 180, 90, -90][front]!;
    const flip = side * facing * (swap ? -1 : 1);
    const openings = holes.map((hole): Boundary => {
      const across = swap === (hole.face >= 2), sign = across ? flip : -facing;
      const mid = (across ? width : depth) / 2;
      const edge = across ? hole.face === front ? "front" : "back" : (hole.face % 2 ? -flip : flip) > 0 ? "right" : "left";
      const t0 = mid + sign * hole.t0, t1 = mid + sign * hole.t1;
      return { edge, a: Math.min(t0, t1), b: Math.max(t0, t1), door: hole.kind === "door", y0: hole.y0, y1: hole.y1 };
    });
    const flight = Math.min(1.04, (width - 1.28) / 2, depth - .95 - (steps - 1) * .24);
    const start = Math.max(.95, depth - flight - (steps - 1) * .275);
    return { width, depth, yaw, side, flight, start, steps, openings };
  };
  if (floors > 1 && rise >= 2.4) for (const front of [entry, ...[0, 1, 2, 3].filter(id => id !== entry)]) for (const side of [1, -1]) {
    const plan = option(front, side);
    if (plan.flight < .81) continue;
    if (plan.openings.some(o => o.door && ((o.edge === "back" && o.a < plan.flight * 2 + .15) || (o.edge === "left" && o.b > plan.start - .12)))) continue;
    return plan;
  }
  // ACT: 尺寸不足两跑和前室，或四角全被外门占用时保留完整楼板，避免开出无法落脚的洞。
  const open = option(entry, 1);
  return { ...open, flight: 0, start: open.depth };
}

export function layFloors(b: ShapeBuilder, body: Volume, openings: Opening[], floors: number, thick: number, keys: ShellKeys, color: string, look: FacadeLook): Shell {
  const plan = chooseLayout(body, openings, thick, floors);
  const { width, depth, side, yaw, start, flight } = plan;
  const c = Math.cos(yaw * DEG), s = Math.sin(yaw * DEG), height = (body.y1 - body.y0) / floors;
  const point: Point = (u, y, v) => {
    const x = side * (u - width / 2), z = depth / 2 - v;
    return [body.cx + c * x + s * z, y, body.cz - s * x + c * z];
  };
  const box: Box = (key, u, y, v, w, h, d) => b.boxYaw(key, ...point(u, y, v), w, h, d, yaw);
  const shell: Shell = { slabs: [], passages: [], covers: [], quads: 0 };
  const surface = (u: number, v: number, w: number, d: number, y: number, above: boolean) => {
    b.xquad(above ? keys.floor : keys.ceil, WORLD, point(u, y, v), point(u + w, y, v), point(u + w, y, v + d), point(u, y, v + d), [0, above ? 1 : -1, 0]);
    shell.quads++;
  };
  for (let k = 0; k < floors; k++) {
    const base = body.y0 + height * k, top = base + (k ? .1 : .15), ceiling = base + height - (k === floors - 1 ? .08 : .1);
    const region = (u: number, v: number, w: number, d: number) => {
      const [cx, , cz] = point(u + w / 2, top, v + d / 2);
      return { cx, cz, yaw, hx: w / 2, hz: d / 2, top };
    };
    const floor = (u: number, v: number, w: number, d: number) => {
      surface(u, v, w, d, top, true);
      if (k) surface(u, v, w, d, base - .1, false);
      shell.slabs.push({ ...region(u, v, w, d), bottom: k ? base - .1 : base, area: w * d, color });
    };
    if (k && flight) {
      floor(0, 0, width, start);
      floor(2 * flight, start, width - 2 * flight, depth - start);
      box(keys.partition, flight, base, start - .03, 2 * flight, .196, .06);
    } else floor(0, 0, width, depth);
    shell.covers.push({ cx: body.cx, cz: body.cz, yaw: body.yaw, hx: body.hx + .6, hz: body.hz + .6, ceiling: ceiling + .01 });
    if (flight) {
      if (k < floors - 1) staircase(b, keys, plan, box, point, top, base + height + .1);
      else {
        box(keys.rail, flight / 2, top + 1.04, start - .05, flight, .06, .07);
        for (const u of [.04, flight / 2, flight - .04]) box(keys.rail, u, top + .52, start - .05, .05, 1.04, .05);
      }
      const atWindow = plan.openings.some(o => o.edge === "back" && o.y0 < ceiling && o.y1 > top && o.a < 2 * flight + .16 && o.b > 2 * flight - .05);
      const end = atWindow ? depth - .18 : depth;
      box(keys.partition, 2 * flight + .055, (top + ceiling) / 2, (start + end) / 2, .11, ceiling - top, end - start);
      box(keys.frame, 2 * flight + .055, (top + ceiling) / 2, start, .145, ceiling - top, .075);
      if (k) box(keys.partition, 2 * flight + .055, base, (start + end) / 2, .11, .2, end - start);
      shell.passages.push(region(0, start - .95, flight * 2 + .3, depth - start + .95));
    }
    for (const o of plan.openings) if (o.door && o.y0 < top + .6 && o.y1 > top + 1) {
      const span = o.b - o.a + .12;
      shell.passages.push(o.edge === "front" || o.edge === "back"
        ? region(o.a - .06, o.edge === "front" ? 0 : depth - 1.1, span, 1.1)
        : region(o.edge === "left" ? 0 : width - 1.1, o.a - .06, 1.1, span));
    }
    partitionRooms(keys, plan, box, look, top, ceiling, (u, v, w, d) => shell.passages.push(region(u, v, w, d)));
  }
  surface(0, 0, width, depth, body.y1 - .08, false);
  return shell;
}

function staircase(b: ShapeBuilder, keys: ShellKeys, plan: Layout, box: Box, point: Point, bottom: number, top: number) {
  const { flight, start, depth, steps } = plan, middle = (bottom + top) / 2;
  const rise = (top - bottom) / (2 * steps), run = (depth - flight - start) / (steps - 1);
  box(keys.stair, flight, middle - .09, depth - flight / 2, 2 * flight, .18, flight);
  for (const first of [true, false]) {
    const u = flight * (first ? .5 : 1.5), v = first ? start : depth - flight;
    const sign = first ? 1 : -1, y = first ? bottom : middle;
    const edge = (side: number, i: number, dy: number) => point(u + side * flight / 2, y + rise * i + dy, v + sign * run * i);
    const end = steps - 1;
    const [ax, , az] = edge(-1, 0, 0), [bx, , bz] = edge(1, 0, 0), [cx, , cz] = edge(-1, end, 0);
    // 梯底连续斜板，两侧沿踏步轮廓封口，避免拼接方块留下的阶梯状背面。
    b.xquad(keys.stair, WORLD, edge(-1, 0, -.16), edge(1, 0, -.16), edge(1, end, -.16), edge(-1, end, -.16), [0, -1, 0]);
    b.xquad(keys.stair, WORLD, edge(-1, end, -.16), edge(1, end, -.16), edge(1, end, 0), edge(-1, end, 0), [cx - ax, 0, cz - az]);
    for (let i = 0; i < end; i++) {
      const foot = i ? 0 : -.16;
      b.xquad(keys.stair, WORLD, edge(-1, i, foot), edge(1, i, foot), edge(1, i, rise), edge(-1, i, rise), [ax - cx, 0, az - cz]);
      b.xquad(keys.stair, WORLD, edge(-1, i, rise), edge(1, i, rise), edge(1, i + 1, 0), edge(-1, i + 1, 0), [0, 1, 0]);
      for (const side of [-1, 1]) b.xquad(keys.stair, WORLD, edge(side, i, -.16), edge(side, i + 1, -.16), edge(side, i + 1, 0), edge(side, i, rise), [side * (bx - ax), 0, side * (bz - az)]);
      if (i % 2 === 0 || i === end - 1) box(keys.rail, flight - sign * .045, y + rise * (i + 1) + .45, v + sign * run * (i + .5), .045, .9, .045);
    }
    const at = (i: number) => point(flight - sign * .045, y + rise * (i + 1) + .9, v + sign * (i + .5) * run);
    b.sweep(keys.rail, [at(-.5), at(steps - 1.5)], [.038, .038]);
  }
}

function partitionRooms(keys: ShellKeys, plan: Layout, box: Box, look: FacadeLook, top: number, ceiling: number, reserve: (u: number, v: number, w: number, d: number) => void) {
  const { width, depth, start, flight } = plan, left = flight ? 2 * flight + .11 : 0;
  if (look === "industrial" || width - left < 1.52 || depth < 3.55 || ceiling - top < 2.32) return;
  const openings = plan.openings.filter(o => o.y0 < ceiling && o.y1 > top);
  const clear = (cut: number, edge: Boundary["edge"]) => !openings.some(o => o.edge === edge && cut > o.a - .09 && cut < o.b + .09);
  const mid = flight ? Math.max(start, depth * .5) : depth * .52;
  // 隔墙优先接到窗间实墙。连续带窗没有落点时，沿窗留出侧廊，房间转角接到后墙。
  const sides = openings.filter(o => o.edge === "right" || (!flight && o.edge === "left"));
  const candidates = [mid, ...sides.flatMap(o => [o.a - .14, o.b + .14]), 1.9, depth - 1.65]
    .filter(v => v >= 1.9 && depth - v >= 1.65 - 1e-6 && (!flight || v >= start))
    .sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid));
  const across = candidates.find(v => clear(v, "right") && (flight || clear(v, "left")));
  const division = across ?? candidates.find(v => flight || clear(v, "left"));
  if (division === undefined) return;
  const right = across !== undefined ? width : [1.15, 1.45, 1.75, 2.05].map(d => width - d).find(u => u - left >= 1.95 && clear(u, "back"));
  if (right === undefined) return;
  reserve(left, division - 1, width - left, 1);
  const center = (left + right) / 2, y = (top + ceiling) / 2;
  const sideWall = (u: number) => box(keys.partition, u, y, (division + depth) / 2, .11, ceiling - top, depth - division);
  if (right < width) {
    sideWall(right);
    reserve(right, division, width - right, depth - division);
  }
  const split = [center, center - .38, center + .38].find(u => u - left > 2 && right - u > 2 && clear(u, "back"));
  if (split) sideWall(split);
  const room = (a: number, end: number) => {
    const c = (a + end) / 2, span = Math.max(.9, Math.min(1.16, (end - a) * .48)), pier = (end - a - span) / 2;
    for (const sign of [-1, 1]) {
      const u = c + sign * (span + pier) / 2;
      box(keys.partition, u, y, division, pier, ceiling - top, .12);
      box(keys.frame, u, top + .06, division, pier, .12, .155);
      box(keys.frame, c + sign * (span + .06) / 2, top + 1.05, division, .07, 2.1, .18);
    }
    box(keys.partition, c, (top + 2.1 + ceiling) / 2, division, span, ceiling - top - 2.1, .12);
    box(keys.frame, c, top + 2.14, division, span + .16, .08, .18);
    reserve(c - span / 2, division - 1, span, 1.9);
  };
  if (split) { room(left, split); room(split, right); } else room(left, right);
}
