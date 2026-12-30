import { part, type ModelPart, type Triple } from "./assetModelParts";
import { objectBox, objectCylinder, objectFrame, objectGrid, objectCode, objectColors, objectPanel, objectBeam } from "./objectModelParts";

export const furnitureNames = ["餐椅", "圆凳", "园林长凳", "扶手椅", "摇椅", "躺椅", "书写桌", "餐台", "工艺工作台", "茶几", "单人床", "双层床", "组合沙发", "开放书架", "衣柜", "抽屉柜", "餐边柜", "展柜", "格栅屏风", "模块坐榻"];
// 两侧收口、中央鼓起的软包，使用归一化截面共享坐垫、靠背、枕头和扶手的形体。
function cushion(name: string, position: Triple, size: Triple, color: string, recline = 0) {
  const vertices: NonNullable<ModelPart["vertices"]> = [], indices: number[] = [];
  const rings = [[-.5, .15], [-.47, .35], [-.41, .443], [-.29, .485], [-.13, .498], [0, .5],
    [.15, .495], [.28, .474], [.365, .427], [.437, .329], [.482, .18]] as const;
  const turn = (x: number) => Math.sign(x) * Math.pow(Math.abs(x), .37);
  const sides = 32;
  for (const [row, [y, r]] of rings.entries()) for (let i = 0; i < sides; i++) {
    const a = 2 * Math.PI * i / sides, x = turn(Math.cos(a)), z = turn(Math.sin(a));
    vertices.push({ x: x * r, y, z: z * r });
    if (row === 0) continue;
    const b = (row - 1) * sides + i, c = (row - 1) * sides + (i + 1) % sides;
    indices.push(b, b + sides, c, c, b + sides, c + sides);
  }
  const tip = vertices.length, end = tip - sides;
  vertices.push({ x: 0, y: .5, z: 0 });
  for (let i = 0; i < sides; i++) indices.push(tip, end + (i + 1) % sides, end + i);
  for (let i = 1; i < sides - 1; i++) indices.push(0, i, i + 1);
  return part(name, "mesh", color, position, size, [recline, 0, 0], { vertices, indices });
}

function woodenBack(x: number, y: number, z: number, width: number, slats: number) {
  const frame: ModelPart[] = [];
  const arch = (u: number) => z - u * u * .063;
  for (const side of [-1, 1]) objectBeam(frame, "外倾背柱", [x + side * width * .41, y - .04, z - .079],
    [x + side * width * .45, y + .603, arch(.9)], .041, objectColors.wood);
  for (let i = 0; i < slats; i++) {
    const u = ((i + .5) / slats - .5) * 1.54;
    objectBeam(frame, "顺背弯板立档", [x + u * width * .43, y, arch(u) - .064],
      [x + u * width * .5, y + .566, arch(u)], Math.min(.04, width / slats * .46), objectColors.wood);
  }
  const line = Array.from({ length: 13 }, (_, i) => {
    const u = i / 6 - 1;
    return { x: u * width / 2, y: z - arch(u) };
  });
  frame.push(part("弧形靠背上搭脑", "extrude", objectColors.wood, [x, y + .583, z], [1, 1, 1], [-90, 0, 0], {
    depth: .111, profile: [...line, ...line.toReversed().map(p => ({ x: p.x, y: p.y - .042 }))],
  }));
  return frame;
}

