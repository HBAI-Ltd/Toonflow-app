import { asset, part, pitchedRoof, ring, type ModelPart, type Triple } from "./assetModelParts";
import { mannequinColors, type SceneAsset } from "./sceneDocument";

// 河岸、田垄和远山共用溪心坐标。保留模型原点，避免按各自包围盒居中时错开。
function scenery(id: string, name: string, parts: ModelPart[]) {
  const model = asset(id, "布景·" + name, "中式", "自然", parts);
  model.contentTransform = { offset: { x: 0, y: 0, z: 0 }, scale: 1 };
  return model;
}

const riverX = (z: number) => 0.8 * Math.sin(z * 0.58) * Math.min(1, z * z / 10);
const riverWidth = (z: number) => 1.44 + 0.24 * Math.cos(z * 0.92);
const green = ["#477953", "#63994f", "#91af4b", "#a8bf56"];
const stones = ["#9eab98", "#887c68", "#789491", "#c4b38c", "#8f9884"];

function banks() {
  const parts = [
    part("溪底", "box", "#629a93", [0, 0.02, -4.5], [35, 0.04, 21]),
    part("浅水", "box", "#57c8d7", [0, 0.115, -4.5], [5.4, 0.12, 20.9], [0, 0, 0], { opacity: 0.36, roughness: 0.18, emissive: "#55adae", emissiveIntensity: 0.22 }),
  ];
  for (const side of [-1, 1]) {
    const vertices = [], indices = [];
    for (let i = 0; i <= 42; i++) {
      const z = i * 0.5 - 15;
      const x = riverX(z) + side * riverWidth(z);
      vertices.push({ x: x - side * 0.26, y: 0.04, z }, { x, y: 0.245, z }, { x: x + side * 0.3, y: 0.32, z }, { x: side * 17.5, y: 0.32, z });
      if (i) for (let j = 0; j < 3; j++) {
        const k = (i - 1) * 4 + j;
        indices.push(k, k + 4, k + 1, k + 1, k + 4, k + 5);
      }
    }
    if (side < 0) indices.reverse();
    parts.push(part("溪岸", "mesh", "#83a24d", [0, 0, 0], [1, 1, 1], [0, 0, 0], { vertices, indices }));
    for (let i = 0; i < 23; i++) {
      const z = 2.9 - i * 0.57;
      const x = riverX(z) + side * (riverWidth(z) - 0.24);
      const size = 0.31 + 0.15 * Math.sin(i * 2.4 + side);
      // 素材按最低点落地，岸边物件不能低于河床，否则浅水和石子会整体抬高。
      parts.push(part("溪石", "sphere", stones[i % 5]!, [x, 0.19, z], [size * 1.25, size * 0.74, size * 1.6], [0, 7 * i, 0]));
      parts.push(part("草丛", "sphere", green[i % 4]!, [x + side * 0.64, 0.03 + size * 0.8, z], [size * 1.67, size * 1.6, size * 2.8]));
    }
  }
  return scenery("streamWater", "浅水溪岸", parts);
}

function fields() {
  const parts: ModelPart[] = [];
  for (const side of [-1, 1]) {
    for (let i = 0; i < 9; i++) {
      const z = 3.1 - i * 1.55;
      const wheat = (i + side) % 4 < 2;
      const color = wheat ? "#edc052" : "#75a031";
      parts.push(part("田埂", "box", "#b99c63", [side * 8.6, 0.03, z], [12.2, 0.06, 1.55]));
      parts.push(part(wheat ? "麦田" : "菜畦", "box", color, [side * 8.65, 0.12, z], [11.7, 0.15, 1.34]));
      for (let j = 0; j < 3; j++) {
        parts.push(part("垄", "sphere", wheat ? "#f0ce69" : green[j + 1]!, [side * 8.65, 0.19, z + (j - 1) * 0.4], [11.76, 0.23, 0.4]));
      }
    }
  }
  return scenery("streamCrops", "阡陌麦田", parts);
}

