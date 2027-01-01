import { ImprovedNoise } from "three/addons/math/ImprovedNoise.js";
import { part, type ModelPart, type Triple } from "./assetModelParts";
import { shade, Soup } from "./masterArchitecture/chineseRoofKit";
import { mix, Rng, RuinBuilder } from "./masterArchitecture/ruinKit";

const sides = [-1, 1];
const tau = Math.PI * 2;
const metal = { metalness: 0.43, roughness: 0.48 };
const noise = new ImprovedNoise();

function radial(angle: number, radius: number, y: number): Triple {
  return [radius * Math.sin(angle), y, radius * Math.cos(angle)];
}

function turn(name: string, color: string, profile: [number, number][]) {
  return part(name, "lathe", color, [0, 0, 0], [1, 1, 1], [0, 0, 0], {
    ...metal, profile: profile.map(([x, y]) => ({ x, y })),
  });
}

function dome(b: RuinBuilder, color: string, rng: Rng) {
  b.add(
    turn("环形基座", shade(color, 0.72), [[0, 0], [5, 0], [5, 0.32], [4.65, 0.56], [4.65, 2.3], [4.94, 2.48], [4.94, 2.86], [4.5, 3.26], [0, 3.26]]),
    turn("穹顶天窗", color, [[0.98, 9.57], [0.98, 9.89], [0.8, 9.89], [0.8, 10], [0, 10]]),
  );
  b.group("glass", "穹顶镀膜", mix(color, "#42618a", 0.64), { roughness: 0.21, metalness: 0.58 })
    .group("pane", "穹顶反光格", mix(color, "#7696be", 0.63), { roughness: 0.25, metalness: 0.48 });
  const arc = (angle: number, row: number) => radial(angle, 4.23 * Math.cos(row * 0.153), 3.22 + 6.58 * Math.sin(row * 0.153));
  // 环向肋用回转轮廓，纵向肋用连续扫掠，避免把每格玻璃的四边重复序列化成独立方梁。
  for (let j = 0; j < 9; j++) {
    const [, y, r] = arc(0, j);
    const t = j === 1 ? 0.07 : 0.016;
    b.add(turn("穹顶环箍", j === 1 ? color : "#414c56", [[r - t, y - t], [r + t, y - t], [r + t, y + t], [r - t, y + t], [r - t, y - t]]));
  }
  for (let i = 0; i < 24; i++) {
    const a = i * tau / 24, next = (i + 1) * tau / 24;
    const wall = (key: string, r: number, y: number, w: number, h: number, d: number) =>
      b.boxYaw(key, ...radial(a + tau / 48, r, y), w, h, d, i * 15 + 7.5);
    wall("skin", 4.59, 1.35, 1.12, 1.83, 0.19);
    wall("dark", 4.7, 1.91, 1.12, 0.48, 0.09);
    wall("light", 4.75, 1.98, 0.56, 0.064, 0.032);
    wall("frame", 4.84, 2.5, 1.28, 0.16, 0.22);
    b.boxYaw("trim", ...radial(a, 4.68, 1.43), 0.15, 2.18, 0.38, i * 15);
    const path = Array.from({ length: 10 }, (_, j) => arc(a, j));
    b.sweep(i % 3 ? "frame" : "skin", path, path.map(() => i % 3 ? 0.019 : 0.087));
    for (let j = 0; j < 9; j++) {
      const p = arc(a, j), q = arc(next, j), r = arc(a, j + 1);
      b.quad(rng.chance(0.23) ? "pane" : "glass", p, q, arc(next, j + 1), r, p);
    }
  }
  b.box("frame", 0, 1.13, 4.7, 2.04, 2.26, 0.58);
  b.box("dark", 0, 0.95, 4.97, 1.65, 1.9, 0.06);
  b.box("light", 0, 2.05, 4.99, 1.39, 0.08, 0.02);
}

