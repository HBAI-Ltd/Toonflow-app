import { z } from "@toonflow/nodes-scaffold/runtime";
import { Euler, MathUtils, Quaternion, Vector3 } from "three";
import { asset, part, ring, type ModelPart, type Triple } from "./assetModelParts";
import type { PerformanceClip } from "./performanceClips";
import { createSceneObject, type SceneAsset, type SceneObject, type Vector3Value } from "./sceneDocument";

export type ScriptPropKind = "door" | "shield" | "idol" | "rooster" | "eyes";
export type ScriptPropAction = "open" | "resist" | "vanish" | "fall" | "fly" | "peek";

const wood = "#884638", rail = "#69352c", bronze = "#cf9846", stone = "#55535a", slate = "#38363b", ivory = "#efe8dc";

function doorLeaf(side: number) {
  const parts = [part("门板", "box", wood, [0, 1.59, 0], [1.586, 3.18, 0.1])];
  for (let i = -2; i <= 2; i++) parts.push(part("板缝", "box", rail, [i * 0.264, 1.59, 0.05], [0.009, 3.18, 0.008]));
  for (const y of [0.19, 0.78, 2.31, 2.98]) {
    parts.push(part("横档", "box", rail, [0, y, 0.052], [1.58, 0.108, 0.058]));
    for (let i = -2; i <= 2; i++) parts.push(part("门钉", "sphere", bronze, [i * 0.32, y, 0.082], [0.069, 0.069, 0.057]));
  }
  const x = -side * 0.53;
  parts.push(part("铺首", "cylinder", bronze, [x, 1.54, 0.078], [0.21, 0.05, 0.21], [90, 0, 0]));
  parts.push(ring("门环", bronze, 0.145, 0.03, 0, 0.039, { position: { x, y: 1.42, z: 0.13 }, rotation: { x: 90, y: 0, z: 0 }, metalness: 0.48 }));
  return parts;
}

function lightDome(color: string) {
  const glow = { emissive: color, emissiveIntensity: 1.1, opacity: 0.72 };
  const parts = [ring("界线", color, 2.45, 0.042, 0.02, 0.036, glow)];
  for (const y of [0.12, 0.46, 1.96, 2.32, 2.51]) {
    parts.push(ring("光带", color, 2.45 * Math.sqrt(1 - (y / 2.6) ** 2), 0.015, y, 0.015, glow));
  }
  const path = Array.from({ length: 13 }, (_, i) => ({ x: 2.45 * Math.cos(i * Math.PI / 12), y: 2.6 * Math.sin(i * Math.PI / 12), z: 0 }));
  for (let i = 0; i < 6; i++) {
    parts.push(part("弧光", "tube", color, [0, 0.008, 0], [1, 1, 1], [0, i * 30 + 12, 0], { path, radius: 0.009, ...glow }));
  }
  return parts;
}

