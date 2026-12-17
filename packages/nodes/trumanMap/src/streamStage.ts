import { markMessages } from "@toonflow/i18n/vue";
import type { SceneAsset } from "./sceneDocument";
import type { ScriptStage, StageActor, StagePoint } from "./scriptStage";
import type { SetTemplate } from "./setTemplates";
import type { SkeletalMotion } from "./skeletalMotion";
import { hands, landscape, ripples, spray, sunGlints, trout } from "./streamAssets";

export const streamAssets: SceneAsset[] = [...landscape.map(([model]) => model), sunGlints, trout, spray, ripples, ...hands];
export const streamSet: SetTemplate = {
  id: "streamBank", name: markMessages("溪边田野"), genre: "古装", half: [18, 18],
  view: { position: { x: 1.2, y: 2.6, z: 4.5 }, target: { x: 0, y: 0.65, z: 0 }, fov: 45 },
  async build(run) {
    for (const [model, y] of landscape) await run("addAsset", { assetId: model.id, position: { x: 0, y, z: 0 }, gravityEnabled: false });
  },
};

function splash(stage: ScriptStage, name: string, x: number, z: number, start: number, size: number) {
  const origin: StagePoint = [x, 0.18, z];
  const wave = stage.prop(ripples, name + "水纹", [x, -1, z]);
  const drops = stage.prop(spray, name + "水珠", [x, -1, z]);
  stage.move(wave, [
    { t: start, at: origin, scale: 0.001 }, { t: start + 0.19, scale: size },
    { t: start + 0.31, scale: 1.4 * size, at: [x, 0.16, z] },
  ], "涟漪扩散");
  stage.move(drops, [
    { t: start, at: origin, scale: 0.001 }, { t: start + 0.05, at: [x, 0.24, z], scale: size * 0.65 },
    { t: start + 0.1, at: [x, 0.28, z], scale: size }, { t: start + 0.16, at: [x, 0.09, z], scale: size * 1.21 },
    { t: start + 0.23, at: [x, -size, z], scale: 1.4 * size },
  ], "水花溅起");
}

function scoop(stage: ScriptStage, fish: string) {
  for (const [i, model] of hands.entries()) {
    const s = i ? 1 : -1;
    const hand = stage.prop(model, model.name, [0, -1, 0]);
    stage.move(hand, [
      { t: 0, at: [s * 0.31, 0.23, 0.52] }, { t: 0.26, at: [s * 0.21, 0.13, 0.14] },
      { t: 0.46, at: [s * 0.13, 0.055, 0.06] }, { t: 0.54, at: [s * 0.048, 0.055, -0.055] },
      { t: 0.65, at: [s * 0.045, 0.17, -0.02] }, { t: 0.785, at: [s * 0.045, 0.34, 0.046] },
      { t: 0.93, at: [s * 0.045, 0.51, 0.1] }, { t: 1, at: [s * 0.045, 0.49, 0.1] },
    ], "合掌捧水");
  }
  stage.move(fish, [
    { t: 0, at: [-0.12, 0.089, 0.07], yaw: 12 }, { t: 0.46, at: [-0.06, 0.088, -0.02], yaw: 27 },
    { t: 0.54, at: [0, 0.122, -0.055], yaw: -7 }, { t: 0.65, at: [0, 0.236, -0.02], yaw: -23 },
    { t: 0.785, at: [0, 0.406, 0.046], yaw: -8 }, { t: 0.93, at: [0, 0.576, 0.1], yaw: 9 },
    { t: 1, at: [0, 0.556, 0.1], yaw: -6 },
  ], "捧起小鱼");
  splash(stage, "捧水", 0, -0.05, 0.56, 0.81);
  stage.camera([0, 0.69, 0.58], [0, 0.13, 0.01], 32);
  stage.cut(0.57, [0, 0.69, 0.58], [0, 0.13, 0.01], 32, [0, 0.89, 0.56], [0, 0.57, 0.1]);
}

