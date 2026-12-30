import type { ModelPart } from "../assetModelParts";
import { addInterior, type Slab } from "./buildingInterior";
import { shade, Soup } from "./chineseRoofKit";
import type { Opening, FacadeStyle } from "./facadeKit";
import type { Cover } from "./interiorGrid";
import { ShapeBuilder } from "./shapeKit";
import { buildShell, shellGroups, type Passage } from "./shellKit";
import type { Body } from "./legacyBuildings";
import { DEG } from "./partMath";

// 把实心体量改成空壳并布置室内：按计划造墙板、楼板和天花，拆掉被门洞取代的门扇，让已有玻璃变半透明，
// 再用室内模块摆家具和灯。旧库建筑和程序化建筑族共用。
export type HollowPlan = { body: Body; storeys: number; openings: Opening[]; removeParts: ModelPart[]; glassParts: ModelPart[]; style: FacadeStyle };
export type ShellInfo = { slabs: Slab[]; covers: Cover[]; passages: Passage[] };

const lum = (hex: string) => { const v = parseInt(hex.slice(1), 16); return (((v >> 16) & 255) * 299 + ((v >> 8) & 255) * 587 + (v & 255) * 114) / 1000; };

/** 室内地面色：冷色主题和工业形制铺灰色砖石（室内模块铺方砖缝），其余铺木地板（铺板缝）。 */
function floorColorOf(theme: string | undefined) {
  return theme === "现代" || theme === "科幻" || theme === "赛博朋克" || theme === "废土" || theme === "蒸汽朋克" ? "#a9a69b" : "#9c7650";
}

/** 楼翼之间的斜桥在两端逐边对齐外墙。遇到墙角就在角点处折线收口，避免桥面和雨棚伸进房间。 */
function fitWalkways(parts: ModelPart[], plans: HollowPlan[]) {
  const wings = plans.filter(p => /^楼翼\d+主体$/.test(p.body.part.name)).map(p => p.body.vol);
  if (!wings.length) return;
  for (const link of parts.filter(p => p.name === "水平连桥桥面")) {
    const { x, y, z } = link.position, yaw = link.rotation.y, s = Math.sin(yaw * DEG), c = Math.cos(yaw * DEG);
    const roof = parts.find(p => p.name === "连桥遮盖" && p.position.x === x && p.position.z === z && p.rotation.y === yaw);
    const half = link.scale.z / 2, corners: number[] = [];
    const boundary = (sign: number) => {
      const wall = wings.find(v => y > v.y0 && y < v.y1 && Math.abs(x + sign * half * s - v.cx) < v.hx && Math.abs(z + sign * half * c - v.cz) < v.hz);
      if (!wall) return (_u: number) => sign * half;
      const dx = wall.cx - x - sign * Math.sign(s) * (wall.hx - .04), dz = wall.cz - z - sign * Math.sign(c) * (wall.hz - .04);
      if (Math.abs(s * c) > 1e-6) corners.push(c * dx - s * dz);
      return (u: number) => sign * Math.max(
        Math.abs(s) < 1e-6 ? -Infinity : sign * (dx - c * u) / s,
        Math.abs(c) < 1e-6 ? -Infinity : sign * (dz + s * u) / c,
      );
    };
    const start = boundary(-1), end = boundary(1), radius = link.scale.x / 2;
    const sections = (r: number) => [-r, ...corners.filter(u => Math.abs(u) < r - .001).sort((a, b) => a - b), r];
    // 立柱和栏杆只占两端都能落座的净跨，斜切的桥头另由网格补足。
    const cuts = sections(radius), a = Math.max(...cuts.map(start)), b = Math.min(...cuts.map(end));
    if (b - a < .2 || (a === -half && b === half)) continue;
    const center = (a + b) / 2;
    for (const p of roof ? [link, roof] : [link]) {
      const soup = new Soup(), span = p.scale.x, edges = sections(span / 2);
      const section = (u: number) => {
        const point = (h: number, t: number) => soup.vertex([u / span, h, (t - center) / (b - a)]);
        return [point(-.5, start(u)), point(.5, start(u)), point(.5, end(u)), point(-.5, end(u))] as const;
      };
      let prev = section(edges[0]!);
      soup.quad(...prev, [-1, 0, 0]);
      for (const u of edges.slice(1)) {
        const next = section(u);
        soup.quad(prev[0], prev[1], next[1], next[0], [0, 0, -1]);
        soup.quad(prev[1], prev[2], next[2], next[1], [0, 1, 0]);
        soup.quad(prev[2], prev[3], next[3], next[2], [0, 0, 1]);
        soup.quad(prev[3], prev[0], next[0], next[3], [0, -1, 0]);
        prev = next;
      }
      soup.quad(...prev, [1, 0, 0]);
      p.position.x = x + center * s; p.position.z = z + center * c; p.scale.z = b - a;
      p.shape = "mesh"; p.vertices = soup.vertices; p.indices = soup.indices;
    }
  }
}