function hills() {
  const parts: ModelPart[] = [];
  for (const [tier, color] of ["#789fad", "#608e81", "#628459"].entries()) {
    const vertices = [], indices = [];
    for (let i = 0; i <= 56; i++) {
      const x = (i - 28) * 0.625;
      const z = -17.5 + tier * 1.4;
      const y = (5.5 - 1.58 * tier) * (1 + 0.19 * Math.sin(x * 0.68 + tier * 3) + 0.07 * Math.cos(1.6 * x) + 0.23 * Math.sin(0.42 * x + tier));
      vertices.push({ x, y: 0, z: z + 3.3 }, { x, y: y * 0.6, z: z + 1.65 + 0.19 * Math.cos(i) }, { x, y, z });
      if (i) for (let j = 0; j < 2; j++) {
        const k = (i - 1) * 3 + j;
        indices.push(k, k + 3, k + 1, k + 1, k + 3, k + 4);
      }
    }
    parts.push(part("山脊", "mesh", color, [0, 0, 0], [1, 1, 1], [0, 0, 0], { vertices, indices, emissive: color, emissiveIntensity: 0.24 - tier * 0.1 }));
  }
  for (const [i, x] of [-12, -8, -4.6, -1.8, 2.2, 5.1, 9.2, 12.4].entries()) {
    const z = -10.6 + Math.sin(i * 2.39) * 1.45;
    const y = 1.35 + (i % 3) * 0.24;
    const roof = pitchedRoof("青瓦", "#3a5455", 3.15, 2.29, y, true);
    roof.position = { x, y, z };
    parts.push(part("粉墙", "box", "#f2deb2", [x, y / 2, z], [2.68, y, 1.9]), roof);
    parts.push(part("柴门", "box", "#614634", [x, 0.58, z + 0.965], [0.57, 1.16, 0.08]));
    for (const s of [-1, 1]) {
      parts.push(part("窗棂", "box", "#46514b", [x + s * 0.82, 0.88, z + 0.98], [0.55, 0.46, 0.04]));
      parts.push(part("梁柱", "box", "#976842", [x + s * 1.27, y / 2, z + 0.975], [0.09, y, 0.1]));
    }
  }
  return scenery("streamHamlet", "山村远景", parts);
}

function grove() {
  const parts: ModelPart[] = [];
  for (const [i, [x, z, h]] of ([[3.7, -2.9, 2.85], [-4.6, -4, 2.5], [7.7, -6.8, 2.65], [-7.3, -7.6, 3.1], [-2.6, -8.6, 1.76], [2.14, -8, 1.96], [10, -3, 2], [-10, -2.1, 3.2], [-0.4, -12, 3.1], [5.5, -12.5, 3.34]] as Triple[]).entries()) {
    parts.push(part("树干", "cylinder", "#6c5336", [x, h / 2, z], [h * 0.081, h, h * 0.081], [0, 0, 3]));
    for (let j = 0; j < 6; j++) {
      const a = j * 1.24 + i;
      const width = h * (0.58 + 0.14 * Math.sin(i + j));
      parts.push(part("枝叶", "sphere", green[j < 5 ? (j + i) % 3 : 2]!, [x + (j < 5 ? 0.3 * h * Math.sin(a) : 0), h * (j < 5 ? 0.89 + 0.13 * Math.cos(a) : 1.14), z + h * 0.24 * Math.cos(a)], [width * 1.38, width * 0.83, width]));
    }
  }
  return scenery("streamGrove", "田边疏林", parts);
}

function bed() {
  const parts: ModelPart[] = [];
  for (let i = 0; i < 105; i++) {
    const x = Math.sin(i * 6.14) * 1.3, z = (i * 0.618 % 1) * 3.6 - 2.2;
    const size = 0.047 + (i % 7) * 0.016;
    parts.push(part("鹅卵石", "sphere", stones[i % 5]!, [x, 0.03, z], [size * 1.52, size * 0.65, size], [6, 13 * i, 11]));
  }
  return scenery("streamPebbles", "溪底卵石", parts);
}

export const landscape: [SceneAsset, number][] = [[banks(), 0], [fields(), 0.32], [hills(), 0.3], [grove(), 0.32], [bed(), 0.032]];

