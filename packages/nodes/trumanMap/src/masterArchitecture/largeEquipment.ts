import type { Triple } from "../assetModelParts";
import { ShapeBuilder, WORLD } from "./shapeKit";
import { base, box, cylinder } from "./structures";

const steel = "#516672", paint = "#c18c4c", light = "#d6d9ce";
const sides = [-1, 1];

// 大跨设备按受力构件合批，保留杆件间的空隙及吊具与钢索的真实连接。
function frame() {
  return new ShapeBuilder().group("chord", "钢架主弦杆及轴座", steel, { metalness: .38 })
    .group("web", "桁架腹杆及交叉撑", "#829398", { metalness: .3 })
    .group("rope", "钢索与悬挂连杆", "#374650").group("rail", "护栏及轮缘", light)
    .group("trim", "机械外壳与节点", paint).group("glass", "座舱曲面玻璃", "#688b97", { opacity: .72, roughness: .2 });
}

// 两条下弦与一条上弦构成三角形吊臂，变幅吊臂的截面沿臂长减小。
function jib(b: ShapeBuilder, x0: number, y0: number, x1: number, y1: number, taper: number) {
  const count = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 1.13);
  const at = (i: number, side: number): Triple => {
    const t = i / count, w = 1 - t * taper;
    return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t + (side ? 0 : .97 * w), side * .55 * w];
  };
  for (const side of [-1, 0, 1]) b.xline("trim", WORLD, at(0, side), at(count, side), .075);
  for (let k = 0; k <= count; k++) {
    b.xline("chord", WORLD, at(k, -1), at(k, 1), .05);
    for (const side of sides) {
      b.xline("trim", WORLD, at(k, side), at(k, 0), .044);
      if (k) b.xline("trim", WORLD, at(k - 1, 0), at(k, side), .041);
    }
  }
}

function tackle(b: ShapeBuilder, x: number, top: number, bottom: number) {
  for (const z of sides) b.xline("rope", WORLD, [x, top, z * .135], [x, bottom, z * .135], .022);
  for (const y of [top, bottom]) {
    b.xring("chord", WORLD, [x, y, 0], .144, .065, "x");
    for (const s of sides) b.box("trim", x + s * .097, y, 0, .07, .42, .4);
  }
  b.xpath("rope", WORLD, [[x, bottom - .16, 0], [x, bottom - .37, 0], [x - .14, bottom - .49, 0],
    [x - .13, bottom - .62, 0], [x, bottom - .7, 0], [x + .14, bottom - .62, 0], [x + .18, bottom - .48, 0]], .061);
}

