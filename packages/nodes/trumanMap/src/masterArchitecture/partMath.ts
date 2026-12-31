import { Euler, Quaternion, Vector3 } from "three";
import type { ModelPart } from "../assetModelParts";

export const DEG = Math.PI / 180;

export const quaternionOf = (value: ModelPart) => new Quaternion().setFromEuler(new Euler(value.rotation.x * DEG, value.rotation.y * DEG, value.rotation.z * DEG));

// 部件是否只绕竖轴旋转（含 180° 翻转写成 x/z 各 180° 的等价欧拉角）；返回偏航角（度）。
export function yawOf(value: ModelPart): number | undefined {
  const q = quaternionOf(value), up = new Vector3(0, 1, 0).applyQuaternion(q);
  if (up.y < .9999) return undefined;
  const forward = new Vector3(0, 0, 1).applyQuaternion(q);
  return Math.atan2(forward.x, forward.z) / DEG;
}
