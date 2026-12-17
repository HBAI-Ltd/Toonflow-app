import { markMessages } from "@toonflow/i18n/vue";
import { asset, beam, part, ring, type ModelPart, type Triple } from "./assetModelParts";
import type { SetTemplate } from "./setTemplates";

const oak = "#935333", dark = "#502e24", amber = "#d6a358", paper = "#e3c69a", blue = "#376064";
const wood = (name: string, pos: Triple, size: Triple, tint = dark) => part(name, "box", tint, pos, size);

// 第四面敞开供摄影机退行，灶间的门洞有实留的纵深。
function hall() {
  const parts = [
    wood("地板", [0, -0.025, 0], [9, 0.06, 9], "#805b42"),
    wood("后墙", [-1.03, 1.6, -3.08], [6.7, 3.2, 0.14], paper),
    wood("门楣", [3, 2.7, -3.08], [1.4, 1, 0.14], paper),
    wood("灶间墙", [3.5, 1.6, -4.35], [1.9, 3.2, 0.12], "#995d3e"),
    wood("当心间横梁", [0, 2.62, -2.94], [8.65, 0.19, 0.16]),
    wood("下槛", [-1, 0.17, -2.96], [6.62, 0.34, 0.095], "#74402b"),
    wood("木腰线", [-1, 0.39, -2.96], [6.62, 0.04, 0.11]),
    wood("门头", [3.25, 2.23, -2.95], [2, 0.13, 0.16]),
    wood("门板", [3.94, 1.08, -3.05], [0.8, 2.16, 0.12], oak),
  ];
  for (let i = -10; i <= 10; i++) parts.push(wood("地板接缝", [i * 0.42, 0.007, 0], [0.009, 0.005, 8.98]));
  for (const x of [-4.32, 4.32]) {
    parts.push(wood("边墙", [x, 1.6, 0], [0.14, 3.2, 6.24], paper),
      wood("护墙", [x * 0.976, 0.2, 0], [0.09, 0.4, 6.15], oak));
    for (const z of [-1.12, 1.08, 3]) parts.push(wood("边柱", [x * 0.964, 1.58, z], [0.16, 3.16, 0.16]));
  }
  for (const x of [-4.17, -2.98, -1.25, 0.86, 2.32, 3.56, 4.17]) {
    parts.push(wood("梁柱", [x, 1.55, -2.94], [0.12, 3.1, 0.15]), wood("柱础", [x, 0.14, -2.94], [0.21, 0.28, 0.24], "#5d5350"));
  }
  for (const z of [-2.1, -0.3, 1.5, 3]) parts.push(wood("穿梁", [0, 3.03, z], [8.55, 0.2, 0.2]));
  return asset("villageHall", "农舍梁架内景", "中式", "建筑", parts);
}

function casement() {
  const parts = [part("透月窗纸", "box", "#8999b0", [0, 0.66, 0], [1.36, 1.3, 0.024], undefined, { emissive: "#65a7db", emissiveIntensity: 0.52 })];
  for (let i = -4; i <= 4; i++) parts.push(wood("直棂", [i * 0.17, 0.66, 0.015], [i % 4 ? 0.022 : 0.068, 1.3, 0.064]));
  for (const y of [0.04, 0.21, 0.3, 0.67, 1.02, 1.11, 1.28]) parts.push(wood("窗扇", [0, y, 0.02], [1.41, y === 0.04 || y === 1.28 ? 0.08 : 0.03, 0.068]));
  parts.push(wood("窗台", [0, 0.04, 0.05], [1.5, 0.08, 0.19], oak));
  return asset("moonCasement", "月下格扇窗", "中式", "建筑", parts);
}

