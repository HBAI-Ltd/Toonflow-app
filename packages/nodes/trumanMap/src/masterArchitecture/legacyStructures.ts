import { part, ring, type ModelPart } from "../assetModelParts";
import { ShapeBuilder, WORLD, type P } from "./shapeKit";

// 手写母版的建筑构件采用与主体一致的局部尺寸；不对同题材的道具作名称匹配。
function windmill(b: ShapeBuilder) {
  for (let k = 0; k < 4; k++) {
    const a = Math.PI / 4 + k * Math.PI / 2, c = Math.cos(a), s = Math.sin(a);
    const at = (r: number, u: number): P => [r * c - u * s, 4.4 + r * s + u * c, 1.705];
    for (const u of [-.35, .35]) b.xline("wood", WORLD, at(1.42, u), at(3.68, u), .036);
    for (let j = 0; j < 8; j++) b.xline("wood", WORLD, at(1.44 + .315 * j, -.36), at(1.44 + .315 * j, .36), .026);
  }
  b.add(ring("风车帽檐", "#605040", 1.34, .35, 5.13, .13), ring("风车木环廊", "#8b7156", 1.81, .62, 2.46, .14));
  for (let i = 0; i < 16; i++) {
    const a = i * Math.PI / 8, c = Math.cos(a), s = Math.sin(a);
    b.xline("wood", WORLD, [c * 1.31, 1.72, s * 1.31], [c * 1.72, 2.42, s * 1.72], .056);
    b.post("wood", c * 1.73, 2.5, 3.22, s * 1.73, .055);
  }
  for (const y of [2.8, 3.22]) b.xring("wood", WORLD, [0, y, 0], 1.73, .044);
}

function observatory(b: ShapeBuilder) {
  b.add(ring("观测回廊楼板", "#836640", 2.64, .56, 4.01, .16), ring("穹顶承转轨道", "#5d5550", 2.27, .16, 4.2, .15));
  for (let i = 0; i < 24; i++) {
    const a = i * Math.PI / 12, c = Math.cos(a), s = Math.sin(a);
    b.post("brass", 2.55 * c, 4.13, 5, s * 2.55, .052);
    b.xline("brass", WORLD, [2.18 * c, 3.36, 2.18 * s], [2.56 * c, 3.96, 2.56 * s], .055);
    if (i % 2) continue;
    const path = Array.from({ length: 13 }, (_, j): P => {
      const r = 2.214 * Math.cos(j * Math.PI / 24);
      return [c * r, 4.15 + 2.214 * Math.sin(j * Math.PI / 24), s * r];
    });
    b.sweep("brass", path, path.map(() => .039));
  }
  for (const y of [4.52, 5]) b.xring("brass", WORLD, [0, y, 0], 2.55, .036);
}

// 下垂的篷沿随人字顶坡度升降，门口保持开敞。
function fabric(b: ShapeBuilder, width: number, z: number, height: number, rise: number, cloth: string) {
  const bays = 2 * Math.round(width), edge = (x: number) => height + rise * (1 - Math.abs(x) * 2 / width);
  for (let i = 0; i < bays; i++) {
    const a = width * (i / bays - .5), end = a + width / bays;
    const profile = [{ x: a, y: edge(a) }, { x: end, y: edge(end) }];
    for (let k = 0; k <= 8; k++) {
      const x = end - width / bays * k / 8;
      profile.push({ x, y: edge(x) - .13 - .107 * Math.sin(Math.PI * k / 8) });
    }
    b.add(part("起伏的篷檐围边", "extrude", cloth, [0, 0, z], [1, 1, 1], [0, 0, 0], { depth: .034, profile }));
  }
}

function well(b: ShapeBuilder, radius: number, h: number) {
  const x = radius > .8 ? 1.12 : .77;
  for (const side of [-1, 1]) {
    b.box("stone", side * x, .115, 0, .3, .23, .45);
    for (const end of [-1, 1]) b.xline("wood", WORLD, [side * x, .14, end * .3], [side * x * .96, h * .68, 0], .06);
  }
  b.add(ring("井基外放圈石", "#88867a", radius + .105, .28, .1, .2));
  for (const [y, r] of [[h - .16, radius - .05], [h - .04, radius]] as const) b.xring("stone", WORLD, [0, y, 0], r, .04);
}

