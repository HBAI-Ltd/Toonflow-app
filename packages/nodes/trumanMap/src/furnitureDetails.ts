import { beam, part, type ModelPart, type Triple } from "./assetModelParts";
import { shade, Soup } from "./masterArchitecture/chineseRoofKit";
import type { ModelDefinition } from "./modelGeometry";

type Section = [level: number, width: number];
type Form = "fabric" | "arm" | "back" | "leg" | "board" | "panel" | "rail";
const profiles: Record<Form, Section[]> = {
  fabric: [[-.5, .62], [-.47, .83], [-.4, .94], [-.3, .98], [-.1, 1], [.1, 1], [.29, .98], [.38, .92], [.44, .8], [.48, .58], [.5, .32]],
  arm: [[-.5, .76], [-.46, .87], [-.35, .92], [.04, .95], [.23, 1], [.32, 1], [.41, .95], [.47, .76], [.5, .48]],
  leg: [[-.5, .55], [-.46, .59], [-.43, .59], [-.41, .53], [.16, .87], [.2, .91], [.23, .87], [.29, 1], [.5, 1]],
  board: [[-.5, .48], [-.36, .54], [-.15, .9], [-.08, .9], [.02, 1], [.34, 1], [.46, .94], [.5, .77]],
  panel: [[-.5, .72], [-.43, .83], [-.33, .91], [-.28, .93], [-.4, .96], [-.4, .99], [-.3, 1], [.42, 1], [.5, .96]],
  rail: [[-.5, .8], [-.36, .98], [.12, 1], [.32, .97], [.46, .76], [.5, .58]],
  back: [[-.5, .72], [-.47, .86], [-.35, .97], [-.18, 1], [.1, 1], [.31, .985], [.4, .95], [.46, .82], [.5, .54]],
};

// 通过短轴控制卷边宽度。长直边也留采样点，靠背顶部与扶手能沿长度弯曲。
function outline(w: number, d: number, r: number, steps: number) {
  const points: [number, number][] = [];
  for (let k = 0; k < 4; k++) {
    const x = (k === 0 || k === 3 ? 1 : -1) * (w / 2 - r);
    const z = (k < 2 ? 1 : -1) * (d / 2 - r);
    for (let i = 0; i <= steps; i++) {
      const a = (k + i / steps) * Math.PI / 2;
      points.push([x + r * Math.cos(a), z + r * Math.sin(a)]);
    }
    if (steps > 3) for (const f of [.5, 0, -.5]) {
      points.push(k % 2 ? [x + Math.sign(x) * r, f * z] : [f * x, z + Math.sign(z) * r]);
    }
  }
  return points;
}