export function crane(port: boolean) {
  const b = frame(), h = port ? 6 : 11.3, reach = port ? 6 : 10.5;
  const width = port ? 4 : 1.45, depth = port ? 3 : 1.45;
  const angle = port ? .49 : 0;
  const foot = (x: number, z: number, y: number): Triple => [width * x * (1 - angle * y / h), y, depth * z * (1 - angle * y / h)];
  for (const x of sides) for (const z of sides) {
    b.box("chord", x * width, .4, z * depth, 1, .44, .88);
    b.xline("chord", WORLD, foot(x, z, .4), foot(x, z, h), port ? .245 : .13);
    const steps = port ? 2 : 7;
    for (let i = 0; i < steps; i++) {
      const y = .49 + (h - .49) * i / steps, next = .49 + (h - .49) * (i + 1) / steps;
      const end = (t: number) => x === z ? foot(-x, z, t) : foot(x, -z, t);
      b.xline("chord", WORLD, foot(x, z, next), end(next), port ? .145 : .08);
      if (!port || i) {
        b.xline("web", WORLD, foot(x, z, y), end(next), .078);
        b.xline("web", WORLD, foot(x, z, next), end(y), .078);
      }
    }
  }
  const deck = h + .7, tip = port ? 10 : deck + .78;
  b.box("chord", 0, h, 0, 4.6, .36, 3.6);
  const extras = [base(port ? 9 : 4.4, port ? 7 : 4.4), cylinder("回转支承下座", 0, h + .34, 0, 3.2, .38),
    cylinder("回转齿圈", 0, h + .53, 0, 3.45, .14, paint)];
  b.box("chord", 0, deck, 0, 4.65, .25, 3.7);
  for (const s of sides) {
    for (let i = 0; i <= 8; i++) b.box("rail", (i - 4) * .55, deck + .55, s * 1.79, .033, .91, .033);
    for (const dy of [.61, 1]) b.box("rail", 0, deck + dy, s * 1.79, 4.45, .032, .032);
    b.xline("chord", WORLD, [-1.7, deck, .68 * s], [-.66, deck + 1.92, 0], .12);
    b.xline("chord", WORLD, [.86, deck, .68 * s], [-.66, deck + 1.92, 0], .12);
  }
  b.box("trim", 1.38, deck + .38, 1.04, 1.5, .56, 1.07);
  b.box("glass", 1.38, deck + 1.18, 1.04, 1.46, 1.04, 1.04);
  b.box("rail", 1.38, deck + 1.77, 1.04, 1.63, .15, 1.19);
  for (const s of sides) for (const t of sides) b.box("chord", 1.38 + .72 * s, deck + 1.18, 1.04 + t * .51, .06, 1.06, .06);
  if (port) {
    jib(b, .3, deck + .14, reach, tip, .61);
    jib(b, .3, deck + .14, -3, 8.9, .2);
    for (const s of sides) b.xpath("rope", WORLD, [[-3, 8.9, s * .4], [-.66, deck + 1.92, 0], [reach, tip, s * .21]], .035);
    tackle(b, reach, tip, 2.68);
  } else {
    jib(b, -8.5, tip, reach, tip, 0);
    b.box("chord", 6, tip - .16, 0, 1.1, .3, 1.32);
    tackle(b, 6, tip - .23, 4.02);
  }
  const weight = port ? -3 : -7, y = port ? 8.8 : tip - .7;
  for (let i = -2; i <= 2; i++) extras.push(box("分片式配重", weight + i * .44, y, 0, .414, 1.83, 1.82, "#818985"));
  return [...extras, ...b.parts()];
}

export function observationWheel() {
  const b = frame();
  const point = (i: number, r: number, z: number): Triple => [r * Math.cos(i * Math.PI / 20), 7 + r * Math.sin(i * Math.PI / 20), z];
  const parts = [base(12, 9), cylinder("贯通轮轴", 0, 7, 0, .71, 3.83, steel, [90, 0, 0])];
  for (const s of sides) {
    for (const x of [-4, 4]) {
      b.box("chord", x, .44, 2.6 * s, .98, .53, .95);
      b.sweep("chord", [[x, .53, s * 2.6], [0, 7, s * 1.6]], [.27, .15]);
      if (s > 0) b.xline("web", WORLD, [x, .48, -2.6], [x, .48, 2.6], .095);
    }
    const z = s * .96;
    b.xring("trim", WORLD, [0, 7, z], 5, .095, "z", 42);
    b.xring("rail", WORLD, [0, 7, z], 4.52, .058, "z", 42);
    b.xring("chord", WORLD, [0, 7, z], .83, .085, "z");
    for (let i = 0; i < 40; i++) {
      const r = i % 2 ? 5 : 4.52;
      b.xline("web", WORLD, point(i, r, z), point(i + 1, 9.52 - r, z), .04);
      if (!(i % 2)) b.xline("rail", WORLD, point(i, 0, z), point(i, 4.52, z), .031);
    }
  }
  for (let i = 0; i < 40; i += 4) {
    const [x, y] = point(i, 5, 0);
    b.xline("chord", WORLD, [x, y, -1.04], [x, y, 1.04], .08);
    const deck = y - 1.47;
    parts.push(cylinder("悬挂舱圆角底裙", x, deck + .18, 0, 1.44, .36, paint),
      cylinder("悬挂舱顶盖", x, y - .36, 0, 1.52, .13, light));
    for (const s of sides) b.xline("chord", WORLD, [x, y, s * .56], [x, y - .37, s * .56], .046);
    const seat = (k: number, h: number): Triple => [x + .666 * Math.cos(k * Math.PI / 5), deck + h, .666 * Math.sin(k * Math.PI / 5)];
    for (let k = 0; k < 10; k++) {
      b.xline("chord", WORLD, seat(k, .34), seat(k, 1.09), .029);
      b.xquad("glass", WORLD, seat(k, .35), seat(k, 1.08), seat(k + 1, 1.08), seat(k + 1, .35),
        [Math.cos((k + .5) * Math.PI / 5), 0, Math.sin((k + .5) * Math.PI / 5)]);
    }
  }
  return [...parts, ...b.parts()];
}