const lantern = asset("reedLantern", "篾编吊灯", "中式", "道具", [
  part("灯焰", "cylinder", "#ffbc53", [0, 0.27, 0], [0.32, 0.39, 0.32], undefined, { emissive: "#ffad54", emissiveIntensity: 2.9 }),
  ...[0.08, 0.46].map(y => part("木框", "cylinder", dark, [0, y, 0], [0.37, 0.045, 0.37])),
  ...[0.13, 0.41].map(y => ring("灯箍", amber, 0.165, 0.008, y, 0.012)),
  ...Array.from({ length: 8 }, (_, i) => wood("篾条", [Math.sin(i * Math.PI / 4) * 0.16, 0.27, Math.cos(i * Math.PI / 4) * 0.16], [0.014, 0.39, 0.014])),
  part("穗", "cone", "#ce4426", [0, 0.04, 0], [0.055, 0.08, 0.055]),
  wood("吊绳", [0, 0.686, 0], [0.015, 0.45, 0.015]),
]);

const stool = asset("villageStool", "榆木方凳", "中式", "道具", [
  wood("凳面", [0, 0.43, 0], [0.45, 0.06, 0.42], oak),
  ...[-0.15, 0.15].flatMap(x => [
    wood("榫枨", [x, 0.16, 0], [0.034, 0.043, 0.32]),
    ...[-0.15, 0.15].map(z => wood("凳腿", [x, 0.2, z], [0.05, 0.4, 0.05])),
  ]),
]);

function crock(name: string, x: number, y: number, z: number, size: number, color: string) {
  return part(name, "lathe", color, [x, y, z], [size, size, size], undefined, { roughness: 0.28,
    profile: [[0, 0], [0.18, 0], [0.28, 0.38], [0.24, 0.55], [0.12, 0.65], [0.12, 0.77], [0.15, 0.8], [0.09, 0.8], [0.09, 0.6]].map(([x, y]) => ({ x: x!, y: y! })) });
}

const cabinet = asset("villageSideboard", "陶罐木柜", "中式", "道具", [
  wood("木柜", [0, 0.38, 0], [1.92, 0.76, 0.48]),
  wood("台面", [0, 0.78, 0], [2, 0.045, 0.52], oak),
  ...[-0.46, 0.46].flatMap(x => [wood("柜门", [x, 0.41, 0.25], [0.89, 0.63, 0.04], oak),
    part("锁扣", "sphere", amber, [x * 0.27, 0.49, 0.29], [0.083, 0.083, 0.056])]),
  crock("青釉长瓶", -0.73, 0.8, 0, 0.53, blue), crock("粗陶瓮", 0.67, 0.8, 0, 0.45, "#603a33"),
  ...[0, 1, 2].map(i => wood("线装书", [0.27, 0.822 + i * 0.046, 0.07], [0.33 - i * 0.018, 0.044, 0.25], [blue, paper, "#935333"][i])),
  part("灯盏", "cylinder", amber, [-0.36, 0.89, 0.11], [0.065, 0.17, 0.065]),
  part("盛油盘", "cylinder", dark, [-0.36, 0.98, 0.11], [0.15, 0.035, 0.15]),
  part("灯焰", "sphere", "#ffdb8a", [-0.36, 1.05, 0.11], [0.047, 0.112, 0.047], undefined, { emissive: "#ffad51", emissiveIntensity: 1.7 }),
]);

const table = asset("villageDiningTable", "榆木八仙桌", "中式", "道具", [
  wood("桌板", [0, 0.721, 0], [1.42, 0.054, 1.04], oak),
  wood("牙板", [0, 0.66, 0], [1.31, 0.08, 0.94]),
  wood("桌旗", [0, 0.752, 0], [0.51, 0.007, 1.03], "#964638"),
  ...[-0.23, 0.23].map(x => wood("织纹", [x, 0.757, 0], [0.016, 0.004, 1.03], amber)),
  ...[-0.6, 0.6].flatMap(x => [-0.42, 0.42].map(z => wood("桌腿", [x, 0.32, z], [0.086, 0.64, 0.086]))),
  crock("茶壶", 0.5, 0.75, 0.28, 0.36, blue),
  ...[-0.49, -0.31, 0.35].map(x => part("陶杯", "cylinder", paper, [x, 0.79, 0.3], [0.085, 0.085, 0.085])),
]);