function idolMask() {
  const parts = [
    part("金面", "sphere", "#bb823b", [0, 0.535, 0], [1.04, 1.07, 0.79], [0, 0, 0], { roughness: 0.46, metalness: 0.24 }),
    part("鼻梁", "box", "#eabe6a", [0, 0.534, 0.398], [0.098, 0.424, 0.167], [0, 0, 0], { bevel: 0.036 }),
    part("唇线", "sphere", "#46261f", [0, 0.22, 0.322], [0.365, 0.036, 0.077]),
    part("下唇", "sphere", bronze, [0, 0.19, 0.31], [0.248, 0.034, 0.079]),
    part("额冠", "cylinder", "#292f34", [0, 1, 0], [1.12, 0.18, 0.91]),
    ...[0.92, 1.087].map(y => part("冠缘", "cylinder", bronze, [0, y, 0], [1.16, 0.035, 0.95])),
    part("额饰", "box", bronze, [0, 0.951, 0.499], [0.135, 0.135, 0.052], [0, 0, 45]),
    part("玛瑙", "sphere", "#8e271f", [0, 0.951, 0.525], [0.088, 0.105, 0.055]),
  ];
  for (const side of [-1, 1]) {
    parts.push(part("耳环", "torus", bronze, [side * 0.5, 0.32, 0], [0.21, 0.32, 0.1]));
    parts.push(part("颧骨", "sphere", "#d69b49", [side * 0.241, 0.347, 0.31], [0.325, 0.087, 0.12], [0, 0, side * 14]));
    parts.push(part("鬓饰", "box", bronze, [side * 0.45, 0.66, 0.203], [0.068, 0.54, 0.063], [0, 0, side * 7]));
    for (let i = 1; i <= 4; i++) {
      const a = side * i * 0.28;
      parts.push(part("冠纹", "box", bronze, [0.558 * Math.sin(a), 1, 0.462 * Math.cos(a)], [0.066, 0.066, 0.031], [0, a * 57.296, 45]));
    }
    for (const y of [0.49, 0.75]) {
      const x = side * 0.208;
      parts.push(part("眼眶", "sphere", "#38271f", [x, y, 0.347], [0.36, 0.188, 0.195], [0, 0, side * 9]));
      parts.push(part("眼白", "sphere", "#ddd0a8", [x, y, 0.392], [0.294, 0.125, 0.146], [0, 0, side * 9]));
      parts.push(part("瞳仁", "sphere", "#231a17", [x, y - 0.006, 0.46], [0.094, 0.112, 0.046]));
      parts.push(part("金瞳", "sphere", "#ffda87", [x, y - 0.008, 0.484], [0.022, 0.061, 0.013], [0, 0, 0], { emissive: "#ffa95b", emissiveIntensity: 0.58 }));
      parts.push(part("眉骨", "box", bronze, [x, y + 0.096, 0.42], [0.378, 0.054, 0.091], [0, 0, side * 12], { bevel: 0.014 }));
    }
  }
  return parts;
}

