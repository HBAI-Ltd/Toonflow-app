import { Euler, MathUtils, Quaternion, Vector3 } from "three";
import { createSceneObject, type SceneAsset, type SceneObject, type Vector3Value } from "./sceneDocument";
import { focalLimits, minShotSeconds, setCameraTakePath, type CameraShot } from "./cameraDocument";
import { getCharacterAnimation } from "./characterAnimations";
import { findMotionPreset } from "./motionPresets";
import { estimateLineSeconds } from "./shotCoverage";
import type { PerformanceClip } from "./performanceClips";
import type { SkeletalMotion } from "./skeletalMotion";

export type StagePoint = [number, number, number];
export type StageActor = { id: string; name: string; child: boolean; scale: number; look: string; at: StagePoint; yaw: number };
type StageKey = { t: number; at?: StagePoint; yaw?: number; rotation?: StagePoint; scale?: number };
type StageView = [eye: StagePoint, target: StagePoint, mm: number, endEye?: StagePoint, endTarget?: StagePoint, easing?: CameraShot["easing"]];

// 同一布景共享本地坐标，时间为当前镜的相对进度 0..1。
export type ScriptStage = {
  text: string;
  script: string;
  heading: boolean;
  dialogue: boolean;
  voice: boolean;
  seconds: number;
  aspect: number;
  people: StageActor[];
  actor?: StageActor;
  cast(text: string): StageActor | undefined;
  state: Map<string, any>;
  place(id: string, at: StagePoint, yaw?: number): void;
  prop(asset: SceneAsset, label: string, at: StagePoint, yaw?: number, size?: number): string;
  move(id: string, keys: StageKey[], label?: string): void;
  pose(id: string, gesture: string | SkeletalMotion, from?: number, to?: number, label?: string): void;
  camera(...view: StageView): void;
  cut(t: number, ...view: StageView): void;
};

type StageOptions = {
  center: Vector3Value;
  people: StageActor[];
  aliases: Map<string, string[]>;
  objects: SceneObject[];
  append(id: string, clip: PerformanceClip): void;
  aspect: number;
};
type StagePose = { at: StagePoint; rotation: StagePoint; scale: number };
const round = (v: number) => Math.round(v * 1000) / 1000;
const rotation = (angles: StagePoint) => new Quaternion().setFromEuler(new Euler(...angles.map(MathUtils.degToRad) as StagePoint));