export const supper = asset("villageSupper", "木托盘与饭菜", "中式", "道具", [
  wood("木托盘", [0, 0.012, 0], [0.49, 0.024, 0.24]),
  ...[-0.111, 0.111].flatMap(x => [
    part("青瓷碗", "lathe", "#99c5c0", [x, 0.024, 0], [1, 1, 1], undefined, { profile: [{ x: 0, y: 0 }, { x: 0.05, y: 0 }, { x: 0.084, y: 0.04 }, { x: 0.1, y: 0.095 }, { x: 0.09, y: 0.095 }, { x: 0.081, y: 0.06 }] }),
    part("饭菜", "sphere", x < 0 ? "#fff1d1" : "#bd5832", [x, 0.11, 0], [0.178, 0.07, 0.178]),
    ring("碗沿", "#396468", 0.102, 0.008, 0.117, 0.012, { position: { x, y: 0.117, z: 0 } }),
  ]),
  ...[0, 1, 2, 3].map(i => part("土豆", "box", i % 2 ? "#e39c47" : "#8e4028", [0.08 + i % 2 * 0.064, 0.143, -0.03 + (i > 1 ? 0.06 : 0)], [0.053, 0.042, 0.053], [0, i * 38, i * 6])),
]);
export const fan = asset("palmFan", "蒲扇", "中式", "道具", [
  part("扇面", "sphere", "#d2af62", [0, 0.29, 0], [0.28, 0.31, 0.022]),
  ...[-2, -1, 0, 1, 2].map(i => beam("扇骨", "#ac803c", [0, 0.14, 0.006], [0.056 * i, 0.41 - 0.022 * i * i, 0.006], 0.009)),
  wood("扇柄", [0, 0.113, 0], [0.017, 0.226, 0.017], oak),
]);
export const chopsticks = asset("bambooChopsticks", "竹筷", "中式", "道具", [-1, 1].map(i =>
  part("竹筷", "cylinder", "#e1b86f", [0.012 * i, 0.115, 0], [0.009, 0.23, 0.009], [0, 0, -3 * i])));
export const kerchief = asset("cottonKerchief", "手帕", "中式", "道具", [
  part("手帕", "box", "#efe2dc", [0, 0.077, 0], [0.15, 0.15, 0.019], [8, 0, -17]),
  part("帕边", "box", "#bf8074", [0.06, 0.05, 0], [0.012, 0.14, 0.02], [8, 0, -17]),
]);

export const familyAssets = [hall(), casement(), lantern, stool, cabinet, table, supper, fan, kerchief, chopsticks];
export const familySet: SetTemplate = {
  id: "familyHall", name: markMessages("农家正房"), genre: "古装", half: [5, 5],
  view: { position: { x: 0.3, y: 1.6, z: 4.35 }, target: { x: 0, y: 1.13, z: 0 }, fov: 42 },
  async build(run) {
    const put = (assetId: string, x: number, y: number, z: number, yaw = 0) =>
      run("addAsset", { assetId, position: { x, y, z }, rotation: { x: 0, y: yaw, z: 0 }, gravityEnabled: false });
    await put("villageHall", 0, -0.055, 0);
    for (const x of [-2.1, 1.6]) await put("moonCasement", x, 0.94, -2.82);
    for (const x of [-4.09, 4.09]) await put("moonCasement", x, 0.97, -0.08, -Math.sign(x) * 90);
    await put("villageSideboard", -0.19, 0.005, -2.55);
    await put("reedLantern", -2.63, 2.05, -0.48);
    await put("reedLantern", 0.8, 1.96, 0.37);
    await put("reedLantern", 3.13, 2.08, -1.32);
    await put("villageDiningTable", 0.8, 0.005, 0);
    for (const [x, z] of [[-1.5, -0.64], [0.8, -0.83], [-0.2, -0.27], [1.8, -0.27]] as const) await put("villageStool", x, 0.005, z);
  },
};