const leftDoor = asset("stageLeftDoor", "左扇", "中式", "道具", doorLeaf(-1));
const rightDoor = asset("stageRightDoor", "右扇", "中式", "道具", doorLeaf(1));
const frame = asset("stageDoorFrame", "门框", "中式", "道具", [
  ...[-1, 1].flatMap(side => [
    part("门柱", "cylinder", rail, [side * 1.78, 1.64, 0], [0.32, 3.28, 0.32]),
    part("柱础", "cylinder", stone, [side * 1.78, 0.14, 0], [0.4, 0.28, 0.4]),
  ]),
  part("门楣", "box", rail, [0, 3.34, 0], [4, 0.28, 0.34]),
  part("檐口", "box", slate, [0, 3.56, 0], [4.47, 0.16, 0.94]),
  part("檐脊", "box", stone, [0, 3.685, 0], [4.14, 0.09, 0.64]),
]);
const blueDome = asset("stageBlueDome", "青光罩", "奇幻", "道具", lightDome("#53d4ff"));
const goldDome = asset("stageGoldDome", "金光罩", "奇幻", "道具", lightDome("#ffb34f"));
const statue = asset("stageStatue", "坐像", "中式", "道具", [
  part("台座", "box", stone, [0, 0.24, 0], [2.03, 0.48, 1.51]),
  part("台沿", "box", bronze, [0, 0.52, 0], [2.12, 0.08, 1.56]),
  part("袍身", "lathe", slate, [0, 0, 0], [1, 1, 0.72], [0, 0, 0], { profile: [
    { x: 0.93, y: 0.56 }, { x: 0.86, y: 1.26 }, { x: 0.61, y: 1.49 }, { x: 0.74, y: 2.26 }, { x: 0.38, y: 2.49 }, { x: 0.32, y: 2.72 }, { x: 0, y: 2.72 },
  ] }),
  ...[-1, 1].flatMap(side => [
    part("宽袖", "capsule", stone, [side * 0.74, 1.75, 0.19], [1, 1.32, 1.12], [-24, 0, side * 8]),
    part("衣襟", "box", bronze, [side * 0.15, 1.97, 0.48], [0.083, 1.01, 0.06], [0, 0, -side * 22]),
    part("烛座", "cylinder", slate, [side * 1.25, 0.53, 0.76], [0.15, 1.06, 0.15]),
    part("铜盘", "cylinder", bronze, [side * 1.25, 1.05, 0.76], [0.45, 0.047, 0.45]),
    part("红烛", "cylinder", "#ab3d29", [side * 1.25, 1.23, 0.76], [0.1, 0.34, 0.1]),
    part("烛火", "sphere", "#fff6c0", [side * 1.25, 1.475, 0.76], [0.046, 0.15, 0.046], [0, 0, -8], { emissive: "#ffad4e", emissiveIntensity: 2.1 }),
  ]),
  part("腰封", "cylinder", bronze, [0, 1.43, 0], [1.42, 0.156, 1.04]),
]);
const mask = asset("stageIdolMask", "四目金面", "中式", "道具", idolMask());
const rooster = asset("stageRooster", "公鸡", "中式", "道具", [
  part("躯干", "sphere", ivory, [0, 0.216, 0], [0.36, 0.255, 0.23]),
  part("颈", "sphere", bronze, [-0.132, 0.321, 0], [0.182, 0.253, 0.171], [0, 0, 19]),
  part("头", "sphere", ivory, [-0.167, 0.417, 0], [0.152, 0.135, 0.123]),
  part("喙", "cone", bronze, [-0.262, 0.413, 0], [0.053, 0.083, 0.056], [0, 0, 90]),
  part("冠", "sphere", "#d63b26", [-0.16, 0.482, 0], [0.12, 0.082, 0.048]),
  ...[-1, 1].flatMap(side => [
    part("眼", "sphere", slate, [-0.192, 0.428, side * 0.055], [0.026, 0.026, 0.026]),
    part("脚", "cylinder", bronze, [0, 0.061, side * 0.05], [0.02, 0.122, 0.02]),
    part("尾羽", "sphere", "#325856", [0.172, 0.315, side * 0.031], [0.091, 0.325, 0.067], [0, 0, side * 13 - 44]),
  ]),
], { itemType: "动物" });
const wing = asset("stageWing", "翅膀", "中式", "道具", [
  part("覆羽", "sphere", "#e3cfaa", [0.016, 0.097, 0], [0.26, 0.194, 0.052]),
]);
const slit = asset("stageDoorSlit", "门缝", "中式", "道具", [
  part("暗室", "box", "#12141a", [0, 1.5, -0.39], [2, 3, 0.04]),
  ...[-1, 1].flatMap(side => [
    part("门扉", "box", wood, [side * 0.524, 1.5, 0.097], [0.88, 3, 0.104]),
    part("包边", "box", bronze, [side * 0.097, 1.5, 0.151], [0.026, 3, 0.03]),
  ]),
]);
const gaze = asset("stageHiddenGaze", "暗处面孔", "奇幻", "道具", [
  part("面庞", "sphere", "#a6a39e", [0, 0.145, 0], [0.228, 0.29, 0.186]),
  ...[-1, 1].map(side => part("眼", "sphere", "#0b0a0d", [side * 0.037, 0.15, 0.089], [0.05, 0.045, 0.033])),
]);

// 共用固定模型目录，运动只改场景实例。保留局部原点，避免门环等凸出部件改变转轴。
export const scriptPropAssets = [leftDoor, rightDoor, frame, blueDome, goldDome, statue, mask, rooster, wing, slit, gaze];
for (const model of scriptPropAssets) model.contentTransform = { offset: { x: 0, y: 0, z: 0 }, scale: 1 };

export function createScriptProp(kind: ScriptPropKind, center: Vector3Value, name: string, color?: string): SceneObject[] {
  function place(model: SceneAsset, x = 0, y = 0, z = 0, suffix = model.name) {
    const object = createSceneObject(model, { x: center.x + x, y: center.y + y, z: center.z + z });
    object.name = suffix ? name.slice(0, 159 - suffix.length) + "·" + suffix : name;
    object.gravityEnabled = false;
    return object;
  }
  switch (kind) {
    case "door": return [place(leftDoor, -0.8), place(rightDoor, 0.8), place(frame)];
    case "shield": {
      const warm = color && parseInt(color.slice(1, 3), 16) > parseInt(color.slice(5, 7), 16);
      return [place(warm ? goldDome : blueDome, 0, 0, 0, "")];
    }
    case "idol": return [place(statue), place(mask, 0, 2.68)];
    case "rooster": return [place(rooster, 0, 0, 0, ""), place(wing, 0, 0.106, 0.091, "左翅"), place(wing, 0, 0.106, -0.091, "右翅")];
    case "eyes": return [place(slit), place(gaze, 0.22, 1.37, -0.09)];
  }
}

