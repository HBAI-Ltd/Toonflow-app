import { Color } from "three";
import type { SceneLight, SceneLightKey, SceneObject, Vector3Value } from "./sceneDocument";
import { getAssetItemType, isPersonShape } from "./assetMetadata";

export function isLightSubject(object: SceneObject) {
  return isPersonShape(object) || getAssetItemType(object.asset) === "人物";
}

export function lightFrameTime(seconds: number) {
  return Math.round(seconds * 100) / 100;
}

export function recordLightKey(source: SceneLight, pose: SceneLight, seconds: number) {
  const time = lightFrameTime(seconds);
  const keys = source.keys ?? [];
  const existing = keys.find(key => lightFrameTime(key.time) === time);
  const frame = lightKey(pose, time, existing?.id);
  return { ...source, keys: [...keys.filter(key => key !== existing), frame].sort((a, b) => a.time - b.time) };
}

export function lightKey(light: SceneLight, time: number, id: string = crypto.randomUUID()): SceneLightKey {
  return {
    id, time, position: { ...light.position }, color: light.color, intensity: light.intensity,
    ...(light.kind === "point" ? {} : { target: { ...light.target } }),
  };
}

function interpolate(a: Vector3Value, b: Vector3Value, t: number): Vector3Value {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
}

function sampleKeys(light: SceneLight, time: number): SceneLight {
  const keys = light.keys;
  if (!keys?.length) return light;
  const index = keys.findIndex(key => key.time >= time);
  const b = keys[index < 0 ? keys.length - 1 : index]!;
  const a = index > 0 && time < b.time ? keys[index - 1]! : b;
  const t = a === b ? 0 : (time - a.time) / (b.time - a.time);
  // Three 的 Color 在线性光空间内混合，回写界面用的 sRGB 色值。
  const color = a.color === b.color ? a.color : "#" + new Color(a.color).lerp(new Color(b.color), t).getHexString();
  const intensity = a.intensity + (b.intensity - a.intensity) * t;
  const position = interpolate(a.position, b.position, t);
  if (light.kind === "point" || !a.target || !b.target) return { ...light, position, color, intensity };
  const target = interpolate(a.target, b.target, t);
  // 灯与目标恰好交叉时保留交叉前的方向，避免产生零向量。
  if (position.x === target.x && position.y === target.y && position.z === target.z) {
    const before = Math.max(0, t - 0.000001);
    return { ...light, color, intensity, position: interpolate(a.position, b.position, before), target: interpolate(a.target, b.target, before) };
  }
  return { ...light, position, target, color, intensity };
}

export function sampleLight(light: SceneLight, time: number, subject?: Vector3Value): SceneLight {
  const value = sampleKeys(light, time);
  if (value.kind !== "spot" || !value.follow || !subject) return value;
  const { mode, origin } = value.follow;
  const position = mode === "aim" ? value.position : {
    x: value.position.x + (subject.x - origin.x),
    y: value.position.y + (subject.y - origin.y),
    z: value.position.z + (subject.z - origin.z),
  };
  return { ...value, position, target: { ...subject } };
}