function toss(stage: ScriptStage, fish: string, target?: StageActor) {
  const x = target ? target.at[0] + 0.06 : 0.2;
  const y = target ? 0.04 + 1.5 * target.scale : 0.45;
  const z = target ? target.at[2] + 0.29 : -1.35;
  // 离掌到扑脸按秒算。长动作留给探身、甩尾，飞行不会随整句一起变慢。
  const flight = Math.min(0.62, stage.seconds * 0.43);
  const impact = 1 - Math.min(0.26, 0.4 / stage.seconds);
  const release = impact - flight / stage.seconds;
  if (target) stage.pose(target.id, { keyframes: [
    { time: 0, rotations: { spine: [4, 0, 0], head: [10, 0, 0] } },
    { time: release, rotations: { spine: [24, 0, 0], head: [-5, 0, 0] } },
    { time: impact, rotations: { spine: [26, 0, 0], head: [-7, 0, 0] } },
    { time: impact + (1 - impact) * 0.3, rotations: { spine: [18, 0, -3], head: [-20, 3, 0] } },
    { time: 1, rotations: { spine: [-6, 0, 0], head: [-10, 0, 0] } },
  ] }, 0, 1, "探身看鱼");
  stage.move(fish, [
    { t: 0 }, { t: release * 0.28, at: [0, 0.561, 0.1], rotation: [12, 25, 8] },
    { t: release * 0.58, at: [0, 0.565, 0.1], rotation: [-10, -29, -4] },
    { t: release * 0.86, at: [0, 0.568, 0.1], rotation: [8, 34, 11] },
    ...Array.from({ length: 11 }, (_, i) => {
      const f = i / 10;
      const height = 0.573 + (y - 0.573) * f + 4.905 * flight ** 2 * f * (1 - f);
      return { t: release + (impact - release) * f, at: [x * f, height, 0.1 + (z - 0.1) * f] as StagePoint,
        rotation: [8 + f * 82, 63 + f * 99, 31 - f * 62] as StagePoint };
    }),
    { t: impact + (1 - impact) * 0.35, at: [x, y - 0.12, z + 0.12], rotation: [130, 188, -72] },
    { t: 1, at: [x + 0.12, 0.12, z + 0.27], rotation: [170, 236, -108] },
  ], "小鱼跃出");
  for (const [i, model] of hands.entries()) {
    const s = i ? 1 : -1;
    stage.move(stage.prop(model, model.name, [0, -1, 0]), [
      { t: release - 0.06, at: [s * 0.043, 0.49, 0.1] }, { t: release + 0.06, at: [s * 0.093, 0.53, 0.09] },
      { t: impact, at: [s * 0.29, 0.15, 0.44] }, { t: 1, at: [s * 0.48, -0.4, 0.51] },
    ], "松手");
  }
  stage.camera([0, 0.89, 0.56], [0, 0.57, 0.1], 39);
  stage.cut(release * 0.72, [0, 0.89, 0.56], [0, 0.57, 0.1], 28, [0, 1.04, 0.66], [x * 0.55, y + 0.14, z * 0.52]);
  stage.cut(impact - (impact - release) * 0.31, [-0.04, 1.05, 0.57], [x, y, z], 55);
}

// 后仰时髋部先撤，再让大腿伸平，臀部接触溪床后回弹。随后的笑声镜头延续坐姿。
const seated = { hipsOffset: [0, -0.75, -0.17] as StagePoint, rotations: {
  leftThigh: [-82, 0, 9] as StagePoint, rightThigh: [-77, 0, -8] as StagePoint,
  leftShin: [10, 0, 0] as StagePoint, rightShin: [13, 0, 0] as StagePoint,
} };
function laugh(sitting: boolean): SkeletalMotion {
  return { keyframes: Array.from({ length: 9 }, (_, i) => ({
    time: i / 8, hipsOffset: sitting ? seated.hipsOffset : undefined,
    rotations: {
      ...(sitting ? seated.rotations : {}),
      spine: [i % 2 ? 12 : -3, 0, 2], head: [i % 2 ? 5 : -12, 3, 5],
      leftUpperArm: [-12, 0, 17], rightUpperArm: [-14, 0, -11], rightForeArm: [-43, 0, 0],
    },
  })) };
}