type Transform = Extract<PerformanceClip, { kind: "transform" }>;

export const propMotionSchema = z.array(z.strictObject({
  name: z.string().trim().min(1).max(60).describe("本场已放置物件的唯一短名，不是人物"),
  act: z.enum(["滑动", "滚动", "飞行", "抛落", "掉落", "跳跃", "行进"]),
  by: z.array(z.number().finite().min(-24).max(24)).length(3).optional().describe("从上次落点的相对位移 [右,上,后] 米。落到地面时第二项减去起点高度，与toFeet二选一"),
  toFeet: z.string().trim().min(1).max(60).optional().describe("停在某人脚边或落在脚下时填姓名。按落地时的真实站位定位，不必猜坐标"),
  from: z.number().min(0).max(1).optional(),
  until: z.number().min(0).max(1).optional(),
})).min(1).max(10).optional().describe("道具或非人角色的独立运动。和人物 blocking 共用本句时间比例，起点由布景决定，同物多段依次接续");

export function moveStageProp(object: SceneObject, step: NonNullable<z.infer<typeof propMotionSchema>>[number] & { by: number[] },
  start: number, seconds: number, previous: Transform | undefined, height: number): Transform {
  const begin = step.from ?? 0, end = step.until ?? 1;
  const duration = Math.round((end - begin) * seconds * 1000) / 1000;
  const at = Math.round((start + begin * seconds) * 1000) / 1000;
  if (duration < 0.12 || previous && at < previous.start + previous.sourceOut - 0.001) {
    throw new Error(step.name + "运动时间过短或与上一段重叠，请分开 from 和 until");
  }
  const last = previous?.keyframes.at(-1);
  const origin = new Vector3().fromArray(last?.position ?? [0, 0, 0]);
  const turn = new Quaternion().setFromEuler(new Euler(...[object.rotation.x, object.rotation.y, object.rotation.z].map(MathUtils.degToRad))).invert();
  const delta = new Vector3().fromArray(step.by).applyQuaternion(turn);
  const scale = new Vector3().copy(object.scale);
  const roll = step.act === "滚动";
  const axis = new Vector3(delta.z, 0, -delta.x);
  const angle = roll ? axis.length() * 2 / Math.max(0.05, height) : 0;
  axis.normalize();
  const tilt = new Quaternion().setFromEuler(new Euler(...(last?.rotation ?? [0, 0, 0]).map(MathUtils.degToRad)));
  const arc = step.act === "抛落" || step.act === "跳跃";
  const fall = step.act === "掉落";
  // ACT: 已给起落点和时长时按弹道插值，长镜用短滞空段，余下时间留给落地反应。
  const air = fall ? Math.sqrt(2 * Math.abs(delta.y) / 9.81) : step.act === "跳跃" ? 0.68 : 1.32;
  const travel = arc || fall ? Math.min(duration, Math.max(0.16, air)) : duration;
  const samples = Math.min(60, Math.max(arc || fall ? 16 : 6, Math.ceil(angle / 1.5)));
  const keyframes: Transform["keyframes"] = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const f = roll || step.act === "滑动" ? t * (2 - t) : t;
    const position = delta.clone().multiplyScalar(f);
    if (arc) position.y += 4.905 * travel * travel * t * (1 - t);
    if (fall) position.y = delta.y * t * t;
    const angles = new Euler().setFromQuaternion(new Quaternion().setFromAxisAngle(axis, f * angle).multiply(tilt));
    const rotation: Triple = [angles.x, angles.y, angles.z].map(MathUtils.radToDeg) as Triple;
    keyframes.push({ time: t * travel, position: position.divide(scale).add(origin).toArray(), rotation });
  }
  return { id: crypto.randomUUID(), name: step.act, kind: "transform", start: at, sourceDuration: travel, sourceIn: 0, sourceOut: travel,
    rate: 1, keyframes, ...(roll || previous?.pivot ? { pivot: [0, height / scale.y / 2, 0] as Triple } : {}) };
}

