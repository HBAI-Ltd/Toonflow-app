import { asset, beam, part, ring, type ModelPart, type Triple } from "./assetModelParts";
import type { SceneAsset } from "./sceneDocument";
import type { SetTemplate } from "./setTemplates";

export const groveFloor = 1.9;
export const pitX = 10.4, pathZ = 6;
export const climbingTrees: Triple[] = [[7.1, 0, 3.4], [10.4, 0, 3], [13.4, 0, 5.6]];

// 林间留两条相交的空带，既能贴地跟拍，也给岔路处的横摇留视线。
const greens = ["#345c43", "#598141", "#849641", "#aec054"];
const browns = ["#58422f", "#775436", "#493929"];
function treeRow(near: boolean) {
  const parts: ModelPart[] = [];
  const count = near ? 7 : 11;
  for (let i = 0; i < count; i++) {
    const x = (i - (count - 1) / 2) * (near ? 2.15 : 3.14);
    const z = 0.84 * Math.sin(i * 5), h = (near ? 4 : 6) + 1.92 * (1 + Math.cos(i * 8));
    const r = (near ? 0.24 : 0.38) + (i % 3) * 0.11;
    const bark = browns[i % 3]!;
    parts.push(part("山松", "cylinder", bark, [x, h / 2, z], [r, h, r]));
    parts.push(part("松根", "cone", bark, [x, 0.65, z], [r * 1.82, 1.3, r * 1.82]));
    for (const side of [-1, 1]) {
      parts.push(beam("侧枝", bark, [x, h * 0.51, z], [x + side * 1.3, h * 0.72, z + side * 0.3], r * 0.36));
      parts.push(part("低枝叶", "sphere", greens[i % 2]!, [x + side * 1.34, h * 0.72 + side * 0.15, z + side * 0.3], [3.55, 1.94, 2.69]));
    }
    parts.push(part("树冠", "sphere", greens[i % 3 + 1]!, [x, h, z], [4.5, 3.64, 4.06]));
    parts.push(part("灌丛", "sphere", greens[i % 3]!, [x - 0.51, 0.25, z - 0.1], [2.56, 1.4, 1.95]));
    parts.push(part("石坡", "sphere", near ? "#6d7546" : "#45613c", [x, 0.03, z + 0.81], [4.27, near ? 0.71 : 3, 3.6]));
  }
  return asset(near ? "woodlandCopse" : "woodlandBackdrop", near ? "近林" : "远林", "中式", "自然", parts);
}

const backdrop = treeRow(false), copse = treeRow(true);
const oldTree = asset("woodlandOak", "横枝老树", "中式", "自然", [
  part("主干", "cylinder", "#735538", [0, 3.2, 0], [0.78, 6.4, 0.78]),
  part("根颈", "cone", "#62462d", [0, 1.15, 0], [1.27, 2.3, 1.27]),
  ...Array.from({ length: 7 }, (_, i) => beam("树根", "#735538", [0, 0.55, 0], [Math.sin(i * 0.9), 0.075, Math.cos(i * 0.9)], 0.16)),
  ...[-1, 1].flatMap(side => [
    beam("横枝", "#704f32", [0, 1.93, 0], [0.38 * side, 2.12, 1.16], 0.24),
    beam("分枝", "#674833", [0, 3.3, 0], [side * 1.4, 4.84, 0], 0.32),
    part("青叶", "sphere", "#648542", [side * 1.4, 5.4, 0], [3.36, 2.3, 3.4]),
  ]),
  part("树梢", "sphere", "#86a548", [0, 6.56, 0], [4.4, 3.5, 4.25]),
]);

