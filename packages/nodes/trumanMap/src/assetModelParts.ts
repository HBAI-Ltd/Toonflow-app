import { CatmullRomCurve3, Euler, LineCurve3, Quaternion, TubeGeometry, Vector3 } from "three";
import type { ModelDefinition } from "./modelGeometry";
import type { AssetTheme, SceneAsset } from "./sceneDocument";
import { getAssetItemType } from "./assetMetadata";
import { pitchedRoofs } from "./roofRegistry";

export type ModelPart = ModelDefinition["parts"][number];
export type Triple = [number, number, number];

export function createTubeGeometry(value: ModelPart) {
  const points = value.path!.map(point => new Vector3(point.x, point.y, point.z));
  // 直管只需首尾两个截面，曲管按每段路径加密，落地计算和渲染共用同一条曲线。
  const straight = points.length === 2;
  const curve = straight ? new LineCurve3(points[0]!, points[1]!) : new CatmullRomCurve3(points, false, "centripetal");
  const segments = straight ? 1 : Math.max(3, points.length - 1) * 24;
  curve.arcLengthDivisions = Math.max(curve.arcLengthDivisions, segments * 2);
  return new TubeGeometry(curve, segments, value.radius ?? 0.08, 40, false);
}

export function verticalBounds(item: ModelPart): [number, number] {
  const rotation = new Quaternion().setFromEuler(new Euler(item.rotation.x * Math.PI / 180, item.rotation.y * Math.PI / 180, item.rotation.z * Math.PI / 180));
  const x = new Vector3(1, 0, 0).applyQuaternion(rotation).y * item.scale.x;
  const y = new Vector3(0, 1, 0).applyQuaternion(rotation).y * item.scale.y;
  const z = new Vector3(0, 0, 1).applyQuaternion(rotation).y * item.scale.z;
  const center = item.position.y;
  const radial = Math.hypot(x, z);
  if (item.shape === "box") { const radius = (Math.abs(x) + Math.abs(y) + Math.abs(z)) / 2; return [center - radius, center + radius]; }
  if (item.shape === "sphere") { const radius = Math.hypot(x, y, z) / 2; return [center - radius, center + radius]; }
  if (item.shape === "capsule") { const radius = (Math.hypot(x, y, z) + Math.abs(y)) / 4; return [center - radius, center + radius]; }
  if (item.shape === "cylinder") { const radius = (radial + Math.abs(y)) / 2; return [center - radius, center + radius]; }
  if (item.shape === "cone") return [center + Math.min(-y / 2 - radial / 2, y / 2), center + Math.max(-y / 2 + radial / 2, y / 2)];
  if (item.shape === "torus") { const radius = Math.hypot(x, y) * 0.35 + Math.hypot(x, y, z) * 0.15; return [center - radius, center + radius]; }
  if (item.shape === "lathe") return [center + Math.min(...item.profile!.map(point => point.y * y - point.x * radial)), center + Math.max(...item.profile!.map(point => point.y * y + point.x * radial))];
  if (item.shape === "extrude") return [center + Math.min(...item.profile!.map(point => point.x * x + point.y * y)) - Math.abs(z) * (item.depth ?? 0.2) / 2, center + Math.max(...item.profile!.map(point => point.x * x + point.y * y)) + Math.abs(z) * (item.depth ?? 0.2) / 2];
  if (item.shape === "mesh") {
    // 崩裂和切分仅裁掉索引，未引用的顶点不能作为落地点。
    const vertices = item.vertices!;
    let min = Infinity, max = -Infinity;
    for (const index of item.indices ?? vertices.keys()) {
      const point = vertices[index]!;
      const height = center + point.x * x + point.y * y + point.z * z;
      min = Math.min(min, height);
      max = Math.max(max, height);
    }
    return [min, max];
  }
  const geometry = createTubeGeometry(item);
  try {
    const attribute = geometry.getAttribute("position");
    let min = Infinity; let max = -Infinity;
    for (let index = 0; index < attribute.count; index++) { const height = center + attribute.getX(index) * x + attribute.getY(index) * y + attribute.getZ(index) * z; min = Math.min(min, height); max = Math.max(max, height); }
    return [min, max];
  } finally { geometry.dispose(); }
}

