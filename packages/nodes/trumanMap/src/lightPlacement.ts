import { translate, markMessages } from "@toonflow/i18n/vue";
import type { SceneLight, Vector3Value } from "./sceneDocument";
import type { SceneViewport } from "./sceneViewport";

export const lightNames = markMessages({ spot: "聚光灯", point: "点光源", area: "面光源", directional: "平行光" } as const);
export type LightKind = keyof typeof lightNames;

export const lightPresets = markMessages([
  { id: "threePoint", name: "三点布光", count: 3, description: "暖色主光、冷色补光和背后轮廓光，适合人物对话" },
  { id: "rembrandt", name: "伦勃朗", count: 2, description: "高位暖光从斜前方照向脸颊，暗侧保留少量冷光" },
  { id: "butterfly", name: "蝴蝶光", count: 2, description: "正前方高位主光搭配低位柔光，突出颧骨和鼻下阴影" },
  { id: "split", name: "分割光", count: 1, description: "单灯从侧面贴近眼睛高度照射，强化面部明暗分界" },
  { id: "neon", name: "冷暖霓虹", count: 2, description: "青蓝侧光与玫红逆光交错，适合夜街和舞台" },
  { id: "moonlight", name: "月夜逆光", count: 2, description: "高位蓝色逆光勾出肩线，前方微弱柔光保留面部细节" },
] as const);
export type LightPreset = typeof lightPresets[number]["id"];

// 以当前视角的左右和地面朝向布灯，俯视时也保持灯架直立。坐标为世界空间，之后移动视角不带走灯具。
export function placeLights(kind: LightKind | LightPreset, viewport: SceneViewport, target: Vector3Value, existing: SceneLight[], subjectId?: string): SceneLight[] {
  const view = viewport.getEditorView();
  const dx = view.position.x - view.target.x, dz = view.position.z - view.target.z;
  const length = Math.hypot(dx, dz);
  const frontX = length ? dx / length : 0, frontZ = length ? dz / length : 1;
  const canShadow = !existing.some(light => light.kind === "spot" && light.shadow);
  function place(right: number, up: number, front: number) {
    return {
      x: target.x + right * frontZ + front * frontX,
      y: target.y + up,
      z: target.z - right * frontX + front * frontZ,
    };
  }
  function base(name: string, position: Vector3Value, intensity: number, color = "#fff2de") {
    const label = translate(name);
    let index = 1;
    while (existing.some(light => light.name === `${label} ${index}`)) index++;
    return { id: crypto.randomUUID(), name: `${label} ${index}`, enabled: true, color, position, intensity };
  }
  const spot = { kind: "spot", target, distance: 12, angle: 58, penumbra: 0.55, shadow: canShadow } as const;
  const area = { kind: "area", target } as const;
  const side = existing.length % 2 ? -1 : 1;
  switch (kind) {
    case "threePoint": return [
      fit({ ...base("主光", place(-2.4 * side, 2.1, 2.6), 48, "#ffdfb3"), ...spot }),
      fit({ ...base("补光", place(2.5 * side, 1, 2), 6, "#c7e1ff"), ...area, width: 3, height: 2 }),
      fit({ ...base("轮廓光", place(side, 2.4, -2.8), 42, "#fff1d5"), ...spot, shadow: false, angle: 44 }),
    ];
    case "rembrandt": return [
      fit({ ...base("斜上主光", place(-2.8 * side, 2.6, 1.9), 64, "#ffcf98"), ...spot, angle: 46, penumbra: 0.38 }),
      fit({ ...base("暗侧补光", place(2.5 * side, 0.5, 2.1), 2.2, "#c0d6ff"), ...area, width: 2, height: 1.4 }),
    ];
    case "butterfly": return [
      fit({ ...base("正面高光", place(0, 2.7, 2.9), 52, "#fff1dd"), ...spot, angle: 60, penumbra: 0.8 }),
      fit({ ...base("低位柔光", place(0, -0.45, 2.1), 3.2, "#ffe6d0"), ...area, width: 2.4, height: 1 }),
    ];
    case "split": return [
      fit({ ...base("侧向主光", place(-3 * side, 0.2, 0), 38, "#e9f2ff"), ...spot, angle: 50, penumbra: 0.25 }),
    ];
    case "neon": return [
      fit({ ...base("青蓝侧光", place(-2.3 * side, 0.5, 1.8), 48, "#22cbff"), ...spot, angle: 66, penumbra: 0.65 }),
      fit({ ...base("玫红逆光", place(2.4 * side, 0.8, -1.6), 27, "#ff267e"), ...area, width: 0.8, height: 3 }),
    ];
    case "moonlight": return [
      fit({ ...base("月光", place(1.5 * side, 3.2, -3.6), 82, "#86b6ff"), ...spot, angle: 48, penumbra: 0.42 }),
      fit({ ...base("夜景柔光", place(-1.2 * side, 0.6, 3), 1.6, "#b3cced"), ...area, width: 2.8, height: 1.6 }),
    ];
  }
  const angle = existing.length * 2.4 - 0.7;
  const position = place(2.7 * Math.sin(angle), 2, 2.7 * Math.cos(angle));
  const name = lightNames[kind];
  switch (kind) {
    case "point": return [fit({ ...base(name, place(Math.sin(angle), 1.7, Math.cos(angle)), 14), kind, distance: 9 })];
    case "spot": return [fit({ ...base(name, position, 40), ...spot })];
    case "area": return [fit({ ...base(name, position, 14), kind, target, width: 3, height: 2 })];
    case "directional": return [fit({ ...base(name, position, 2), kind, target })];
  }

  // 近景收紧灯距，室内按首次遮挡让灯留在墙内。按平方衰减补偿局部光强，面光同步缩小发光面。
  function fit(light: SceneLight) {
    const { x, y, z } = light.position;
    const span = Math.hypot(view.position.x - target.x, view.position.y - target.y, view.position.z - target.z);
    const framing = span * Math.tan((view.fov ?? 50) * Math.PI / 360);
    const obstruction = light.kind !== "directional" ? viewport.sightBlocked(target, light.position, subjectId ? [subjectId] : []) : undefined;
    const clearance = obstruction === undefined ? 1 : (obstruction - 0.12) / Math.hypot(x - target.x, y - target.y, z - target.z);
    const scale = Math.max(0.12, Math.min(1, Math.max(0.3, framing / 6.5), clearance));
    const round = (value: number) => Math.round(value * 1000) / 1000;
    light.position = {
      x: round(target.x + (x - target.x) * scale),
      y: round(target.y + (y - target.y) * scale),
      z: round(target.z + (z - target.z) * scale),
    };
    if (light.kind === "area") {
      light.width = Math.round(light.width * scale * 10) / 10;
      light.height = Math.round(light.height * scale * 10) / 10;
      // 直接以地面布光时，让低位柔光的下沿贴地。地下场景不抬到地表。
      const ground = viewport.groundHeightAt(light.position.x, light.position.z);
      if (target.y >= ground) light.position.y = Math.max(light.position.y, round(ground + light.height / 2));
    } else if (light.kind !== "directional") {
      light.intensity = Math.round(light.intensity * scale ** 2 * 10) / 10;
      light.distance = Math.round(light.distance * scale * 10) / 10;
    }
    return light;
  }
}