// 所有剖面在部件局部坐标内生成，再随原件一起旋转，斜靠背和转角家具的滚边不会脱离表面。
function sculpt(p: ModelPart, form: Form, extras: ModelPart[]) {
  const vertical = form === "back" || form === "panel";
  const soft = form === "fabric" || form === "back" || form === "arm";
  const { x: w, y, z } = p.scale, d = vertical ? y : z, h = vertical ? z : y, short = Math.min(w, d);
  const margin = form === "leg" ? 1 : form === "panel" ? .78 : soft ? .72 : Math.min(.24, 1.3 * h / short);
  if (p.shape === "cylinder") {
    const { bevel, ...piece } = p;
    const profile = [{ x: 0, y: -.5 }, ...profiles[form].map(([level, span]) => ({ x: .5 * (1 - (1 - span) * margin), y: level })), { x: 0, y: .5 }];
    return { ...piece, shape: "lathe" as const, profile };
  }
  const body = new Soup(), cord = new Soup();
  const vertex = (u: number, v: number, n: number): Triple => {
    if (form === "back") {
      n += .085 * h * (2 * u / w) ** 2;
      v *= 1 - .1 * (2 * u / w) ** 2;
    }
    if (p.name === "弧形腰托靠背") {
      // 原座椅局部 +z 旋转后朝下，腰部向前承托，上缘两角下收。
      n -= .26 * h * (2 * u / w) ** 2 + .13 * h * Math.exp(-((v / d - .23) ** 2) * 40);
      v += .075 * d * (2 * u / w) ** 2 * (.5 - v / d);
    }
    if (form === "arm") {
      const back = p.name === "弧面包覆扶手" ? 1 : -1;
      n += h * (.17 * back * v / d + .17 * (v / d) ** 2) * (.5 + n / h);
    }
    if (form === "leg" && /独立支足|承重桌椅腿|长凳中置承腿|^支腿$/.test(p.name)) {
      const spread = (.5 - n / h) * Math.min(.03, h * .08);
      u += spread * Math.sign(p.position.x);
      v += spread * Math.sign(p.position.z);
    }
    return vertical ? [u, -v, n] : [u, n, v];
  };
  const rows = profiles[form].map(([level, span]) => {
    const inset = (1 - span) * short * margin;
    const r = (short - inset) * (form === "leg" ? .21 : form === "arm" ? .37 : soft ? .19 : .075);
    const ring = outline(w - inset, d - inset, r, soft ? 6 : 3).map(([u, v]) => vertex(u, v, level * h));
    const welt = form === "fabric" ? Math.abs(level) === .1 : form === "arm" ? level === .32 : form === "back" && level === .31;
    if (welt) {
      const path = [...ring, ring[0]!];
      cord.sweep(path, path.map(() => Math.min(.0055, short * .028, h * .043)), 8);
    }
    return ring.map(q => body.vertex(q));
  });
  const count = rows[0]!.length;
  for (let i = 1; i < rows.length; i++) {
    const lo = rows[i - 1]!, hi = rows[i]!;
    for (let j = 0; j < count; j++) {
      const a = lo[j]!, b = lo[(j + 1) % count]!, c = hi[j]!, e = hi[(j + 1) % count]!;
      body.quad(a, c, e, b, [0, 0, 0]);
    }
  }
  for (const sign of [-1, 1]) {
    const end = sign < 0 ? rows[0]! : rows.at(-1)!;
    const center = body.vertex(vertex(0, 0, sign * h * .5));
    for (let i = 0; i < count; i++) body.tri(center, end[i]!, end[(i + 1) % count]!, vertical ? [0, 0, sign] : [0, sign, 0]);
  }
  const seam = cord.toPart("软包沿边嵌绳", shade(p.color, .7));
  if (seam) extras.push({ ...seam, position: p.position, rotation: p.rotation });
  const shell = body.toPart(p.name, p.color, { roughness: p.roughness, metalness: p.metalness });
  return shell ? { ...shell, position: p.position, rotation: p.rotation } : p;
}