function tumble(stage: ScriptStage, child: StageActor, friend?: StageActor) {
  const [x, , z] = child.at;
  const settle = Math.min(0.46, 0.88 / stage.seconds);
  stage.pose(child.id, { keyframes: [
    { time: 0, rotations: { head: [-10, 0, 0], spine: [-6, 0, 0] } },
    { time: 0.22, hipsOffset: [0, -0.07, -0.07], rotations: { head: [-16, 0, 0], spine: [-23, 0, 0], leftUpperArm: [-47, 0, 38], rightUpperArm: [-52, 0, -45] } },
    { time: 0.51, hipsOffset: [0, -0.38, -0.13], rotations: { spine: [-31, 0, 0], leftThigh: [-70, 0, 12], leftShin: [69, 0, 0], rightThigh: [-58, 0, -8], rightShin: [49, 0, 0] } },
    { time: 0.68, ...seated, rotations: { ...seated.rotations, spine: [-31, 0, 0], head: [3, 0, 0] } },
    { time: 0.82, ...seated, rotations: { ...seated.rotations, spine: [16, 0, 0], leftUpperArm: [1, 0, 39], rightUpperArm: [1, 0, -41] } },
    { time: 1, ...seated, rotations: { ...seated.rotations, spine: [2, 0, 0], head: [0, 13, 0] } },
  ] }, 0, settle, "跌坐浅水");
  stage.pose(child.id, laugh(true), settle, 1, "坐着笑");
  splash(stage, "跌坐", x, z, settle * 0.65, 1.78);
  if (friend) {
    stage.pose(friend.id, { keyframes: [
      { time: 0, rotations: { head: [1, -25, 0] } },
      { time: 0.16, rotations: { head: [-13, 7, -10], spine: [-10, 0, -12], rightUpperArm: [-38, 0, -33] } },
      { time: 0.41, rotations: { head: [10, 3, -3], rightUpperArm: [-66, 18, 17], rightForeArm: [-105, 0, 0] } },
      { time: 0.68, rotations: { head: [12, -17, 0], rightUpperArm: [-61, 51, 28], rightForeArm: [-102, 0, 0] } },
      { time: 1, rotations: { head: [-1, 0, 0], spine: [0, 0, 0], rightUpperArm: [0, 0, 0], rightForeArm: [-11, 0, 0] } },
    ] }, settle * 0.68, 0.74, "抹去水珠");
    stage.pose(friend.id, laugh(false), 0.74, 1, "大笑");
  }
  stage.camera([0, 0.91, 1.04], [x, 0.64, z], 30);
  if (friend) {
    const [fx, , fz] = friend.at;
    stage.cut(0.39, [0.07, 1.06, 0.67], [fx, friend.scale * 1.48, fz], 49);
  }
}