// 抬高林床，在路面留出真实下穿的空间。布景共用中心，不能把偏在路旁的部件重新居中。
const floorParts: ModelPart[] = [];
function ground(x: number, z: number, w: number, d: number) {
  floorParts.push(part("土层", "box", "#855e43", [x, 0.92, z], [w, 1.84, d]));
  floorParts.push(part("苔地", "box", "#859648", [x, 1.87, z], [w, 0.06, d]));
}
ground(-6, 0, 30, 40);
ground(16.4, 0, 9.2, 40);
ground(pitX, -7.7, 2.8, 24.6);
ground(pitX, 13.7, 2.8, 12.6);
floorParts.push(part("坑底", "box", "#46352e", [pitX, 0.05, pathZ], [2.8, 0.1, 2.8]));
floorParts.push(part("林道", "box", "#bb955e", [-7, groveFloor, 0], [3.4, 0.014, 31]));
floorParts.push(part("东岔路", "box", "#bb955e", [1.45, groveFloor, pathZ], [15.1, 0.017, 2.8]));
floorParts.push(part("山径", "box", "#bb955e", [14.4, groveFloor, pathZ], [5.2, 0.016, 2.8]));
for (let i = 0; i < 54; i++) {
  const east = i >= 30, side = i % 2 ? 1 : -1;
  const x = east ? -4.6 + (i - 30) * 0.55 : -7 + side * 1.55;
  const z = east ? pathZ + side * 1.36 : i - 15;
  floorParts.push(part("路肩", "cylinder", "#bb955e", [x, groveFloor, z], [1.25 + 0.2 * Math.cos(i), 0.012, 1.4]));
  if (i % 2) floorParts.push(part("石砾", "sphere", i % 3 ? "#a67e4c" : "#c5ab7d", [x - 0.7 * Math.sin(i), groveFloor, z + Math.cos(i)], [0.27, 0.09, 0.18]));
}
const glade = asset("woodlandFork", "林中岔道", "中式", "自然", floorParts);

// 每种草色在一块网格里画成簇的叶片，避免每根草单独提交绘制。
function grasses() {
  const parts: ModelPart[] = [];
  for (const [index, color] of ["#788936", "#95b044", "#c4cc55"].entries()) {
    const vertices: NonNullable<ModelPart["vertices"]> = [], indices: number[] = [];
    for (let i = 0; i < 48; i++) {
      const cx = (i % 8 - 3.5) * 0.51 + 0.16 * Math.cos(i * 13 + index);
      const cz = (Math.floor(i / 8) - 2.5) * 0.26 + 0.13 * Math.sin(i * 7 + index);
      for (let n = 0; n < 3; n++) {
        const a = i * 4 + n * 2.1 + index, x = Math.cos(a), z = Math.sin(a), start = vertices.length;
        vertices.push({ x: cx + z * 0.038, y: 0, z: cz - x * 0.038 }, { x: cx - z * 0.038, y: 0, z: cz + x * 0.038 }, { x: cx + x * 0.18, y: 0.23 + 0.12 * Math.cos(i + index), z: cz + z * 0.18 });
        indices.push(start, start + 1, start + 2);
      }
    }
    parts.push(part("野草", "mesh", color, [0, 0, 0], [1, 1, 1], [0, 0, 0], { vertices, indices }));
  }
  for (let i = 0; i < 9; i++) parts.push(part("山花", "sphere", i % 2 ? "#ffe8a6" : "#ffc750", [Math.sin(i * 8) * 1.7, 0.258, Math.sin(i) * 0.5], [0.087, 0.063, 0.09]));
  return asset("woodlandGrass", "林间野草", "中式", "自然", parts);
}
const grass = grasses();

export const groveSet: SetTemplate = {
  id: "woodland", name: "山林", genre: "古装", half: [21, 20],
  view: { position: { x: -14, y: 8, z: 14 }, target: { x: 0, y: 2.6, z: 0 }, fov: 46 },
  async build(run) {
    const place = (model: SceneAsset, x: number, y: number, z: number, yaw = 0) => run("addAsset", {
      assetId: model.id, position: { x, y, z }, rotation: { x: 0, y: yaw, z: 0 }, gravityEnabled: false,
    });
    await place(glade, 0, 0, 0);
    for (const sign of [-1, 1]) {
      await place(backdrop, 0, groveFloor - 1.46, 16.8 * sign, sign > 0 ? 180 : 0);
      await place(backdrop, 17.8 * sign, groveFloor - 1.46, 0, 90 * sign);
      await place(copse, -12.5, groveFloor - 0.43, sign * 7.5, -90);
      await place(copse, sign * 7.6, groveFloor - 0.43, 11.7);
      for (let z = -10; z <= 8; z += 4) {
        if (z > 3 && sign > 0) continue;
        await place(grass, -7 + 2.5 * sign, groveFloor, z, 90);
      }
      for (let x = -2; x <= 10; x += 4) await place(grass, x, groveFloor, pathZ + 2.4 * sign);
    }
    await place(copse, -1.6, groveFloor - 0.43, -6.3, 90);
    await place(copse, 8.3, groveFloor - 0.43, -0.4);
    for (const [x, , z] of climbingTrees) await place(oldTree, x, groveFloor, z);
  },
};