export function groundModelParts(parts: ModelPart[]): ModelPart[] {
  let bottom = Infinity;
  for (const item of parts) bottom = Math.min(bottom, verticalBounds(item)[0]);
  for (const item of parts) item.position = { ...item.position, y: item.position.y - bottom };
  return parts;
}

export function part(name: string, shape: ModelPart["shape"], color: string, position: Triple, scale: Triple, rotation: Triple = [0, 0, 0], details: Partial<ModelPart> = {}): ModelPart {
  return { name, shape, color, position: { x: position[0], y: position[1], z: position[2] }, scale: { x: scale[0], y: scale[1], z: scale[2] }, rotation: { x: rotation[0], y: rotation[1], z: rotation[2] }, roughness: 0.78, ...details };
}

export function asset(id: string, name: string, theme: AssetTheme, category: "建筑" | "道具" | "自然", parts: ModelPart[], details: Pick<SceneAsset, "itemType" | "state" | "variantOf"> = {}): SceneAsset {
  // ACT: 定义只依赖类型，实际创建/导出由 createModelGroup 校验，避免资产库与几何模块初始化循环。
  const value: SceneAsset = { id, name, theme, category, kind: "model", normalize: false, license: "内置", state: "原始", ...details, model: { name, parts } };
  value.itemType = getAssetItemType(value);
  return value;
}

export function ring(name: string, color: string, radius: number, thickness: number, y: number, depth: number, details: Partial<ModelPart> = {}): ModelPart {
  return part(name, "lathe", color, [0, y, 0], [1, 1, 1], [0, 0, 0], {
    profile: [{ x: radius - thickness, y: -depth / 2 }, { x: radius, y: -depth / 2 }, { x: radius, y: depth / 2 }, { x: radius - thickness, y: depth / 2 }, { x: radius - thickness, y: -depth / 2 }], ...details,
  });
}

export function pitchedRoof(name: string, color: string, width: number, depth: number, y: number, swept = false): ModelPart {
  const profile = swept ? [
    [-width / 2, 0.3], [-width * 0.38, 0.16], [0, 0.62], [width * 0.38, 0.16], [width / 2, 0.3], [width * 0.44, 0], [0, 0.43], [-width * 0.44, 0],
  ] : [[-width / 2, 0], [0, 0.65], [width / 2, 0], [width / 2, -0.12], [0, 0.48], [-width / 2, -0.12]];
  const roof = part(name, "extrude", color, [0, y, 0], [1, 1, 1], [0, 0, 0], { depth, profile: profile.map(([x, y]) => ({ x: x!, y: y! })) });
  pitchedRoofs.add(roof);
  return roof;
}

export function beam(name: string, color: string, start: Triple, end: Triple, width: number, depth = width): ModelPart {
  const direction = new Vector3(...end).sub(new Vector3(...start));
  const length = direction.length();
  const rotation = new Euler().setFromQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), direction.normalize()));
  return part(name, "box", color, [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2, (start[2] + end[2]) / 2], [width, length, depth], [rotation.x, rotation.y, rotation.z].map(value => value * 180 / Math.PI) as Triple);
}

export function crystal(name: string, color: string, position: Triple, scale: Triple, details: Partial<ModelPart> = {}): ModelPart {
  return part(name, "mesh", color, position, scale, [0, 0, 0], {
    vertices: [{ x: 0, y: 0.9, z: 0 }, { x: 0.5, y: 0, z: 0 }, { x: 0, y: 0, z: 0.5 }, { x: -0.5, y: 0, z: 0 }, { x: 0, y: 0, z: -0.5 }, { x: 0, y: -0.7, z: 0 }],
    indices: [0, 2, 1, 0, 3, 2, 0, 4, 3, 0, 1, 4, 5, 1, 2, 5, 2, 3, 5, 3, 4, 5, 4, 1], roughness: 0.24, metalness: 0.2, ...details,
  });
}
