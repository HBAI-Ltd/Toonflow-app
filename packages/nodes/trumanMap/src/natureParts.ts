import { CatmullRomCurve3, Euler, IcosahedronGeometry, Quaternion, Vector3 } from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { mergedWalls, wallSpecs, type MergedWall } from "./roofRegistry";
import { beam, groundModelParts, part } from "./assetModelParts";
import type { ModelPart, Triple } from "./assetModelParts";

const lobePoints: Triple[] = [[-1, 1.618, 0], [1, 1.618, 0], [-1, -1.618, 0], [1, -1.618, 0], [0, -1, 1.618], [0, 1, 1.618], [0, -1, -1.618], [0, 1, -1.618], [1.618, 0, -1], [1.618, 0, 1], [-1.618, 0, -1], [-1.618, 0, 1]];
const lobeFaces = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1];

const divisor = Math.hypot(1, 1.618) * 2;
const lobeVertices = lobePoints.map(([x, y, z]) => ({ x: x / divisor, y: y / divisor, z: z / divisor }));

export function lobe(name: string, color: string, position: Triple, scale: Triple, rotation: Triple = [0, 0, 0]): ModelPart {
  return part(name, "mesh", color, position, scale, rotation, { vertices: lobeVertices.map(point => ({ ...point })), indices: [...lobeFaces] });
}

// 维持原本三轴外径。附着物依赖原有的 12 个顶点，组装或合并时才细分。
function roundedLobe(detail: number) {
  const source = new IcosahedronGeometry(1.618 / divisor, detail);
  source.deleteAttribute("uv");
  const geometry = mergeVertices(source);
  const positions = geometry.getAttribute("position");
  const vertices = Array.from({ length: positions.count }, (_, i) => ({ x: positions.getX(i), y: positions.getY(i), z: positions.getZ(i) }));
  const indices = Array.from(geometry.index!.array);
  source.dispose();
  geometry.dispose();
  return { vertices, indices };
}

// 叶片正反面分开存，避免逆序三角形共享顶点时抵消法线。
function leafSurface(points: Triple[], front: number[]) {
  const indices = [...front];
  for (let i = 0; i < front.length; i += 3) indices.push(front[i + 2]! + points.length, front[i + 1]! + points.length, front[i]! + points.length);
  return { vertices: [...points, ...points].map(([x, y, z]) => ({ x, y, z })), indices };
}

const baseLeaf = leafSurface([[0, 0, 0], [-0.5, 0.45, 0], [0, 1, 0.06], [0.5, 0.45, 0], [0, 0.48, 0.14]], [0, 4, 1, 1, 4, 2, 2, 4, 3, 3, 4, 0]);
// 让枝条、茎秆和肢体沿骨架逐渐收细。截面随切线平行移动，弯折处不会突然扭转。
export function organicSweep(name: string, color: string, path: Triple[], radii: number[]): ModelPart {
  const curve = new CatmullRomCurve3(path.map(p => new Vector3(...p)));
  const steps = (path.length - 1) * 4, sides = 12;
  const vertices: NonNullable<ModelPart["vertices"]> = [], indices: number[] = [];
  const axis = new Vector3(), normal = new Vector3(), across = new Vector3(), point = new Vector3();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, segment = Math.min(path.length - 2, Math.floor(i / 4));
    const radius = radii[segment]! + (radii[segment + 1]! - radii[segment]!) * (i / 4 - segment);
    const center = curve.getPoint(t), tangent = curve.getTangent(t);
    if (!i) normal.set(Math.abs(tangent.x) < .85 ? 1 : 0, Math.abs(tangent.x) < .85 ? 0 : 1, 0).projectOnPlane(tangent).normalize();
    else normal.applyQuaternion(new Quaternion().setFromUnitVectors(axis, tangent));
    axis.copy(tangent);
    across.crossVectors(axis, normal);
    for (let j = 0; j < sides; j++) {
      const angle = 2 * Math.PI * j / sides;
      point.copy(center).addScaledVector(normal, radius * Math.cos(angle)).addScaledVector(across, radius * Math.sin(angle));
      vertices.push({ x: point.x, y: point.y, z: point.z });
      if (i === 0) continue;
      const a = (i - 1) * sides + j, b = (i - 1) * sides + (j + 1) % sides;
      indices.push(a, b, a + sides, b, b + sides, a + sides);
    }
  }
  const end = steps * sides;
  for (let i = 1; i < sides - 1; i++) indices.push(0, i + 1, i, end, end + i, end + i + 1);
  return part(name, "mesh", color, [0, 0, 0], [1, 1, 1], [0, 0, 0], { vertices, indices });
}