export const rabbitHole = asset("woodlandBurrow", "兔洞", "中式", "自然", [
  part("土丘", "sphere", "#856137", [0, 0.08, 0], [1.65, 1.17, 1.41]),
  part("洞口", "sphere", "#231a14", [0, 0.14, 0.52], [0.62, 0.69, 0.37]),
  ...[-1, 1].flatMap(side => [
    part("新苔", "sphere", "#829632", [side * 0.48, 0.54, -0.08], [0.83, 0.35, 0.83]),
    part("碎石", "sphere", "#8b7b63", [side * 0.46, 0.045, 0.62], [0.32, 0.23, 0.31]),
  ]),
]);

export const wildRabbit = asset("woodlandRabbit", "野兔", "中式", "自然", [
  part("兔身", "sphere", "#34313b", [0, 0.19, -0.03], [0.31, 0.32, 0.43]),
  part("兔头", "sphere", "#34313b", [0, 0.32, 0.17], [0.26, 0.25, 0.24]),
  part("鼻尖", "sphere", "#d88779", [0, 0.30, 0.299], [0.044, 0.032, 0.04]),
  part("短尾", "sphere", "#c9bbb3", [0, 0.235, -0.245], [0.12, 0.14, 0.12]),
  ...[-1, 1].flatMap(side => [
    part("长耳", "sphere", "#302a32", [side * 0.073, 0.501, 0.12], [0.077, 0.32, 0.073], [-29, 0, -side * 11]),
    part("耳廓", "sphere", "#c27d79", [side * 0.073, 0.51, 0.143], [0.047, 0.246, 0.043], [-29, 0, -side * 11]),
    part("眼睛", "sphere", "#141119", [side * 0.091, 0.347, 0.246], [0.053, 0.06, 0.051]),
    part("眼神光", "sphere", "#fff7e7", [side * 0.096, 0.355, 0.267], [0.018, 0.018, 0.018]),
    part("后腿", "sphere", "#48424e", [side * 0.117, 0.13, -0.109], [0.125, 0.24, 0.23]),
    part("前爪", "sphere", "#393541", [side * 0.071, 0.063, 0.135], [0.079, 0.13, 0.17]),
  ]),
], { itemType: "动物" });

export const basket = asset("woodlandBasket", "竹筐", "中式", "道具", [
  part("竹编", "lathe", "#c98c42", [0, 0, 0], [1, 1, 1], [0, 0, 0], { profile: [{ x: 0.47, y: 0 }, { x: 0.38, y: 0.42 }, { x: 0, y: 0.42 }] }),
  ...Array.from({ length: 22 }, (_, i) => {
    const a = i * Math.PI / 11, x = Math.cos(a), z = Math.sin(a);
    return beam("竹篾", i % 2 ? "#edbf74" : "#d69b44", [x * 0.48, 0.018, z * 0.48], [x * 0.39, 0.42, z * 0.39], 0.03);
  }),
  ...Array.from({ length: 9 }, (_, i) => ring("筐沿", i === 0 || i === 8 ? "#844a24" : "#a86b2d", 0.5 - 0.011 * i, 0.026, 0.021 + 0.048 * i, 0.03)),
]);
export const carrot = asset("woodlandCarrot", "胡萝卜", "中式", "道具", [
  part("胡萝卜", "cone", "#fc681e", [0, 0.07, 0], [0.14, 0.33, 0.14], [90, 0, 0]),
  part("根茎", "sphere", "#f98526", [0, 0.07, -0.14], [0.14, 0.14, 0.14]),
  ...[-1, 0, 1].map(i => part("叶", "sphere", "#64972b", [i * 0.035, 0.09, -0.24], [0.039, 0.16, 0.036], [-77, 28 * i, 0])),
], { itemType: "食品" });
export const support = asset("woodlandTwig", "竹枝", "中式", "道具", [part("细竹", "cylinder", "#8b733b", [0, 0.29, 0], [0.035, 0.58, 0.035])]);
export const rock = asset("woodlandRock", "山石", "中式", "自然", [
  part("岩石", "sphere", "#6e6960", [0, 0.1, 0], [0.39, 0.2, 0.28]),
  part("岩面", "sphere", "#948676", [0.05, 0.14, -0.03], [0.25, 0.19, 0.19], [0, 14, -12]),
]);
export const scrub = asset("woodlandHedge", "灌木丛", "中式", "自然", Array.from({ length: 11 }, (_, i) =>
  part("绿叶", "sphere", greens[i % 3]!, [0.85 * Math.sin(i * 9), 0.15 + 0.22 * Math.cos(i * 7), Math.sin(i * 2) * 0.31], [0.96, 0.87, 0.96])));