const sparkling = { roughness: 0.22, emissive: "#b8f4ef", emissiveIntensity: 0.52 };
export const sunGlints = scenery("streamGlints", "水面碎光", Array.from({ length: 68 }, (_, i) => {
  const z = i < 26 ? 1.3 - 0.12 * i : (i % 6) * 0.26 - 2.76 - (i % 7) * 0.65;
  return part("碎光", "sphere", "#eafffa", [riverX(z) + Math.cos(i * 1.485) * 1.06, 0, z], [0.05 + (i % 4) * 0.06, 0.006, 0.009 + (i % 3) * 0.007], [0, (i % 7) - 3, 0], sparkling);
}));

export const trout = asset("streamTrout", "金鳍小鱼", "中式", "自然", [
  part("鱼身", "sphere", "#ef892c", [0, 0.036, 0], [0.188, 0.066, 0.055], [0, 0, 0], { roughness: 0.26, metalness: 0.25 }),
  part("鱼腹", "sphere", "#ffe79a", [0.012, 0.024, 0], [0.154, 0.042, 0.055]),
  part("背鳍", "sphere", "#d9521d", [-0.01, 0.065, 0], [0.06, 0.034, 0.011], [0, 0, -12]),
  ...[-1, 1].flatMap(s => [
    part("尾鳍", "sphere", "#dd5c20", [-0.102, 0.037 + s * 0.013, 0], [0.072, 0.023, 0.012], [0, 0, -s * 32]),
    part("胸鳍", "sphere", "#e56823", [0.01, 0.037, s * 0.028], [0.067, 0.011, 0.017], [0, 17 * s, 0]),
    part("眼睛", "sphere", "#272d36", [0.062, 0.045, s * 0.021], [0.014, 0.014, 0.01]),
  ]),
]);

export const ripples = asset("streamRings", "涟漪", "中式", "自然", [0.16, 0.25, 0.33].map(radius =>
  ring("水纹", "#b8eee9", radius, 0.006, 0, 0.002, { opacity: 0.6, ...sparkling })));
export const spray = asset("streamSpray", "水花", "中式", "自然", Array.from({ length: 42 }, (_, i) => {
  const a = 2.4 * i, r = 0.08 + 0.31 * (i % 5) / 4, d = 0.011 + (i % 4) * 0.004;
  return part("水珠", "sphere", "#89dbe8", [Math.sin(a) * r, (1.18 - r) * (0.1 + i % 7 * 0.08), Math.cos(a) * r], [d, d * 1.9, d], [21 * Math.cos(a), 0, -27 * Math.sin(a)], { opacity: 0.79, ...sparkling });
}));

// 主观插镜以掌心为原点，前臂朝镜头后方延伸，避免低头时看到角色头部内壁。
function hand(side: number) {
  const { shell, joint } = mannequinColors;
  const parts = [
    part("手心", "sphere", shell, [0, 0.035, 0], [0.096, 0.039, 0.128], [0, 0, side * 17]),
    part("拇指", "sphere", shell, [side * 0.045, 0.065, -0.021], [0.025, 0.024, 0.088], [20, -13 * side, side * 9]),
    part("腕关节", "sphere", joint, [side * 0.023, 0.04, 0.078], [0.065, 0.06, 0.067]),
    part("前臂", "cylinder", shell, [0.114 * side, 0.049, 0.346], [0.088, 0.544, 0.092], [90, 0, -20 * side]),
    part("腕端", "sphere", shell, [0.034 * side, 0.049, 0.104], [0.089, 0.086, 0.074]),
  ];
  for (let i = 0; i < 4; i++) {
    const x = side * (0.03 - 0.019 * i);
    const length = 0.078 - 0.009 * Math.abs(1 - i);
    parts.push(part("手指", "sphere", shell, [x, 0.05 + x * side * 0.36, -0.068], [0.021, 0.021, length], [31, -4 * side, 0]));
    parts.push(part("指尖", "sphere", shell, [x, 0.072 + x * side * 0.36, -0.052 - length / 2], [0.018, 0.019, 0.035], [60, 0, 0]));
  }
  const model = asset(side < 0 ? "streamHandLeft" : "streamHandRight", side < 0 ? "捧水左手" : "捧水右手", "中式", "道具", parts);
  model.contentTransform = { offset: { x: 0, y: 0, z: 0 }, scale: 1 };
  return model;
}

export const hands = [hand(-1), hand(1)];