export function taperedBranch(name: string, color: string, start: Triple, end: Triple, width: number) {
  // ACT: 微型附肢沿用直杆，防止细小端面在写入坐标时退化。
  if (width < .003 || Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]) < .003) return beam(name, color, start, end, width);
  const height = end[1] - start[1], lean = Math.min(width * .4, Math.abs(height) * .06);
  const middle: Triple = [(start[0] + end[0]) / 2 + lean, start[1] + height * .42, (start[2] + end[2]) / 2 - lean];
  return organicSweep(name, color, [start, middle, end], [width * .7, width * .48, width * .3]);
}

function bladeSurface(petal: boolean) {
  const points: Triple[] = [[0, 0, 0]], faces: number[] = [];
  // 叶片沿主脉反弯，花瓣在靠近外缘处最宽，两侧向内卷，末端向外翻。
  const widths = petal ? [.09, .19, .29, .39, .46, .5, .48, .41, .31, .18] : [.12, .26, .38, .46, .50, .49, .43, .33, .21, .1];
  const across = [-1, -.43, 0, .43, 1];
  for (const [row, w] of widths.entries()) {
    const t = (row + 1) / (widths.length + 1), arch = Math.sin(t * Math.PI);
    for (const u of across) {
      const x = u * w + .025 * arch * (2 * t - 1);
      const y = t - u * u * w * (petal ? .055 : .025);
      const z = petal ? .105 * arch - .145 * t * t - .19 * u * u * w : .06 * t + arch * (.11 - .145 * Math.abs(u) + .04 * u * (t - .5));
      const i = points.length;
      points.push([x, y, z]);
      if (u === -1) continue;
      if (!row) faces.push(0, i, i - 1);
      else faces.push(i - 6, i - 5, i - 1, i - 1, i - 5, i);
    }
  }
  const tip = points.length;
  points.push([0, 1, petal ? -.145 : .06]);
  for (let i = tip - 5; i < tip - 1; i++) faces.push(i, i + 1, tip);
  return leafSurface(points, faces);
}

const curvedLeaf = bladeSurface(false);
const cuppedPetal = bladeSurface(true);

export function flowerPetals(count: number, root: Triple, width: number, length: number, tilt: number, color: string, offset = 0) {
  return combineMeshes("完整花冠", color, Array.from({ length: count }, (_, i) => {
    const angle = offset + i * 360 / count;
    const rotation = new Euler((tilt + 3 * Math.sin(i * 4)) * Math.PI / 180, angle * Math.PI / 180, .055 * Math.sin(i * 2), "YXZ").reorder("XYZ");
    return part("内卷花瓣", "mesh", color, root, [width, length * (1 + .035 * Math.cos(i * 2)), width],
      [rotation.x, rotation.y, rotation.z].map(a => a * 180 / Math.PI) as Triple, cuppedPetal);
  }));
}
const smoothLobe = roundedLobe(7);
const clusterLobe = roundedLobe(3);