export const branchMat = asset("woodlandBrushwood", "枯枝", "中式", "自然", Array.from({ length: 14 }, (_, i) =>
  beam("枯枝", i % 2 ? "#775136" : "#a17846", [-1.5, 0.075, i * 0.2 - 1.34], [1.5, 0.084, i * 0.2 - 1.25], 0.083, 0.176)));

const coat = "#654437", dark = "#402e2a";
export const boar = asset("woodlandBoar", "成年野猪", "中式", "自然", [
  part("躯干", "sphere", coat, [0, 0.39, -0.085], [0.83, 0.79, 1.59]),
  part("肩胛", "sphere", "#55362e", [0, 0.44, 0.255], [0.95, 0.88, 0.91]),
  part("前额", "sphere", coat, [0, 0.395, 0.646], [0.69, 0.58, 0.68]),
  part("鼻梁", "sphere", "#785040", [0, 0.284, 0.914], [0.445, 0.387, 0.63], [18, 0, 0]),
  part("鼻头", "sphere", "#b0785a", [0, 0.2, 1.17], [0.363, 0.256, 0.147], [12, 0, 0]),
  part("下颌", "sphere", dark, [0, 0.15, 0.85], [0.435, 0.165, 0.57], [13, 0, 0]),
  part("猪尾", "tube", dark, [0, 0, 0], [1, 1, 1], [0, 0, 0], { radius: 0.026, path: [{ x: 0, y: 0.46, z: -0.81 }, { x: 0, y: 0.41, z: -1.01 }, { x: 0.026, y: 0.55, z: -1 }, { x: 0.09, y: 0.33, z: -1.125 }] }),
  ...Array.from({ length: 12 }, (_, i) => part("背鬃", "cone", dark, [0, 0.66 + 0.199 * Math.sin(i * 0.25), 0.56 - i * 0.094], [0.24, 0.265, 0.19], [-37, 0, 0])),
  ...[-1, 1].flatMap(side => [
    part("立耳", "cone", dark, [side * 0.251, 0.68, 0.544], [0.25, 0.39, 0.14], [-22, 0, -36 * side]),
    part("耳廓", "cone", "#ab6950", [side * 0.27, 0.695, 0.585], [0.154, 0.254, 0.096], [-22, 0, -36 * side]),
    part("眉峰", "sphere", dark, [side * 0.236, 0.514, 0.838], [0.21, 0.1, 0.16], [0, 0, side * 24]),
    part("兽眼", "sphere", "#f5b34a", [side * 0.228, 0.468, 0.881], [0.105, 0.094, 0.081]),
    part("瞳仁", "sphere", "#1c1713", [side * 0.246, 0.469, 0.902], [0.067, 0.073, 0.062]),
    part("鼻孔", "sphere", dark, [side * 0.068, 0.202, 1.233], [0.055, 0.09, 0.02]),
    part("獠牙", "cone", "#f8e5ba", [side * 0.323, 0.263, 1.023], [0.116, 0.437, 0.129], [5, 0, -34 * side]),
    part("牙根", "sphere", "#e7cea0", [side * 0.212, 0.11, 1.004], [0.156, 0.129, 0.14]),
  ]),
], { itemType: "动物" });

export const hooves = [-1, 1].map(side => asset(side < 0 ? "woodlandLegsLeft" : "woodlandLegsRight", "野猪前后腿", "中式", "自然",
  [-1, 1].flatMap(end => [
    part("大腿", "sphere", coat, [0.229 * end * side, 0.373, 0.454 * end], [0.272, 0.448, 0.298]),
    part("小腿", "cylinder", dark, [0.229 * end * side, 0.187, 0.454 * end], [0.127, 0.3, 0.128]),
    part("蹄", "sphere", "#2b211e", [0.229 * end * side, 0.072, 0.454 * end + 0.018], [0.167, 0.144, 0.192]),
  ])));

export const groveAssets = [glade, backdrop, copse, oldTree, grass, rabbitHole, wildRabbit, basket, carrot, support, rock, scrub, branchMat, boar, ...hooves];