function shapeFor(p: ModelPart): Form | undefined {
  const { x, y, z } = p.scale, key = p.name;
  if (p.opacity !== undefined || Math.min(x, y, z) < .018 || Math.max(x, y, z) < .22) return;
  if (p.shape === "mesh" && /^(独立软包座面|弧形腰托靠背|床垫|蓬松头枕)$/.test(key)) return "fabric";
  if (p.shape === "mesh" && key === "弧面包覆扶手") return "arm";
  if (p.shape !== "box" && p.shape !== "cylinder") return;
  if (y > 2 * Math.max(x, z) && Math.min(x, z) >= .027 && /支足|腿|桌足|椅足|床足|直足|立柱|后置承重脊|背柱|承重柱|扶手柱|边柱|撑脚|承腿|支脚|柱脚|撑杆|立杆|主柱|床柱|支柱|支架竖梁|立脚|扶手立/.test(key)) return "leg";
  if (Math.min(x, z) >= .14 && y <= .21 && /台板|桌面|台面|工作面|层板|顶框|顶板|底板|底座|顶帽|桌板|置物板|座板|坐板|承重板|搁板|平板|底盘|平台|凳面|座面|坐面|木座|茶几板|承板|柜顶|侧台|踏面|踏板|箱底|棚板|底框板|踏步|悬挂木板|藤座|石桌厚顶|台座|台基|承台|圆盘|托盘|稳座|脚踏|顶冠|圆板|地台/.test(key)) return "board";
  if (p.shape === "box" && /软靠背|靠背软垫|沙发背|沙发靠背|办公椅靠背|背靠软|背垫|侧腰软垫/.test(key) && Math.min(x, y) > .2) return "back";
  if (Math.min(x, z) >= .14 && y >= .045 && /坐垫|座垫|床垫|床褥|被褥|卧垫|软垫|布枕|头枕|枕头|床枕|枕垫|座布团|布团|沙发坐|沙发座|沙发底座|腿托/.test(key)) return "fabric";
  if (p.shape === "cylinder") return;
  if (Math.min(x, z) > .12 && /扶手/.test(key) && /软|沙发|包覆/.test(key)) return "arm";
  if (/交互桌[左右]基座/.test(key)) return "leg";
  if (Math.min(x, y) > .17 && z < .17 && /柜门|抽屉面|抽斗前|墙柜面|床头|柜门板|门扇|箱门|心板|围板|柜面|靠背板|内嵌板|屏风边框|后靠板|侧壁板|柜侧|侧板|背板|箱板|挡板|底箱前|台前板/.test(key)) return "panel";
  if (y <= Math.max(x, z) * .3 && /横足|承梁|托梁|横梁|横枨|底轨|悬臂|搭脑|木条|靠背横档|扶手|底托|支撑梁|承托梁|边梁|外伸足|坐条|座条|背条|地脚|防陷|撑脚|横稳足/.test(key)) return "rail";
}

// 三人沙发分开靠包与承重背框，座缝和背缝对齐。靠包斜靠在后围上。
function modularSofa(parts: ModelPart[]) {
  const back = parts.find(p => p.name === "沙发靠背");
  if (!back) return;
  const cushions = parts.filter(p => p.name === "独立沙发座垫");
  parts.push(part("沙发座下承板", "box", shade(back.color, .8), [0, .134, 0], [2.22, .061, .759]));
  const frame = { ...back, name: "沙发后围板", scale: { x: 2.26, y: .52, z: .12 }, position: { x: 0, y: .61, z: -.394 } };
  parts.splice(parts.indexOf(back), 1, frame);
  for (const seat of cushions) parts.push(part("沙发靠背", "box", shade(seat.color, .94), [seat.position.x, .788, -.247], [.688, .61, .227], [-11, 0, 0]));
  for (const side of [-1, 1]) {
    parts.push(part("侧腰软垫", "box", shade(back.color, .82), [side * .815, .721, .052], [.38, .36, .166], [-15, -side * 32, side * 14]));
  }
}

function classicChair(parts: ModelPart[]) {
  const wood = parts.find(p => p.name === "支腿")?.color;
  if (!wood) return;
  for (const [i, p] of parts.entries()) {
    if (p.name === "扶手立撑") parts[i] = { ...p, position: { ...p.position, y: .493 }, scale: { ...p.scale, y: .396 } };
  }
  parts.push(part("软座下承板", "box", wood, [0, .291, 0], [.821, .092, .742]));
  for (const side of [-1, 1]) {
    parts.push(part("扶手侧向托梁", "box", wood, [side * .412, .292, 0], [.096, .087, .65]));
    parts.push(beam("后背与扶手承柱", wood, [side * .423, .283, -.268], [side * .423, .706, -.338], .075));
  }
}