// 树冠外缘随方位起伏，避免一整棵树重复光滑球体。采样只依赖当前枝序。
export function foliage(center: Triple, scale: Triple, phase: number) {
  const vertices = clusterLobe.vertices.map(({ x, y, z }) => {
    const radial = .95 + .15 * Math.sin(13 * x + 7 * y + phase) * Math.sin(11 * z + phase) + .08 * Math.cos(21 * y - 7 * z + phase);
    return { x: x * radial + .15 * y, y: y * radial + .055 * Math.sin(16 * z + phase), z: z * radial };
  });
  return part("不规则叶簇", "mesh", "#789568", center, scale, [0, 0, 0], { vertices, indices: clusterLobe.indices });
}

function refinedSurface(item: ModelPart, clustered = false) {
  // 仅替换完整模板。裁过面或改过顶点的网格保留自己的形状和索引。
  const { vertices, indices } = item;
  if (!vertices || !indices) return;
  const isLeaf = vertices.length === baseLeaf.vertices.length;
  const points = isLeaf ? baseLeaf.vertices : lobeVertices;
  const faces = isLeaf ? baseLeaf.indices : lobeFaces;
  if (vertices.length !== points.length || indices.length !== faces.length) return;
  if (vertices.some(({ x, y, z }, i) => x !== points[i]!.x || y !== points[i]!.y || z !== points[i]!.z)) return;
  if (indices.some((value, i) => value !== faces[i])) return;
  // ACT: 合并会把缩放烘焙进顶点，毫米级小构件沿用原网格，防止细分后产生退化面。
  if (clustered && Math.min(item.scale.x, item.scale.y, item.scale.z) < (isLeaf ? .005 : .003)) return;
  return isLeaf ? curvedLeaf : clustered ? clusterLobe : smoothLobe;
}

export function groundParts(parts: ModelPart[]) {
  for (const item of parts) {
    const refined = refinedSurface(item);
    if (!refined) continue;
    item.vertices = refined.vertices.map(point => ({ ...point }));
    item.indices = [...refined.indices];
  }
  return groundModelParts(parts);
}

export function leaf(name: string, color: string, position: Triple, width: number, length: number, rotation: Triple = [0, 0, 0], rotationOrder: "XYZ" | "YXZ" = "XYZ"): ModelPart {
  if (rotationOrder === "YXZ") {
    const angles = new Euler(...rotation.map(value => value * Math.PI / 180) as Triple, "YXZ").reorder("XYZ");
    rotation = [angles.x, angles.y, angles.z].map(value => value * 180 / Math.PI) as Triple;
  }
  return part(name, "mesh", color, position, [width, length, width], rotation, { vertices: baseLeaf.vertices.map(point => ({ ...point })), indices: [...baseLeaf.indices] });
}

export function needle(name: string, color: string, start: Triple, end: Triple, width: number): ModelPart {
  const frame = beam(name, color, start, end, width);
  return { ...frame, shape: "mesh", vertices: [{ x: -0.5, y: -0.5, z: -0.5 }, { x: 0.5, y: -0.5, z: -0.5 }, { x: 0.5, y: -0.5, z: 0.5 }, { x: -0.5, y: -0.5, z: 0.5 }, { x: 0, y: 0.5, z: 0 }], indices: [0, 1, 2, 0, 2, 3, 0, 4, 1, 1, 4, 2, 2, 4, 3, 3, 4, 0] };
}