export function createFurniture(kind: number, design: number): ModelPart[] {
  const parts: ModelPart[] = [], { frame, layout, joint } = objectCode(design);
  const width = [0.54, 0.48, 1.75, 0.78, 0.65, 0.76, 1.45, 1.9, 1.65, 1.15, 1.1, 1.12, 2.05, 1.3, 1.45, 0.9, 1.65, 1.15, 1.7, 1.65][kind]!;
  const depth = kind === 10 || kind === 11 || kind === 5 ? 2 : kind === 18 ? 0.38 : kind === 7 ? 0.9 : 0.62;
  const height = kind === 9 ? 0.34 : kind === 6 || kind === 7 || kind === 8 ? 0.72 : 0.43;
  objectFrame(parts, frame, width, depth, height, joint);
  const y = height + 0.055;
  if (kind <= 5 || kind === 12 || kind === 19) {
    const seats = layout === 0 ? 1 : layout === 1 ? 2 : layout === 2 ? 3 : 2;
    for (let index = 0; index < seats; index++) {
      const x = (index - (seats - 1) / 2) * width / seats, z = layout === 3 && index === 1 ? -depth * 0.3 : 0;
      const unit = width / seats, lift = layout === 3 ? index * .12 : 0;
      if (kind === 1) continue;
      if (kind === 0 || kind === 2) {
        parts.push(part("圆边木座", "box", objectColors.wood, [x, y, z], [unit * .956, .102, depth * .91], [0, 0, 0], { bevel: .027 }),
          ...woodenBack(x, y + lift, depth * .414 + z, unit * .924, kind === 0 ? 3 : 7));
      } else {
        const high = kind === 5 ? .39 : .593;
        parts.push(cushion("独立软包座面", [x, y + .019, z], [unit * .974, .174, depth * .965], objectColors.edge),
          cushion("弧形腰托靠背", [x, y + .035 + high / 2 + lift, depth * .39 + z], [unit * .97, .178, high], objectColors.edge, kind === 5 ? 114 : 99));
        for (const side of [-1, 1]) objectBeam(parts, "座背承力连接", [x + side * unit * .35, y, depth * .36 + z],
          [x + side * unit * .35, y + .4 + lift, depth * .42 + z], .043, objectColors.wood);
      }
    }
    if (kind === 1) { parts.push(part("圆弧凳面", "cylinder", objectColors.wood, [0, y, 0], [width * 1.15, .11, depth], [0, 0, 0], { bevel: .026 })); for (const side of [-1, 1]) objectBox(parts, "脚踏横杆", 0, 0.24, side * depth * 0.3, width * 0.75, 0.055, 0.06, objectColors.frame); }
    if (kind === 3 || kind === 12) for (const side of [-1, 1]) {
      const x = side * (width / 2 - .042);
      parts.push(cushion("弧面包覆扶手", [x, y + .153, 0], [.164, .362, depth * .975], objectColors.accent));
      objectBox(parts, "扶手底座", x, y + .024, 0, .122, .162, depth * .85, objectColors.wood);
    }
    if (kind === 2) { objectBox(parts, "长凳中置承腿", 0, height / 2, depth * 0.23, 0.1, height, 0.15, objectColors.wood); for (const side of [-1, 1]) objectBox(parts, "长凳坐区分隔档", side * width * 0.22, y + 0.13, 0, 0.06, 0.2, depth * 0.75, objectColors.frame); }
    if (kind === 12) objectBox(parts, "沙发软包底托", 0, y - .099, 0, width * .964, .143, depth * .89, objectColors.wood);
    if (kind === 4) for (const side of [-1, 1]) parts.push(part("弧形摇枕", "extrude", objectColors.wood, [side * width * 0.42, 0.08, 0], [1, 1, 1], [0, 90, 0], { depth: 0.08, profile: [{ x: -1.1, y: 0.13 }, { x: -0.65, y: -0.04 }, { x: 0.65, y: -0.04 }, { x: 1.1, y: 0.13 }, { x: 0.65, y: 0.06 }, { x: -0.65, y: 0.06 }] }));
    if (kind === 5) objectBox(parts, "抬升腿托", 0, y + 0.04, -0.72, width * 0.82, 0.12, 0.65, objectColors.edge, [-12, 0, 0]);
    if (kind === 19) objectBox(parts, "坐榻侧台", width * 0.35, y + 0.13, -depth * 0.3, width * 0.28, 0.24, depth * 0.52, objectColors.wood);
  } else if (kind <= 9) {
    objectBox(parts, "主桌面", 0, y, 0, width, 0.095, depth, objectColors.wood);
    if (layout === 1) { objectBox(parts, "双侧延伸桌板", -width * 0.36, y - 0.12, -depth * 0.6, width * 0.28, 0.08, depth * 0.6, objectColors.wood); objectBox(parts, "双侧延伸桌板", width * 0.36, y - 0.12, -depth * 0.6, width * 0.28, 0.08, depth * 0.6, objectColors.wood); }
    else if (layout === 2) { objectBox(parts, "转角工作面", width * 0.33, y - 0.04, -depth * 0.7, width * 0.34, 0.09, depth, objectColors.wood); objectBox(parts, "转角承脚", width * 0.33, height / 2, -depth * 1.02, 0.1, height, 0.1); }
    else if (layout === 3) {
      objectBox(parts, "上层工作面", 0, y + .24, depth * .3, width * .9, .08, depth * .4, objectColors.wood);
      for (const side of [-1, 1]) objectBox(parts, "上层工作面支撑侧板", side * width * .39, y + .124, depth * .3, .046, .17, depth * .32, objectColors.wood);
    }
    if (kind === 6) { objectBox(parts, "悬挂抽斗", -width * 0.25, y - 0.17, 0, 0.38, 0.22, 0.42); objectBox(parts, "抽斗拉手", -width * 0.25, y - 0.17, -0.24, 0.16, 0.035, 0.035, objectColors.frame); }
    if (kind === 7) for (const side of [-1, 1]) {
      objectBox(parts, "餐台内收桌沿", 0, y - .111, side * depth * .4, width * .844, .029, .049, objectColors.wood);
    }
    if (kind === 8) { objectPanel(parts, "挂具板", [0, y + 0.37, depth * 0.43], width * 0.9, 0.58, 5); objectBox(parts, "台钳底", -width * 0.3, y + 0.12, -depth * 0.24, 0.22, 0.2, 0.2, objectColors.frame); objectBox(parts, "台钳夹口", -width * 0.3, y + 0.25, -depth * 0.24, 0.3, 0.08, 0.12, objectColors.edge); }
    if (kind === 9) { objectBox(parts, "底部置物板", 0, height * 0.45, 0, width * 0.83, 0.055, depth * 0.8, objectColors.wood); for (const side of [-1, 1]) objectBox(parts, "置物层承托柱", side * width * 0.28, height * 0.68, 0, 0.045, height * 0.48, 0.045, objectColors.frame); }
  } else if (kind === 10 || kind === 11) {
    const levels = kind === 11 ? 2 : 1;
    for (let level = 0; level < levels; level++) { const by = y + level * 1.15; parts.push(cushion("床垫", [0, by + .08, 0], [width * .94, .235, depth * .94], objectColors.edge), cushion("蓬松头枕", [0, by + .25, depth * .305], [width * .65, .154, .42], objectColors.light)); objectBox(parts, "床头", 0, by + 0.33, depth * 0.48, width, 0.55, 0.08, objectColors.wood); objectGrid(parts, "承床排骨", 4 + layout, [0, by - 0.08, 0], depth * 0.85, [width * 0.91, 0.06, 0.1], "z"); }
    if (kind === 11) {
      for (const side of [-1, 1]) {
        objectBox(parts, "上铺立柱", side * width * .45, 1.1, depth * .44, .075, 2.05, .075, objectColors.wood);
        objectBox(parts, "上铺下护栏横梁", side * width * .45, 1.866, 0, .042, .057, depth * .88, objectColors.wood);
      }
      for (let step = 0; step < 5; step++) {
        objectBox(parts, "梯级", 0, .264 + step * .279, -depth * .487, width * .92, .052, .158, objectColors.wood);
      }
    }
  } else {
    const levels = 2 + layout, tall = kind === 18 ? 1.65 : 1.55;
    for (const side of [-1, 1]) objectBox(parts, "柜体侧框", side * width * 0.47, y + tall / 2, 0, 0.075, tall, depth * 0.92, objectColors.wood);
    objectBox(parts, "顶框", 0, y + tall, 0, width, 0.08, depth, objectColors.wood);
    for (let level = 0; level < levels; level++) objectBox(parts, kind === 18 ? "屏风分隔横格" : "功能层板", 0, y + level * tall / levels, 0, width, 0.065, depth, objectColors.wood);
    if (kind === 13 || kind === 18) objectGrid(parts, "竖向分格", 2 + layout, [0, y + tall / 2, 0], width * 0.85, [0.05, tall * 0.95, 0.06]);
    if (kind === 14 || kind === 16) for (const side of [-1, 1]) { objectBox(parts, "柜门", side * width * 0.245, y + tall / 2, -depth * 0.48, width * 0.46, tall * 0.94, 0.045, objectColors.body); objectBox(parts, "门把", side * 0.09, y + tall * 0.52, -depth * 0.53, 0.035, 0.17, 0.04, objectColors.frame); }
    if (kind === 15) for (let level = 0; level < levels; level++) { objectBox(parts, "抽屉面", 0, y + (level + 0.45) * tall / levels, -depth * 0.48, width * 0.88, tall / levels * 0.78, 0.06, objectColors.body); objectBox(parts, "抽屉把", 0, y + (level + 0.45) * tall / levels, -depth * 0.55, 0.25, 0.04, 0.04, objectColors.frame); }
    if (kind === 17) { objectBox(parts, "透明展示门", 0, y + tall / 2, -depth * 0.48, width * 0.9, tall * 0.94, 0.025, objectColors.glass); parts.at(-1)!.opacity = 0.28; objectBeam(parts, "斜向展品托架", [-width * 0.3, y + 0.3, 0], [width * 0.3, y + 0.8, 0], 0.045); }
  }
  return parts;
}