// 使纵枨两端真正咬合横枨。门式、后脊式的横枨需要上移至托梁处才有支点。
function joinStretchers(parts: ModelPart[]) {
  const rail = parts.find(p => p.name === "贯通横梁");
  if (!rail) return;
  const support = parts.find(p => p.name === "门架托梁" || p.name === "后置承重脊");
  const y = support ? support.position.y + support.scale.y / 2 - .043 : rail.position.y;
  for (const [i, p] of parts.entries()) {
    if (p.name === "贯通横梁" || p.name === "纵向连接梁") {
      parts[i] = { ...p, position: { ...p.position, y } };
    }
  }
}

function supportFrames(parts: ModelPart[]) {
  joinStretchers(parts);
  const lowerShelf = parts.find(p => p.name === "功能层板" || p.name === "屏风分隔横格");
  const back = parts.filter(p => p.name === "弧形腰托靠背");
  let connection = 0;
  for (const [index, p] of parts.slice().entries()) {
    const { x, y, z } = p.position, { x: w, z: d } = p.scale;
    if (p.name === "座背承力连接") {
      // 沿各靠包的后倾中轴埋入内撑，避开弧形面料两侧的薄边。
      const pad = back[Math.floor(connection++ / 2)]!;
      const angle = pad.rotation.x * Math.PI / 180;
      const u = pad.position.x + (x - pad.position.x) * .6;
      const v = pad.position.z - pad.scale.y * .06;
      const edge = pad.scale.z * .4;
      const root = y - Math.cos(p.rotation.x * Math.PI / 180) * p.scale.y / 2;
      parts[index] = beam(p.name, p.color, [u, root, v + edge * Math.cos(angle)], [u, pad.position.y, v], .032);
    }
    if (p === lowerShelf || p.name === "圆弧凳面") {
      parts.push(part("座下承板", "box", shade(p.color, .8), [x, y - p.scale.y / 2 - .017, z], [w * .94, .056, d * .95]));
    }
    if (p.name === "独立软包座面" || p.name === "圆边木座") {
      const height = y - p.scale.y / 2 - .018;
      parts.push(part("座下承板", "box", "#685042", [x, height, z], [w * .967, .062, d * .97]));
    }
    if (p.name === "主桌面") {
      // 四面牙板承接外伸的桌面，纵横框在桌腿位置相交。
      for (const s of [-1, 1]) {
        parts.push(part("沿边托梁", "box", shade(p.color, .85), [x, y - .084, z + s * d * .4], [w * .85, .074, .039]));
        parts.push(part("桌侧托梁", "box", shade(p.color, .85), [x + s * w * .42, y - .084, z], [.039, .074, d * .82]));
      }
    }
    if (p.name === "床垫" && p.shape === "mesh") {
      for (const side of [-1, 1]) parts.push(part("承托排骨的床边梁", "box", "#886343", [x + side * w * .482, y - .155, z], [.074, .125, d]));
      parts.push(part("床垫下承板", "box", "#886343", [x, y - .128, z], [w * .94, .047, d * .94]));
    }
    if (p.name === "床头") parts[index] = { ...p, position: { x, y: y - .06, z }, scale: { x: w, y: p.scale.y + .12, z: d } };
    if (p.name === "上铺立柱") {
      const h = y + p.scale.y / 2;
      parts[index] = part("上铺立柱", "box", p.color, [x, h / 2, z], [w, h, d]);
      parts.push(part("床尾梯侧立柱", "box", p.color, [x, h / 2, -z], [w, h, d]));
      parts.push(part("上铺侧向护栏横梁", "box", p.color, [x, y + .925, 0], [.052, .065, 2 * z]));
    }
  }
}

export function refineFurniture(model: ModelDefinition, id: string): ModelDefinition {
  const parts = [...model.parts], extras: ModelPart[] = [];
  if (id === "civicModularSofa") modularSofa(parts);
  if (id === "civicArmchair") classicChair(parts);
  if (id.startsWith("objectDesign")) supportFrames(parts);
  const result = parts.map(p => {
    const form = shapeFor(p);
    return form ? sculpt(p, form, extras) : p;
  });
  return { ...model, parts: [...result, ...extras] };
}