export function directStream(stage: ScriptStage): boolean {
  const { people, text, script, state } = stage;
  const pov = /第一(?:人称|视角)|主观视角/.test(script);
  const observer = pov ? stage.cast(script.match(/【[^】]*(?:第一|主观)[^】]*】/)?.[0] ?? "") ?? people[0] : undefined;
  const children = people.filter(p => p !== observer);
  const hit = stage.cast(script.match(/(?:直扑|蹦到|跳到|扑到)[^。！]*?脸/)?.[0] ?? "");
  const child = children.find(p => p === hit) ?? children[0];
  const others = children.filter(p => p !== child);
  if (!state.has("stream")) {
    if (observer) stage.place(observer.id, [0, 0, 4.8], 180);
    if (child) stage.place(child.id, [others.length ? -0.4 : 0, 0.04, -1.17], 12);
    others.forEach((person, i) => stage.place(person.id, [0.47 + i * 0.65, 0.04, -1.32 - i * 0.22], -14));
    state.set("stream", true);
  }
  const glints = stage.prop(sunGlints, sunGlints.name, [0, 0.177, 0]);
  stage.move(glints, [{ t: 0 }, { t: 0.48, at: [0.045, 0.177, 0.09] }, { t: 1, at: [0, 0.177, 0] }], "波光");
  if (stage.heading || /青山|田野|田埂|村舍|麦田/.test(text) && !stage.dialogue && !/笑声|游动|捧起/.test(text)) {
    for (const [i, p] of children.entries()) stage.pose(p.id, { keyframes: [
      { time: 0, rotations: { head: [5, i ? -16 : 8, 0] } },
      { time: 0.52 + i * 0.08, rotations: { head: [22, i ? -13 : 12, 0], spine: [8, 0, 0] } },
      { time: 1, rotations: { head: [17, i ? -8 : 6, 0], spine: [9, 0, 0] } },
    ] }, 0, 1, "低头寻鱼");
    stage.camera([0, 1.15, 1.04], [0, 1.11, -1.25], 28);
    return true;
  }
  if (/小鱼|鱼群|鱼儿|捧水|抓鱼/.test(script)) {
    const fish = stage.prop(trout, "溪鱼", [-0.58, 0.089, -0.36]);
    if (!stage.dialogue && /游动|游来|水底|鹅卵石|镜头.{0,5}落向/.test(text)) {
      stage.move(fish, [{ t: 0 }, { t: 0.45, at: [0.35, 0.089, 0.02], yaw: -17 }, { t: 0.62, yaw: 136 }, { t: 0.83, at: [-0.09, 0.089, 0.06], yaw: 206 }, { t: 1, at: [-0.12, 0.089, 0.07], yaw: 12 }], "浅水游鱼");
      for (const side of [-1, 1]) {
        const id = stage.prop(trout, side < 0 ? "游鱼左" : "游鱼右", [-0.72 * side, 0.077, 0.24 * side], 0, 0.67);
        stage.move(id, [{ t: 0 }, { t: 0.46, at: [-0.38 * side, 0.097, 0.16 * side], yaw: 37 }, { t: 0.74, at: [0.19 * side, 0.083, 0.18 * side], yaw: -13 }, { t: 1, at: [0.42 * side, 0.099, 0.15 * side], yaw: 0 }], "游动");
      }
      stage.camera([0, 1.15, 1.04], [0, 1.137, 0.24], 28, [0, 0.69, 0.58], [0, 0.13, 0.01]);
      return true;
    }
    if (/一捧|捧起|小手.{0,18}伸进|伸手.{0,12}抓鱼/.test(text) && !stage.dialogue) {
      scoop(stage, fish);
      state.set("cupped", true);
      return true;
    }
    if (/甩尾|指缝.{0,8}(?:蹦|跳)|鱼.{0,12}(?:跳|扑)/.test(text) && !stage.dialogue) {
      toss(stage, fish, child);
      state.delete("cupped");
      return true;
    }
    if (stage.voice && state.has("cupped")) {
      const count = Math.min(23, Math.max(4, Math.round(stage.seconds * 1.65)));
      stage.move(fish, Array.from({ length: count }, (_, i) => ({
        t: (i + 1) / count, at: [0, 0.556 + (i % 2) * 0.008, 0.1], rotation: [6 * Math.sin(i), (i % 2 ? 16 : -17), 5 * Math.sin(i * 3.4)],
      })), "掌中鱼");
      stage.camera([0, 0.89, 0.56], [0, 0.57, 0.1], 42);
      return true;
    }
  }
  if (!stage.dialogue && child && /跌坐|坐进.{0,5}水|摔.{0,4}水里/.test(text)) {
    tumble(stage, child, others[0]);
    state.set("sitting", child.id);
    return true;
  }
  if (!stage.dialogue && /笑声|欢笑|大笑/.test(text)) {
    for (const p of children) stage.pose(p.id, laugh(state.get("sitting") === p.id), 0, 1, "欢笑");
    stage.camera([0, 0.97, 1.2], [0, 0.78, -1.1], 33);
    return true;
  }
  return false;
}