export function animateScriptProp(kind: ScriptPropKind, objects: SceneObject[], action: ScriptPropAction, start: number, seconds: number) {
  const moves: { objectId: string; clip: PerformanceClip }[] = [];
  function add(object: SceneObject, name: string, frames: Transform["keyframes"], pivot?: Triple) {
    const keyframes = frames.map(frame => ({ ...frame, time: frame.time * seconds }));
    moves.push({ objectId: object.id, clip: {
      id: crypto.randomUUID(), kind: "transform", name, start, sourceDuration: seconds, sourceIn: 0, sourceOut: seconds, rate: 1, keyframes, pivot,
    } });
  }

  if (kind === "door" && (action === "open" || action === "resist")) {
    const angles: [number, number][] = action === "open"
      ? [[0, 0], [0.25, 5], [0.4, 18], [0.64, 85], [0.74, 96], [0.87, 87], [1, 90]]
      : [[0, 0], [0.2, 2], [0.46, 8], [0.52, 9], [0.59, 1], [0.67, 3], [0.81, 0.6], [1, 0]];
    for (const object of objects) {
      const side = object.asset.id === leftDoor.id ? -1 : object.asset.id === rightDoor.id ? 1 : 0;
      if (!side) continue;
      add(object, action === "open" ? "推开" : "受阻回弹", angles.map(([time, angle]) => ({ time, rotation: [0, -side * angle, 0] })), [side * 0.8, 0, 0]);
    }
  }

  if (kind === "shield" && action === "vanish") {
    for (const object of objects) add(object, "光罩消散", [
      { time: 0, scale: [1, 1, 1], rotation: [0, 0, 0] },
      { time: 0.2, scale: [1.01, 1.02, 1.01], rotation: [0, 3, 0] },
      { time: 0.72, scale: [1.08, 0.028, 1.08], rotation: [0, 42, 0] },
      { time: 1, scale: [0.001, 0.001, 0.001], rotation: [0, 90, 0] },
    ]);
  }

  if (kind === "idol" && action === "fall") {
    const head = objects.find(object => object.asset.id === mask.id);
    if (head) add(head, "滚落", [
      { time: 0, position: [0, 0, 0], rotation: [0, 0, 0] },
      { time: 0.15, position: [0.12, 0, 0], rotation: [0, 3, -11] },
      { time: 0.35, position: [0.78, -0.2, 0.12], rotation: [10, 22, -57] },
      { time: 0.5, position: [1.34, -0.69, 0.21], rotation: [12, 42, -102] },
      { time: 0.62, position: [1.54, -1.57, 0.28], rotation: [10, 63, -141] },
      { time: 0.72, position: [1.64, -2.59, 0.35], rotation: [6, 77, -167] },
      { time: 0.8, position: [1.72, -2.44, 0.38], rotation: [4, 114, -191] },
      { time: 0.89, position: [1.79, -2.51, 0.4], rotation: [1, 146, -226] },
      { time: 1, position: [1.87, -2.59, 0.4], rotation: [0, 180, -270] },
    ], [0, 0.52, 0]);
  }

  if (kind === "eyes" && action === "peek") {
    const face = objects.find(object => object.asset.id === gaze.id);
    if (face) add(face, "探视", [
      { time: 0, position: [0, 0, 0] },
      { time: 0.29, position: [-0.215, 0, 0] },
      { time: 0.66, position: [-0.224, 0.002, 0] },
      { time: 0.78, position: [-0.46, 0.01, 0] },
      { time: 1, position: [-0.46, 0.01, 0] },
    ]);
  }

  if (kind === "rooster" && action === "fly") {
    const beats = Math.max(6, Math.min(30, Math.round(seconds * 3) * 2));
    for (const object of objects) {
      const isWing = object.asset.id === wing.id;
      const side = Math.sign(object.position.z - objects[0]!.position.z);
      const frames: Transform["keyframes"] = [];
      for (let i = 0; i <= beats; i++) {
        const time = i / beats;
        const flap = isWing && i && i < beats ? -side * (i % 2 ? 128 : 26) : 0;
        frames.push({
          time, position: [-1.3 * time, 4.6 * time * (1 - time), 0.7 * time],
          rotation: [flap, 0, -19 * Math.sin(time * Math.PI * 2)],
        });
      }
      add(object, isWing ? "振翅" : "腾起落地", frames, [0, isWing ? 0.174 : 0.28, 0]);
    }
  }
  return moves;
}
