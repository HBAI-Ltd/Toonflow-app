import { builtCourse } from "./architectureProfiles";
import { part, type ModelPart } from "../assetModelParts";
import { lanternPaper, meshBatchSize, paperLantern, roofKitParts, Soup, type RoofKitInput } from "./chineseRoofKit";

// 古建筑装配件：同色小构件合并进少量 mesh，墙体、柱枋、门窗、栏杆和屋面套件拼成整栋。
export const palette = { wall: "#e0d9c7", wood: "#7e492b", trim: "#995b35", tile: "#49545b", stone: "#99978c", door: "#4c2d20", glass: "#6c747d", lantern: lanternPaper.color };

type Group = { name: string; color: string; soups: Soup[]; extra: Partial<ModelPart> };

export class Builder {
  private groups = new Map<string, Group>();
  readonly extras: ModelPart[] = [];
  group(key: string, name: string, color: string, extra: Partial<ModelPart> = {}) { this.groups.set(key, { name, color, soups: [], extra }); return this; }
  protected soup(key: string) {
    const group = this.groups.get(key);
    if (!group) throw new Error(`未登记构件组 ${key}`);
    let soup = group.soups[group.soups.length - 1];
    if (!soup || soup.vertices.length >= meshBatchSize) group.soups.push(soup = new Soup());
    return soup;
  }
  box(key: string, cx: number, cy: number, cz: number, sx: number, sy: number, sz: number) { this.boxYaw(key, cx, cy, cz, sx, sy, sz, 0); }
  boxYaw(key: string, cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, yawDeg: number) {
    const soup = this.soup(key), name = this.groups.get(key)!.name;
    if (/^(柱梁|台基|石础台基|楼梯|天花板|地板底层|踢脚线与顶线|檐枋|连廊承重柱梁|墙根勒脚|墙面线脚与窗台|室内踢脚线|室内腰线|肌理压顶|檐口线脚与壁柱|窗台与门楣|柱础与柱头)$/.test(name) && builtCourse(soup, name, cx, cy, cz, sx, sy, sz, yawDeg)) return;
    soup.boxYaw(cx, cy, cz, sx, sy, sz, yawDeg);
  }
  // 上下不封口的四面小柱（栏柱），16 顶点；上下端都被横栏盖住。
  post(key: string, cx: number, y0: number, y1: number, cz: number, size: number) {
    const soup = this.soup(key), h = size / 2;
    for (const s of [-1, 1]) {
      soup.quad(soup.vertex([cx + s * h, y0, cz - h]), soup.vertex([cx + s * h, y1, cz - h]), soup.vertex([cx + s * h, y1, cz + h]), soup.vertex([cx + s * h, y0, cz + h]), [s, 0, 0]);
      soup.quad(soup.vertex([cx - h, y0, cz + s * h]), soup.vertex([cx + h, y0, cz + s * h]), soup.vertex([cx + h, y1, cz + s * h]), soup.vertex([cx - h, y1, cz + s * h]), [0, 0, s]);
    }
  }
  sphere(key: string, center: [number, number, number], radius: number) {
    this.soup(key).sphere(center, radius);
  }
  lanternGroup() {
    return this.group("lantern", "宫灯", palette.lantern, lanternPaper.finish);
  }
  lantern(center: [number, number, number], radius: number, cord: number) {
    paperLantern(this.soup("lantern"), this.soup(this.groups.has("lampFrame") ? "lampFrame" : "door"), center, radius, cord);
  }
  sweep(key: string, path: [number, number, number][], radii: number[]) {
    this.soup(key).sweep(path, radii);
  }
  add(...parts: ModelPart[]) { this.extras.push(...parts); }
  parts(): ModelPart[] {
    const result: ModelPart[] = [];
    for (const group of this.groups.values()) for (const soup of group.soups) { const value = soup.toPart(group.name, group.color, { roughness: .85, ...group.extra }); if (value) result.push(value); }
    return [...result, ...this.extras];
  }
}

export type Hole = { c: number; w: number; bottom: number; h: number };

// 沿 x 或 z 方向的一段墙；洞口之间是实墙，洞口上下补窗台和过梁。
export function wallRun(b: Builder, key: string, axis: "x" | "z", fixed: number, from: number, to: number, y0: number, y1: number, thick: number, holes: Hole[] = []) {
  const put = (t0: number, t1: number, ya: number, yb: number) => {
    if (t1 - t0 < .02 || yb - ya < .02) return;
    const t = (t0 + t1) / 2, y = (ya + yb) / 2;
    if (axis === "x") b.box(key, t, y, fixed, t1 - t0, yb - ya, thick); else b.box(key, fixed, y, t, thick, yb - ya, t1 - t0);
  };
  let cursor = from;
  for (const hole of [...holes].sort((p, q) => p.c - q.c)) {
    const left = hole.c - hole.w / 2, right = hole.c + hole.w / 2;
    put(cursor, left, y0, y1); put(left, right, y0, y0 + hole.bottom); put(left, right, y0 + hole.bottom + hole.h, y1); cursor = right;
  }
  put(cursor, to, y0, y1);
}