function tower(b: RuinBuilder, rng: Rng) {
  b.box("frame", 0, 0.18, 0, 10, 0.36, 10);
  b.box("trim", 0, 1.17, 0, 6.8, 1.84, 6.8);
  b.box("frame", 0, 5.1, 0, 4.28, 6.4, 4.28);
  b.box("dark", 0, 8.33, 0, 3.12, 0.62, 3.12);
  b.box("trim", 0, 8.7, 0, 3.41, 0.14, 3.41);
  for (const side of sides) {
    for (const dir of sides) {
      const x = side * 1.42, z = dir * 1.42, top = rng.range(7.1, 8.18);
      b.box("skin", x, (top + 2) / 2, z, 1.85, top - 2, 1.85);
      b.box("trim", x, top, z, 2.04, 0.14, 2.04);
      b.box("frame", x, top + 0.12, z, 1.3, 0.14, 1.4);
      b.beam("skin", [x, 0.48, dir * 4.25], [x, 2.4, dir * 2.54], 1.96, 1.05);
      b.beam("trim", [side * 4.25, 0.48, z], [side * 2.54, 2.4, z], 1.96, 1.05);
      for (let i = 0; i < 4; i++) {
        const y = 2.66 + i * 1.21;
        b.box("trim", x, y, dir * 2.35, 1.86, 0.038, 0.07);
        b.box("trim", side * 2.35, y, z, 0.07, 0.038, 1.86);
      }
      b.box("frame", x, 9, z, 0.085, 0.54, 0.085);
      b.sphere("red", [x, 9.28, z], 0.076);
    }
    for (let i = 0; i < 15; i++) {
      b.box("trim", 0, 2.27 + i * 0.39, side * 2.25, 1.03, 0.063, 0.13);
      b.box(i % 4 ? "dark" : "light", side * 2.18, 2.48 + i * 0.39, 0, 0.14, 0.1, 0.68);
    }
    const y = side > 0 ? 6.35 : 4.14;
    b.box("frame", side * 2.93, y, 0, 1.84, 0.14, 4.93);
    b.box("trim", side * 3.72, y + 0.34, 0, 0.067, 0.05, 4.93);
    for (let j = -2; j <= 2; j++) b.box("trim", side * 3.72, y + 0.18, j * 1.18, 0.067, 0.34, 0.067);
    b.box("frame", side * 3.45, y + 0.72, 1.8, 0.115, 1.43, 0.115);
    b.sphere("red", [side * 3.45, y + 1.44, 1.8], 0.091);
  }
  b.box("trim", 0, 8.97, 0, 1.16, 0.4, 1.16);
  b.box("frame", 0, 9.52, 0, 0.18, 0.96, 0.18);
  for (const y of [9.25, 9.59]) b.box("trim", 0, y, 0, 0.99, 0.062, 0.99);
}

function hangar(b: RuinBuilder) {
  // 门洞一直退到库内，侧拍时能看见洞口厚度、侧墙和室内纵深。
  b.box("dark", 0, 0.08, 0, 9.74, 0.16, 10);
  b.box("dark", 0, 4, -4.85, 9.74, 8, 0.3);
  b.box("frame", 0, 8.03, -0.17, 10, 0.65, 9.64);
  b.box("skin", 0, 8.41, -0.22, 9.78, 0.28, 9.46);
  b.box("skin", 0, 6.81, 4.09, 5.5, 1.83, 1.34);
  b.box("trim", 0, 6.05, 4.78, 4.18, 0.58, 0.44);
  b.box("light", 0, 5.84, 4.96, 2.79, 0.13, 0.08);
  for (const s of sides) {
    b.box("frame", s * 3.61, 3.92, -0.14, 2.45, 7.84, 9.41);
    b.box("skin", s * 3.74, 4.29, 4.44, 2.33, 6.93, 0.51);
    b.box("trim", s * 2.38, 2.52, 4.76, 0.38, 5.04, 0.48);
    b.beam("trim", [s * 2.39, 4.83, 4.76], [s * 1.83, 6.05, 4.76], 0.48, 0.49);
    b.box("light", s * 2.99, 3.36, 4.76, 0.077, 4.17, 0.21);
    b.box("paint", s * 1.82, 0.17, 0, 0.062, 0.03, 9.87);
    for (let i = 0; i < 7; i++) {
      const z = i * 1.32 - 4;
      b.box("skin", s * 4.88, 4.24, z, 0.24, 6.99, 1.26);
      b.box("trim", s * 2.32, 3.93, z, 0.16, 7.54, 0.17);
      b.box("light", s * 2.21, 4.33, z, 0.093, 0.93, 0.09);
      b.box("trim", s * 3.52, 7.18, z, 2.21, 0.51, 0.17);
    }
    for (const z of [-2.45, 1.7]) {
      b.box("frame", s * 2.39, 8.71, z, 2.53, 0.34, 2.31);
      b.box("trim", s * 2.39, 9.36, z, 2.18, 1, 2.11);
      for (let j = -4; j <= 4; j++) b.box("dark", s * 2.39, 9.93, z + j * 0.22, 1.88, 0.14, 0.13);
    }
  }
}