export function spiralStair() {
  const b = frame(), steps = 36, rise = (6.6 - .18) / steps;
  const outer = 1.94, angle = Math.PI / 10;
  const at = (i: number, r: number, y: number): Triple => [r * Math.cos(angle * i), y, r * Math.sin(angle * i)];
  const y = (i: number) => .18 + rise * i;
  // 每阶沿柱心展开为扇形，末端的四段形成同标高出入口，不跨越最后一跑的净空。
  for (let i = 0; i < steps + 4; i++) {
    const top = y(Math.min(steps, i + 1)), bottom = top - .092;
    const p = (t: number, r: number, level: number) => at(i + t, r, level);
    for (const t of [0, 1]) {
      const a = (i + t) * angle, n = t ? 1 : -1;
      b.xquad("chord", WORLD, p(t, .165, top), p(t, outer, top), p(t, outer, bottom), p(t, .165, bottom), [-n * Math.sin(a), 0, n * Math.cos(a)]);
    }
    for (let j = 0; j < 4; j++) {
      const a = j / 4, c = (j + 1) / 4;
      for (const h of [top, bottom]) b.xquad("web", WORLD, p(a, .165, h), p(c, .165, h), p(c, outer, h), p(a, outer, h), [0, h === top ? 1 : -1, 0]);
      const dir = angle * (i + a + .125);
      b.xquad("chord", WORLD, p(a, outer, top), p(c, outer, top), p(c, outer, bottom), p(a, outer, bottom), [Math.cos(dir), 0, Math.sin(dir)]);
    }
    b.xline("rail", WORLD, p(.01, .22, top - .004), p(.01, outer, top - .004), .012);
    if (i >= steps) continue;
    for (const offset of [.1, .55]) b.xline("chord", WORLD, p(offset, 1.88, top - .06), p(offset, 1.88, y(i + offset) + 1.05), .022);
  }
  for (const dy of [-.11, .59, 1.05]) {
    const path = Array.from({ length: steps * 4 + 1 }, (_, i) => at(i / 4, 1.88, y(i / 4) + dy));
    b.xpath(dy < 0 ? "chord" : "trim", WORLD, path, dy < 0 ? .089 : dy > 1 ? .047 : .024);
  }
  return [base(5, 5), cylinder("中心梯柱", 0, 3.52, 0, .38, 6.8), cylinder("中心柱脚法兰", 0, .25, 0, .71, .14), ...b.parts()];
}

export function liftHill() {
  const b = frame();
  const point = (x: number, i: number, offset = 0): Triple => [x, .8 + i * .15 + offset, -7 + i * 14 / 48];
  for (const side of sides) {
    b.xline("trim", WORLD, point(side, 0), point(side, 48), .095);
    b.xline("chord", WORLD, point(side, 0, -.34), point(side, 48, -.34), .126);
    for (let i = 0; i <= 48; i += 8) {
      const [x, , z] = point(side * 1.28, i);
      b.box("chord", x, .265, z, .55, .18, .55);
      b.xline("chord", WORLD, [x, .33, z], point(side, i, -.31), .12);
      if (i > 0) b.xline("web", WORLD, [-x, .33, z], point(side, i, -.31), .058);
      if (i >= 8) b.xline("web", WORLD, [x, .33, z], point(side, i - 8, -.31), .052);
    }
  }
  b.xline("rope", WORLD, point(0, 0, -.06), point(0, 48, -.06), .084);
  for (const x of [1.52, 2.41]) {
    for (const dy of [-.38, .37, .86]) b.xline(dy < 0 ? "chord" : "trim", WORLD, point(x, 0, dy), point(x, 48, dy), dy < 0 ? .085 : .035);
    for (let i = 0; i <= 48; i += 3) b.xline("rail", WORLD, point(x, i, -.37), point(x, i, .86), .029);
  }
  for (let i = 0; i <= 48; i++) {
    if (i % 2 === 0) b.box("web", ...point(.71, i, -.19), 3.58, .21, .16);
    b.box("rail", ...point(1.97, i, -.224), .94, .06, .307);
    b.box("chord", ...point(0, i, .006), .18, .095, .15);
  }
  return [base(9, 17), ...b.parts()];
}