// 门窗：外框、暗色门扇/窗格和中挺。outward 为墙外侧方向（沿固定轴的 ±1）。
export function fillOpening(b: Builder, axis: "x" | "z", fixed: number, outward: 1 | -1, hole: Hole, y0: number, kind: "door" | "window", thick: number) {
  const put = (key: string, t: number, y: number, w: number, h: number, depth: number, off: number) => {
    if (axis === "x") b.box(key, t, y, fixed + outward * off, w, h, depth); else b.box(key, fixed + outward * off, y, t, depth, h, w);
  };
  const bottom = y0 + hole.bottom, top = bottom + hole.h, mid = (bottom + top) / 2, face = thick / 2;
  put("door", hole.c, mid, hole.w - .02, hole.h - .02, .07, face - .12);
  const frame = .13;
  put("trim", hole.c - hole.w / 2 - frame / 2 + .01, mid, frame, hole.h + frame * 2, .1, face + .02);
  put("trim", hole.c + hole.w / 2 + frame / 2 - .01, mid, frame, hole.h + frame * 2, .1, face + .02);
  put("trim", hole.c, top + frame / 2 - .01, hole.w + frame * 2, frame, .1, face + .02);
  // 双扇中挺高于格心。门下留裙板，窗棂上下以短格收边，进深错开避免交叉处闪烁。
  const sill = kind === "door" ? bottom + hole.h * .36 : bottom;
  if (kind === "window") put("trim", hole.c, bottom - frame / 2 + .01, hole.w + frame * 2 + .1, frame, .16, face + .05);
  else {
    for (const y of [bottom + .12, sill]) put("trim", hole.c, y, hole.w, .095, .065, face - .06);
    for (const side of [-1, 1]) put("trim", hole.c + side * .085, sill - .14, .048, .18, .095, face - .04);
  }
  put("trim", hole.c, mid, .065, hole.h, .075, face - .055);
  const divisions = Math.max(2, Math.round(hole.w / .46));
  for (let k = 1; k < 2 * divisions; k++) {
    if (k === divisions) continue;
    put("trim", hole.c + hole.w * (k / (2 * divisions) - .5), (sill + top) / 2, .028, top - sill, .036, face - .078);
  }
  for (const t of [.16, .8]) put("trim", hole.c, sill + (top - sill) * t, hole.w, .043, .052, face - .067);
}

// 轴向栏杆一段：上横栏、下横栏、等距栏柱，端头由 postAt 补望柱。
export function railRun(b: Builder, axis: "x" | "z", fixed: number, from: number, to: number, y: number, spacing = .26, height = .95) {
  const len = to - from, c = (from + to) / 2;
  const at = (t: number, yy: number, w: number, h: number, d: number) => axis === "x" ? b.box("rail", t, yy, fixed, w, h, d) : b.box("rail", fixed, yy, t, d, h, w);
  at(c, y + height - .06, len, .1, .14);
  at(c, y + height - .2, len, .05, .08);
  at(c, y + .2, len, .08, .1);
  const count = Math.max(1, Math.round(len / spacing));
  for (let i = 1; i < count; i++) {
    const t = from + len * i / count;
    if (axis === "x") b.post("baluster", t, y + .22, y + height - .22, fixed, .07); else b.post("baluster", fixed, y + .22, y + height - .22, t, .07);
  }
}

export function postAt(b: Builder, x: number, z: number, y: number, height = 1.1) {
  b.box("rail", x, y + height / 2, z, .17, height, .17);
  b.box("rail", x, y + height + .05, z, .24, .09, .24);
}

// 矩形一圈栏杆（可关闭某一侧）。
export function railRect(b: Builder, x0: number, x1: number, z0: number, z1: number, y: number, skip: ("front" | "back" | "left" | "right")[] = []) {
  if (!skip.includes("front")) railRun(b, "x", z0, x0, x1, y);
  if (!skip.includes("back")) railRun(b, "x", z1, x0, x1, y);
  if (!skip.includes("left")) railRun(b, "z", x0, z0, z1, y);
  if (!skip.includes("right")) railRun(b, "z", x1, z0, z1, y);
  for (const x of [x0, x1]) for (const z of [z0, z1]) postAt(b, x, z, y);
}

// 方柱落地：石础、柱身、栌斗式柱头，立面上形成浅色木构节奏。
export function pillar(b: Builder, x: number, z: number, y0: number, y1: number, size = .34) {
  b.box("stone", x, y0 + .05, z, size + .16, .1, size + .16);
  b.box("stone", x, y0 + .135, z, size + .1, .07, size + .1);
  b.box("stone", x, y0 + .19, z, size + .13, .04, size + .13);
  b.box("trim", x, (y0 + y1) / 2 + .02, z, size, y1 - y0 - .14, size);
  b.box("trim", x, y1 - .1, z, size + .16, .14, size + .16);
}

// 灯骨按建筑合批，和需要沿长轴铺木纹的门扇窗格分开。
export function lantern(b: Builder, x: number, y: number, z: number, radius = .2, cord = .35) {
  b.lantern([x, y, z], radius, cord);
}

export function standardGroups(b: Builder) {
  return b
    .group("wall", "墙体", palette.wall, { roughness: .92 })
    .group("trim", "木构与门窗框", palette.trim)
    .group("door", "门扇窗格", palette.door)
    .group("rail", "栏杆", palette.trim)
    .group("baluster", "栏柱", palette.trim)
    .group("stone", "石础台基", palette.stone, { roughness: .95 })
    .group("lampFrame", "灯骨与流苏", "#61291d", { roughness: .52 })
    .lanternGroup();
}

// 屋面套件按局部坐标生成：脊线沿 z。ridgeAlongX 时整体绕 y 转 90°，原点平移到屋面基线。
export function roofAt(input: RoofKitInput, origin: [number, number, number], ridgeAlongX = false): ModelPart[] {
  const parts = roofKitParts(input);
  for (const value of parts) {
    value.position = { x: origin[0], y: origin[1], z: origin[2] };
    if (ridgeAlongX) value.rotation = { x: 0, y: 90, z: 0 };
  }
  return parts;
}

export { part };