const details: Record<string, (b: ShapeBuilder) => void> = {
  "荷兰风车": windmill,
  "黄铜天文台": observatory,
  "辘轳石井": b => well(b, .78, .96),
  "许愿古井": b => well(b, 1.22, 1.05),
  "悬索吊桥": b => {
    const point = (i: number, side: number, h: number): P => [-3.2 + i * .4, .72 - Math.sin(i * Math.PI / 16) * .52 + h, .66 * side];
    for (const side of [-1, 1]) for (let i = 0; i < 16; i += 2) {
      b.xline("rope", WORLD, point(i, side, .06), point(i + 2, side, .82), .021);
      b.xline("rope", WORLD, point(i, side, .82), point(i + 2, side, .06), .021);
      if (side > 0) b.xline("wood", WORLD, point(i, -1, -.08), point(i, 1, -.08), .054);
    }
  },
  "草庐": b => {
    b.box("wood", 0, 1.97, 1.46, 3.2, .1, .12);
    for (const side of [-1, 1]) {
      b.box("stone", side * 1.38, .28, 1.47, .25, .16, .25);
      b.xline("wood", WORLD, [side * 1.38, .34, 1.47], [side * 1.38, 2.1, 1.47], .077);
      b.xline("wood", WORLD, [side * 1.38, 1.56, 1.47], [side * .95, 1.95, 1.47], .05);
      b.xline("wood", WORLD, [side * 1.89, 1.99, 1.59], [0, 2.55, 1.59], .07);
    }
  },
  "欧式集市摊棚": b => {
    fabric(b, 3.15, 1, 2.49, .65, "#9a624b");
    for (const s of [-1, 1]) {
      b.box("wood", 0, 2.34, s * .64, 2.68, .13, .105);
      for (const t of [-1, 1]) b.xline("wood", WORLD, [t * 1.24, 1.87, s * .64], [t * .72, 2.34, s * .64], .046);
    }
  },
  "撒哈拉商旅帐篷": b => {
    fabric(b, 4.6, 1.69, 2.2, .65, "#c2a67f");
    for (const s of [-1, 1]) {
      b.box("wood", s * 1.7, 2.24, 0, .095, .1, 3.3);
      for (const z of [-1.54, 1.54]) b.xline("wood", WORLD, [s * 1.7, 0, z], [s * 1.7, 2.26, z], .052);
      b.xline("rope", WORLD, [s * 1.85, 2.2, -1.5], [s * 2.8, .05, -2], .025);
    }
  },
  "救助帐篷": b => {
    b.box("wood", 0, 2.81, 0, .095, .09, 5.1);
    for (const s of [-1, 1]) for (const z of [-2.43, 0, 2.43]) {
      b.xline("wood", WORLD, [s * 2, .08, z], [s * 2, 1.48, z], .048);
      b.xline("wood", WORLD, [s * 2, 1.48, z], [0, 2.81, z], .053);
      if (z) b.xline("rope", WORLD, [s * 2, 1.5, z], [s * 2.72, .05, z * 1.16], .021);
    }
  },
  "集市雨棚": b => {
    fabric(b, 4, 1.48, 2.31, 0, "#827d5e");
    for (const s of [-1, 1]) {
      const h = 2.38 - .115 * s;
      b.box("wood", 0, h, s * 1.1, 3.64, .1, .115);
      for (const t of [-1, 1]) b.xline("wood", WORLD, [t * 1.65, h - .42, s * 1.1], [t * 1.21, h, s * 1.1], .051);
    }
  },
  "南亚阶井石台": b => {
    for (let i = 0; i < 6; i++) {
      const r = 2.7 - i * .325, y = (6 - i) * .24;
      b.box("stone", 0, y, -r + .255, 2 * r - .46, .06, .09);
      for (const s of [-1, 1]) b.box("stone", s * (r - .255), y, .11, .09, .06, 2 * r - .25);
    }
    for (const s of [-1, 1]) for (const t of [-1, 1]) {
      b.box("stone", s * 2.7, 1.74, t * 2.6, .38, .6, .38);
      b.box("stone", s * 2.7, 2.06, t * 2.6, .52, .12, .52);
    }
  },
  "日式竹篱屏风": b => {
    for (const s of [-1, 1]) {
      b.xline("wood", WORLD, [s * 1.3, .06, 0], [s * 1.3, 2.11, 0], .094);
      b.xline("wood", WORLD, [s * 1.3, .14, -.35], [s * 1.3, .7, 0], .046);
    }
    b.xline("wood", WORLD, [-1.45, 2.05, 0], [1.45, 2.05, 0], .08);
  },
  "安检扫描门": b => {
    for (const side of [-1, 1]) {
      b.box("metal", side * 1.085, .31, 0, .41, .26, 1.29);
      for (const z of [-.51, .51]) b.xline("metal", WORLD, [side * .94, 2.14, z], [side * .65, 2.51, z], .064);
    }
  },
  "液压升降路障": b => {
    for (const side of [-1, 1]) {
      const profile = [{ x: side * .44, y: 0 }, { x: side * .83, y: 0 }, { x: side * .44, y: .18 }];
      b.add(part("路障两侧接地引坡", "extrude", "#696e70", [0, 0, 0], [1, 1, 1], [0, 90, 0], { profile, depth: 4.6 }));
    }
  },
};

export function dressSourceStructures(name: string): ModelPart[] {
  const build = details[name];
  if (!build) return [];
  const b = new ShapeBuilder();
  b.group("wood", "支承木构与斜撑", "#805d42").group("stone", "基脚与挑檐石", "#b9b4a1")
    .group("brass", "穹顶铜肋与回廊栏杆", "#b39457").group("metal", "通道基座与斜梁", "#52636b")
    .group("rope", "交叉拉索", "#a39274");
  build(b);
  return b.parts();
}