function road(b: RuinBuilder, count: number) {
  b.box("skin", 0, 3.9, 0, 10, 7.8, 10);
  for (const s of sides) {
    b.box("trim", 4.64 * s, 8.7, 0, 0.72, 1.8, 10);
    b.box("dark", 4.15 * s, 8, 0, 0.3, 0.4, 10);
    b.box("white", 3.83 * s, 8.29, 0, 0.11, 1, 10);
  }
  for (let i = 0; i < count; i++) {
    const z = (i + 0.5) * 10 / count - 5;
    b.box("paint", 0, 8.29, z, 0.14, 1, 3.8 / count);
    for (const s of sides) {
      b.box("frame", s * 4.64, 9.76, z, 0.72, 0.48, 0.14 / count);
      b.box("paint", s * 4.64, 9.75, z + 2 / count, 0.23, 0.49, 0.53 / count);
    }
  }
}

function orbit(b: RuinBuilder, color: string) {
  b.add(
    turn("外环舱", color, [[4.58, 4.74], [4.92, 4.74], [5, 4.94], [5, 5.18], [4.91, 5.26], [4.58, 5.26], [4.58, 4.74]]),
    turn("中转环", shade(color, 0.72), [[2.71, 4.91], [2.86, 4.91], [2.86, 5.09], [2.71, 5.09], [2.71, 4.91]]),
    turn("中轴舱", color, [[0, 0], [0.033, 0], [0.08, 1.51], [0.23, 1.51], [0.23, 3.84], [0.49, 4], [0.49, 4.56], [0.8, 4.7], [0.8, 5.3], [0.49, 5.44], [0.49, 6.1], [0.16, 6.39], [0.16, 8.54], [0.03, 8.63], [0.03, 10], [0, 10]]),
  );
  for (let i = 0; i < 24; i++) {
    const a = i * tau / 24;
    b.boxYaw("frame", ...radial(a, 4.78, 5), 0.14, 0.74, 0.44, i * 15);
    b.boxYaw("light", ...radial(a + tau / 48, 4.96, 5), 0.91, 0.08, 0.05, i * 15 + 7.5);
    if (i % 3) continue;
    b.boxYaw("trim", ...radial(a, 2.54, 5), 0.17, 0.28, 4.27, i * 15);
    for (const s of sides) {
      b.beam("frame", radial(a, 0.3, 5 + s), radial(a, 2.78, 5), 0.076);
      b.boxYaw("dark", ...radial(a + s * 0.097, 3.66, 5), 0.46, 0.079, 1.24, i * 15);
    }
    b.boxYaw("skin", ...radial(a, 4.36, 5), 0.45, 0.67, 0.74, i * 15);
  }
}