export function combineMeshes(name: string, color: string, pieces: ModelPart[]): ModelPart {
  const vertices: { x: number; y: number; z: number }[] = [];
  const indices: number[] = [];
  const walls: MergedWall[] = [];
  for (const item of pieces) {
    const surface = refinedSurface(item, true) ?? item;
    const offset = vertices.length;
    const rotation = new Quaternion().setFromEuler(new Euler(...[item.rotation.x, item.rotation.y, item.rotation.z].map(value => value * Math.PI / 180) as Triple));
    const spec = wallSpecs.get(item), min: Triple = [Infinity, Infinity, Infinity], max: Triple = [-Infinity, -Infinity, -Infinity];
    const result = new Vector3();
    for (const point of surface.vertices!) {
      result.set(point.x * item.scale.x, point.y * item.scale.y, point.z * item.scale.z).applyQuaternion(rotation).add(item.position);
      vertices.push({ x: result.x, y: result.y, z: result.z });
      if (spec) { min[0] = Math.min(min[0], result.x); min[1] = Math.min(min[1], result.y); min[2] = Math.min(min[2], result.z); max[0] = Math.max(max[0], result.x); max[1] = Math.max(max[1], result.y); max[2] = Math.max(max[2], result.z); }
    }
    for (const index of surface.indices!) indices.push(index + offset);
    // 带洞口登记的墙板被合并后保留洞口信息，供建筑生成后补门窗外框
    if (spec) { const dir = new Vector3(1, 0, 0).applyQuaternion(rotation); walls.push({ spec, min, max, dirX: [dir.x, dir.y, dir.z] }); }
  }
  const merged = part(name, "mesh", color, [0, 0, 0], [1, 1, 1], [0, 0, 0], { vertices, indices });
  if (walls.length) mergedWalls.set(merged, walls);
  return merged;
}

export function cap(name: string, color: string, position: Triple, radius: number, height: number, kind: number): ModelPart {
  const profiles = [
    [[0, .24], [.29, .21], [.7, .09], [.9, .025], [.98, .045], [1, .1], [.975, .22], [.91, .4], [.8, .57], [.67, .7], [.46, .82], [.23, .885], [0, .9]],
    [[0, .18], [.45, .12], [.89, .012], [1, .025], [.94, .105], [.81, .23], [.54, .7], [.38, .875], [.23, .958], [0, 1]],
    [[0, .08], [.62, .05], [.9, .018], [.985, .025], [1, .06], [.93, .13], [.78, .22], [.54, .3], [.25, .31], [0, .28]],
    [[0, 0], [0.45, 0.08], [0.85, 0.7], [1, 1], [0.9, 1], [0.73, 0.63], [0.4, 0.1], [0, 0.1]],
    [[0, .15], [.55, .12], [.82, .04], [1, 0], [.85, .11], [.7, .24], [.71, .42], [.8, .6], [.78, .76], [.65, .9], [.41, .975], [0, 1]],
    [[0, .1], [.5, .06], [.78, 0], [.88, .06], [.97, .29], [1, .48], [.94, .68], [.8, .84], [.62, .97], [.4, 1], [.2, .96], [0, .85]],
    [[0, .12], [.35, .2], [.8, 0], [.92, .09], [1, .35], [.93, .66], [.8, .9], [.66, .83], [.5, .7], [.2, .77], [0, .8]],
  ];
  return part(name, "lathe", color, position, [1, 1, 1], [0, 0, 0], { profile: profiles[kind % profiles.length]!.map(([x, y]) => ({ x: x! * radius, y: y! * height })) });
}

export function basalLeaves(count: number, radius: number, color = "#78955b"): ModelPart[] {
  return Array.from({ length: count }, (_, index) => {
    const angle = index * Math.PI * 2 / count;
    const rotation = new Euler(35 * Math.PI / 180, Math.PI / 2 - angle, 0, "YXZ").reorder("XYZ");
    return leaf("基生叶", color, [Math.cos(angle) * radius * 0.15, 0.03, Math.sin(angle) * radius * 0.15], radius * 0.4, radius, [rotation.x, rotation.y, rotation.z].map(value => value * 180 / Math.PI) as Triple);
  });
}

export function groundStones(count: number, radius: number): ModelPart[] {
  return Array.from({ length: count }, (_, index) => {
    const angle = index * Math.PI * 2 / count;
    return lobe("地表伴生石", "#939a83", [Math.cos(angle) * radius, 0.09 + index % 2 * 0.015, Math.sin(angle) * radius], [0.27, 0.2 + index % 2 * 0.035, 0.21], [0, index * 31, 0]);
  });
}