/** 按计划把体量改成空壳。 */
export function applyHollows(parts: ModelPart[], plans: HollowPlan[], theme: string | undefined, thick = .22): ShellInfo | undefined {
  if (!plans.length) return undefined;
  const b = new ShapeBuilder(), slabs: Slab[] = [], covers: Cover[] = [], passages: Passage[] = [];
  const removed = new Set<ModelPart>();
  const bands = parts.filter(value => value.name === "可见楼层檐带" && value.shape === "box");
  const floorColor = floorColorOf(theme), keySets = new Map<string, ReturnType<typeof shellGroups>>();
  for (const plan of plans) {
    const wall = plan.body.part.color, dark = lum(wall) < 120;
    // 墙色相同的体量共用同一套分组，免得每个体量各占一批部件
    const style = { outer: wall, inner: dark ? "#b9b5aa" : shade(wall, 1.1), floor: floorColor, ceiling: dark ? "#cfd3d6" : "#e6e0d0", floorColor };
    const signature = `${style.outer}|${style.inner}|${style.ceiling}`;
    let keys = keySets.get(signature);
    if (!keys) { keys = shellGroups(b, `h${keySets.size}`, style); keySets.set(signature, keys); }
    const v = plan.body.vol;
    const shell = buildShell(b, v, plan.openings, plan.storeys, thick, keys, floorColor, plan.style.look);
    slabs.push(...shell.slabs); covers.push(...shell.covers); passages.push(...shell.passages);
    removed.add(plan.body.part);
    for (const value of plan.removeParts) removed.add(value);
    // 原始楼翼的檐带是横贯室内的一整块板。仅保留外露的四条边，中央交给带梯井的楼板。
    if (/^楼翼\d+主体$/.test(plan.body.part.name)) for (const band of bands) {
      const { x, y, z } = band.position;
      if (Math.abs(x - v.cx) > .01 || Math.abs(z - v.cz) > .01 || y <= v.y0 || y >= v.y1) continue;
      const key = `ledge${band.color}`;
      b.groupOnce(key, band.name, band.color);
      for (const side of [-1, 1]) {
        b.box(key, x, y, z + side * v.hz, band.scale.x, band.scale.y, band.scale.z - 2 * v.hz);
        b.box(key, x + side * v.hx, y, z, band.scale.x - 2 * v.hx, band.scale.y, 4 * v.hz - band.scale.z);
      }
      removed.add(band);
    }
  }
  const made = b.parts();
  fitWalkways(parts, plans);
  for (let i = parts.length - 1; i >= 0; i--) if (removed.has(parts[i]!)) parts.splice(i, 1);
  // 洞口里的已有玻璃改成半透明，从外面能看见室内
  for (const plan of plans) for (const glass of plan.glassParts) { glass.opacity = .42; glass.roughness = .2; }
  parts.push(...made);
  return { slabs, covers, passages };
}

/** 在空壳里摆家具、挂灯、铺地面纹理。 */
export function furnishHollows(parts: ModelPart[], theme: string | undefined, name: string, shell: ShellInfo) {
  if (parts.some(value => value.name === "室内家具")) return;
  const added = addInterior(parts, { theme, name, frames: [], ...shell });
  parts.push(...added);
}