function ridge(color: string, rng: Rng, steep: boolean) {
  const layers = [new Soup(), new Soup(), new Soup()];
  const phase = rng.range(0, 128), lean = rng.range(-0.63, 0.63);
  // 地层共用倾角和断层相位，竖向褶皱叠加横向侵蚀，山脚逐渐转为碎岩。
  function crag(layer: number, x: number, z: number, w: number, h: number, d: number, cols: number, rows: number) {
    const soup = layers[layer]!;
    const start = soup.vertices.length;
    const twist = rng.range(-0.22, 0.22);
    for (let j = 0; j < rows; j++) {
      const t = j / (rows - 1);
      const taper = 1 - (steep ? 0.26 : 0.65) * t - 0.19 * t ** 8;
      for (let i = 0; i < cols; i++) {
        const a = tau * (i + rng.range(-0.27, 0.27)) / cols + t * twist;
        const u = Math.cos(a), v = Math.sin(a);
        const fold = noise.noise(x + u * 2.3, phase + t * 1.7, z + v * 2.3);
        const seam = Math.sin(phase + 2 * (x + u) + h * t * 3);
        const radius = taper * (1 + 0.39 * fold + 0.066 * seam + rng.range(-0.12, 0.12));
        const y = j === 0 ? 0 : h * (t + rng.range(-0.38, 0.38) / rows + 0.09 * fold * t);
        soup.vertex([x + u * radius * w + lean * t, y, z + v * radius * d + twist * t]);
      }
    }
    const top = soup.vertex([x + lean, h * 1.05, z + twist]);
    const base = soup.vertex([x, 0, z]);
    for (let i = 0; i < cols; i++) {
      const a = start + i, b = start + (i + 1) % cols;
      const hint: Triple = [Math.cos(tau * i / cols), 0, Math.sin(tau * i / cols)];
      for (let j = 0; j + 1 < rows; j++) {
        const k = j * cols;
        soup.quad(a + k, b + k, b + k + cols, a + k + cols, hint);
      }
      const last = (rows - 1) * cols;
      soup.tri(a + last, b + last, top, [0, 1, 0]);
      soup.tri(a, b, base, [0, -1, 0]);
    }
  }
  for (let i = -1; i <= 1; i++) crag(0, i * 2.66, rng.range(-0.57, 0.57), 2.38, rng.range(6.3, 9.6), 3.83, 32, 20);
  for (const s of sides) {
    for (let i = -1; i <= 1; i++) crag(1, i * 3 + rng.range(-0.6, 0.6), s * 2.6, 1.44, rng.range(2.4, 6.8), 1.68, 18, 11);
    for (let i = 0; i < 5; i++) crag(2, i * 2 - 4, s * rng.range(3.6, 4.42), rng.range(0.44, 1.11), rng.range(0.42, 1.86), 0.75, 12, 7);
  }
  const vertices = layers.flatMap(layer => layer.vertices);
  for (const axis of ["x", "y", "z"] as const) {
    const values = vertices.map(p => p[axis]);
    const min = Math.min(...values), range = Math.max(...values) - min;
    for (const p of vertices) p[axis] = Math.round((p[axis] - min) * 10000 / range) / 1000 - (axis === "y" ? 0 : 5);
  }
  return layers.map((layer, index) => layer.toPart(["层岩", "断崖", "碎岩"][index]!, shade(color, [1, 0.84, 1.11][index]!), { roughness: 0.97 })!);
}

function planet(w: number, h: number, d: number, color: string): ModelPart[] {
  // sphere 的单位半径为 0.5，最外层大气决定整个物件的直径及底高。
  const center: Triple = [0, h / 2, 0];
  return [
    part("行星表面", "sphere", mix(color, "#234774", 0.74), center, [w * 0.986, h * 0.986, d * 0.986]),
    part("大气辉光", "sphere", "#6fbfff", center, [w, h, d], undefined, { opacity: 0.55, emissive: "#6bbcff" }),
  ];
}

// 所有构件在局部十单位空间中合并，再统一按米缩放，支持超出单个顶点坐标范围的大景。
export function landmarkParts(kind: "dome" | "tower" | "hangar" | "road" | "ridge" | "orbit" | "planet", w: number, h: number, d: number, color: string, seed: number): ModelPart[] {
  const rng = new Rng(seed);
  const b = new RuinBuilder();
  b.group("skin", "外板", color, kind === "road" ? { roughness: 0.91 } : metal)
    .group("trim", "灰钢", mix(color, "#818b95", 0.69), metal)
    .group("frame", "承力框架", "#414c56", metal)
    .group("dark", "暗槽", "#202831")
    .group("paint", "标线", "#dbab4c")
    .group("white", "白漆", "#dcdcd4")
    .group("light", "导光条", "#dfeffe", { emissive: "#cce6ff", emissiveIntensity: 1.61 })
    .group("red", "航标灯", "#ff675d", { emissive: "#ff281a", emissiveIntensity: 3.2 });
  switch (kind) {
    case "dome": dome(b, color, rng); break;
    case "tower": tower(b, rng); break;
    case "hangar": hangar(b); break;
    case "road": road(b, Math.max(1, Math.min(48, Math.round(d / w * 1.3)))); break;
    case "ridge": b.add(...ridge(color, rng, h > d)); break;
    case "orbit": orbit(b, color); break;
    case "planet": return planet(w, h, d, color);
  }
  return b.parts().map(item => ({ ...item, scale: { x: w / 10, y: h / 10, z: d / 10 } }));
}