// 一处布景只有一份演员和道具状态。位移片段相对物体初态，跨镜时沿用上一段的末帧。
export function createScriptStage({ center, people, aliases, objects, append, aspect }: StageOptions) {
  const state = new Map<string, any>();
  const props = new Map<string, string>();
  const poses = new Map<string, StagePose>();
  const point = ([x, y, z]: StagePoint) => ({ x: x + center.x, y: y + center.y, z: z + center.z });
  function cast(text: string) {
    let actor: StageActor | undefined;
    let first = Infinity;
    for (const person of people) for (const alias of aliases.get(person.name) ?? [person.name]) {
      const index = text.indexOf(alias);
      if (index >= 0 && index < first) { first = index; actor = person; }
    }
    return actor;
  }
  function place(id: string, at: StagePoint, yaw = 0) {
    const object = objects.find(o => o.id === id)!;
    object.position = point(at);
    object.height = object.position.y;
    object.gravityEnabled = false;
    object.rotation = { x: 0, y: yaw, z: 0 };
    const actor = people.find(p => p.id === id);
    if (actor) { actor.at = at; actor.yaw = yaw; }
    poses.set(id, { at, rotation: [0, yaw, 0], scale: 1 });
  }
  function prop(start: number, asset: SceneAsset, label: string, at: StagePoint, yaw = 0, size = 1) {
    const existing = props.get(label);
    if (existing) return existing;
    const object = createSceneObject(asset, point(at));
    object.name = label;
    object.scale = { x: size, y: size, z: size };
    objects.push(object);
    props.set(label, object.id);
    place(object.id, at, yaw);
    if (start > 0.1) append(object.id, { id: crypto.randomUUID(), kind: "transform", name: "入镜", start: 0, sourceDuration: start, sourceIn: 0, sourceOut: start, rate: 1,
      keyframes: [{ time: 0, scale: [0.001, 0.001, 0.001] }, { time: start - 0.001, scale: [0.001, 0.001, 0.001] }, { time: start, scale: [1, 1, 1] }] });
    return object.id;
  }
  return (shot: CameraShot, script: string, heading: boolean, director: (stage: ScriptStage) => boolean, who?: string) => {
    const text = (shot.note ?? "").replace(/^[△▲]\s*/, "");
    const dialogue = !heading && !/^[△▲]/.test(shot.note ?? "") && /^[^：:]{1,32}[：:]/.test(text);
    const voice = dialogue && /(?:V\.?O\.?|O\.?S\.?|画外音?|独白|旁白)[）)]?[：:]/i.test(text);
    const seconds = round(shot.end - shot.start);
    const atTime = (t: number) => round(shot.start + MathUtils.clamp(t, 0, 1) * seconds);
    const takes: CameraShot[] = [];
    function move(id: string, keys: StageKey[], label = "走位") {
      if (!keys.length) return;
      const object = objects.find(o => o.id === id)!;
      const origin = new Vector3().copy(object.position);
      const inverse = rotation([object.rotation.x, object.rotation.y, object.rotation.z]).invert();
      const current = poses.get(id)!;
      const start = atTime(keys[0]!.t);
      const keyframes: Extract<PerformanceClip, { kind: "transform" }>["keyframes"] = [];
      for (const key of keys) {
        if (key.at) current.at = key.at;
        if (key.rotation) current.rotation = key.rotation;
        else if (key.yaw !== undefined) current.rotation = [0, key.yaw, 0];
        if (key.scale !== undefined) current.scale = Math.max(0.001, key.scale);
        const time = round(atTime(key.t) - start);
        const position = new Vector3().copy(point(current.at)).sub(origin).applyQuaternion(inverse).divideScalar(object.scale.x);
        const angles = new Euler().setFromQuaternion(rotation(current.rotation).premultiply(inverse));
        const euler: StagePoint = [MathUtils.radToDeg(angles.x), MathUtils.radToDeg(angles.y), MathUtils.radToDeg(angles.z)];
        if (keyframes.at(-1)?.time === time) keyframes.pop();
        keyframes.push({ time, position: position.toArray(), rotation: euler, scale: [current.scale, current.scale, current.scale] });
      }
      if (keyframes.length === 1) keyframes.push({ ...keyframes[0]!, time: 0.01 });
      const actor = people.find(p => p.id === id);
      if (actor) { actor.at = current.at; actor.yaw = current.rotation[1]; }
      const duration = keyframes.at(-1)!.time;
      append(id, { id: crypto.randomUUID(), kind: "transform", name: label, start, sourceDuration: duration, sourceIn: 0, sourceOut: duration, rate: 1, keyframes });
    }
    function pose(id: string, gesture: string | SkeletalMotion, from = 0, to = 1, label?: string) {
      const start = atTime(from), duration = round(atTime(to) - start);
      if (duration < 0.01) return;
      const preset = typeof gesture === "string" ? findMotionPreset(gesture) : undefined;
      const motion = typeof gesture === "string" ? preset?.build(duration) : gesture;
      if (motion) {
        const length = motion.keyframes.at(-1)!.time;
        const keyframes = motion.keyframes.map(frame => ({ ...frame, time: round(duration * frame.time / length) }));
        append(id, { id: crypto.randomUUID(), kind: "pose", name: label ?? preset?.name ?? "表演", start, sourceDuration: duration, sourceIn: 0, sourceOut: duration, rate: 1, motion: { keyframes } });
        return;
      }
      if (typeof gesture !== "string") return;
      const animation = getCharacterAnimation(gesture === "走路" ? "cc0Walk" : gesture === "跑步" ? "cc0Run" : gesture);
      if (!animation) throw new Error("找不到表演动作：" + gesture);
      const rate = /cc0(?:Run|Walk|Sprint)/.test(animation.id) ? 1.12 : 1;
      for (let t = 0; t < duration - 0.001; t += animation.duration / rate) {
        append(id, { id: crypto.randomUUID(), kind: "pose", animation: animation.id, name: label ?? animation.name,
          start: round(start + t), sourceDuration: animation.duration, sourceIn: 0, sourceOut: Math.min(animation.duration, (duration - t) * rate), rate });
      }
    }
    function cut(t: number, eye: StagePoint, aim: StagePoint, mm: number, endEye?: StagePoint, endTarget?: StagePoint, easing: CameraShot["easing"] = "smooth") {
      const start = atTime(t);
      const previous = takes.at(-1);
      if (previous && (start - previous.start < minShotSeconds || shot.end - start < minShotSeconds)) return;
      if (previous) previous.end = start;
      const frame = { position: point(eye), target: point(aim), focalLength: MathUtils.clamp(mm * Math.min(1, aspect), focalLimits.min, focalLimits.max) };
      const path = endEye ? setCameraTakePath({ frame }, [frame.position, point(endEye)]) : { frame };
      const shake = /(?:镜头|视角|画面|摄影机).{0,15}(?:晃动|颠簸|震颤)/.test(text);
      takes.push({ id: previous ? crypto.randomUUID() : shot.id, start, end: shot.end, front: shot.front, ...path, ...(endEye || endTarget ? { easing } : {}),
        ...(endTarget ? { aimEnd: point(endTarget) } : {}), ...(shake ? { shake: 0.06, shakeRate: 0.72 } : {}) });
    }
    const actor = cast(who ?? (dialogue ? text.split(/[：:]/)[0]! : text));
    if (!director({ people, actor, cast, text, heading, dialogue, voice, script, aspect, seconds, state, place, prop: (...args) => prop(shot.start, ...args), move, pose, cut, camera: (...view) => cut(0, ...view) }) || !takes.length) return;
    // 插入反打时保留整句原文，字幕按停顿分配，口型走未切分的原始台词轨。
    const line = dialogue && text.match(/^([^：:]+[：:])(.+)$/);
    if (line && takes.length > 1) {
      const words = line[2]!;
      const pauses = [...words.matchAll(/[，。！？、…]+/g)].map(hit => hit.index + hit[0].length);
      let next = 0;
      const lengths: number[] = [];
      for (const take of takes) {
        const target = Math.round((take.end - shot.start) / seconds * words.length);
        const stop = take.end === shot.end ? words.length : pauses.filter(p => p > next && p < words.length).sort((a, b) => Math.abs(a - target) - Math.abs(b - target))[0] ?? target;
        const part = words.slice(next, stop);
        if (part) take.note = line[1]! + part;
        lengths.push(part ? estimateLineSeconds(part) : minShotSeconds);
        next = Math.max(stop, next);
      }
      const total = lengths.reduce((sum, n) => sum + n, 0);
      let elapsed = 0;
      for (const [i, take] of takes.entries()) {
        take.start = atTime(elapsed / total);
        elapsed += lengths[i]!;
        take.end = atTime(elapsed / total);
      }
    } else if (shot.note) takes[0]!.note = shot.note;
    return takes;
  };
}
