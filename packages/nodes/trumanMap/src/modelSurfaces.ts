import {
  BoxGeometry, BufferGeometry, CapsuleGeometry, ConeGeometry, CylinderGeometry, ExtrudeGeometry, Float32BufferAttribute,
  LatheGeometry, Shape, SphereGeometry, TorusGeometry, Vector2, Vector3,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { createTubeGeometry, type ModelPart } from "./assetModelParts";

const circleSegments = 128;
const bevelSegments = 10;

export function partGeometry(part: ModelPart, flatSegments = 1): BufferGeometry {
  if (part.bevel) {
    const { x, y, z } = part.scale;
    const radius = Math.min(part.bevel, Math.min(x, y, z) * 0.499);
    // 先以米构造圆角再换回单位几何，保持原部件矩阵、实例与局部编辑的尺寸约定。
    if (part.shape === "box") {
      // 窄小的倒棱只需形成连续高光，靠垫与大曲率外壳保留圆润的横截面。
      const segments = radius <= Math.min(x, y, z) * .07 ? 2 : 6;
      return new RoundedBoxGeometry(x, y, z, segments, radius).scale(1 / x, 1 / y, 1 / z);
    }
    const r = Math.min(x, z) / 2, h = y / 2;
    const profile = [new Vector2(0, -h)];
    for (const side of [-1, 1]) for (let i = 0; i <= bevelSegments; i++) {
      const angle = (side < 0 ? i - bevelSegments : i) * Math.PI / (2 * bevelSegments);
      profile.push(new Vector2(r - radius + radius * Math.cos(angle), side * (h - radius) + radius * Math.sin(angle)));
    }
    profile.push(new Vector2(0, h));
    return latheGeometry(profile, circleSegments).scale(0.5 / r, 1 / y, 0.5 / r);
  }
  if (part.shape === "sphere") return new SphereGeometry(0.5, 80, 48);
  if (part.shape === "cylinder") return new CylinderGeometry(0.5, 0.5, 1, circleSegments, flatSegments);
  if (part.shape === "cone") return new ConeGeometry(0.5, 1, circleSegments, flatSegments);
  if (part.shape === "torus") return new TorusGeometry(0.35, 0.15, 40, circleSegments);
  if (part.shape === "capsule") return new CapsuleGeometry(0.25, 0.5, 22, 80);
  if (part.shape === "lathe") return latheGeometry(part.profile!.map(point => new Vector2(point.x, point.y)), circleSegments);
  if (part.shape === "extrude") return extrudeGeometry(part.profile!.map(point => new Vector2(point.x, point.y)), part.depth ?? 0.2);
  if (part.shape === "tube") return createTubeGeometry(part);
  if (part.shape === "mesh") return meshGeometry(part);
  return new BoxGeometry(1, 1, 1, flatSegments, flatSegments, flatSegments);
}

// 同一顶点处，只有共边且夹角小于 55° 的面才共用法线。用原索引判定连接，
// 避免按距离焊接时把薄板正反面、叶片或相接的独立构件连在一起。
const creaseCos = Math.cos(55 * Math.PI / 180);

function meshGeometry(part: ModelPart) {
  const geometry = new BufferGeometry();
  const vertices = part.vertices!;
  const source = part.indices;
  if (!source) {
    geometry.setAttribute("position", new Float32BufferAttribute(vertices.flatMap(p => [p.x, p.y, p.z]), 3));
    geometry.computeVertexNormals();
    return geometry;
  }

  const parents = new Uint32Array(source.length);
  function root(i: number) {
    while (parents[i] !== i) {
      parents[i] = parents[parents[i]!]!;
      i = parents[i]!;
    }
    return i;
  }
  const edge = new Map<number, number>();
  const normals = new Float32Array(source.length);
  const weights = new Float32Array(source.length);
  const next = (corner: number) => corner % 3 === 2 ? corner - 2 : corner + 1;
  const ab = new Vector3(), ac = new Vector3(), normal = new Vector3(), other = new Vector3();
  for (let face = 0; face < source.length; face += 3) {
    const a = vertices[source[face]!]!, b = vertices[source[face + 1]!]!, c = vertices[source[face + 2]!]!;
    normal.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a));
    // 按顶角加权，避免斜切三角形的长边和对角线方向影响曲面明暗。
    const area = normal.length(), dot = ab.dot(ac);
    const angleA = Math.atan2(area, dot), angleB = Math.atan2(area, ab.lengthSq() - dot);
    weights[face] = angleA;
    weights[face + 1] = angleB;
    weights[face + 2] = Math.PI - angleA - angleB;
    normal.normalize().toArray(normals, face);
    for (let corner = face; corner < face + 3; corner++) parents[corner] = corner;
    for (let corner = face; corner < face + 3; corner++) {
      const from = source[corner]!, to = source[next(corner)]!;
      const opposite = edge.get(to * vertices.length + from);
      if (opposite !== undefined && normal.dot(other.fromArray(normals, opposite - opposite % 3)) > creaseCos) {
        parents[root(corner)] = root(next(opposite));
        parents[root(next(corner))] = root(opposite);
      }
      edge.set(from * vertices.length + to, corner);
    }
  }

  const positions: number[] = [], sums: number[] = [];
  const slots = new Int32Array(source.length).fill(-1);
  const indices = source.map((vertex, corner) => {
    const group = root(corner);
    if (slots[group]! < 0) {
      const { x, y, z } = vertices[vertex]!;
      slots[group] = positions.length / 3;
      positions.push(x, y, z);
      sums.push(0, 0, 0);
    }
    const offset = slots[group]! * 3, face = corner - corner % 3;
    for (let axis = 0; axis < 3; axis++) sums[offset + axis]! += normals[face + axis]! * weights[corner]!;
    return slots[group]!;
  });
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(sums, 3));
  geometry.setIndex(indices);
  geometry.normalizeNormals();
  return geometry;
}

function latheGeometry(points: Vector2[], segments: number) {
  // 在杯口、轮毂等转折处分开轮廓两侧的法线，圆周方向仍连续。
  points = points.filter((point, i) => !i || !point.equals(points[i - 1]!));
  const profile: Vector2[] = [];
  const before = new Vector2(), after = new Vector2();
  for (const [i, point] of points.entries()) {
    profile.push(point);
    if (!i || i === points.length - 1) continue;
    before.subVectors(point, points[i - 1]!).normalize();
    after.subVectors(points[i + 1]!, point).normalize();
    if (before.dot(after) < creaseCos) profile.push(point);
  }
  const geometry = new LatheGeometry(profile, segments);
  geometry.normalizeNormals();
  if (profile.length === points.length && points.every(point => point.x > 0)) return geometry;
  // 跳过硬边处的重复轮廓点，避免引入零面积面及额外的面数开销。
  const indices: number[] = [];
  for (let i = 0; i < segments; i++) for (let j = 0; j < profile.length - 1; j++) {
    if (profile[j] === profile[j + 1]) continue;
    const a = i * profile.length + j, b = a + profile.length;
    if (profile[j]!.x > 0) indices.push(a, b, a + 1);
    if (profile[j + 1]!.x > 0) indices.push(b + 1, a + 1, b);
  }
  geometry.setIndex(indices);
  return geometry;
}

function extrudeGeometry(points: Vector2[], depth: number) {
  const geometry = new ExtrudeGeometry(new Shape(points), { depth, steps: 1, bevelEnabled: false, curveSegments: 1 });
  // 仅平滑拱券等连续曲边的侧壁。端面、齿尖和轮廓拐角保留硬边。
  const side = geometry.groups.find(group => group.materialIndex === 1);
  if (side) {
    const positions = geometry.getAttribute("position"), normals = geometry.getAttribute("normal");
    const corners = new Map<string, number[]>();
    for (let i = side.start; i < side.start + side.count; i++) {
      const key = positions.getX(i) + "/" + positions.getY(i);
      const group = corners.get(key);
      if (group) group.push(i);
      else corners.set(key, [i]);
    }
    const left = new Vector3(), right = new Vector3();
    for (const indices of corners.values()) {
      left.fromBufferAttribute(normals, indices[0]!);
      right.fromBufferAttribute(normals, indices.at(-1)!);
      if (left.dot(right) < Math.cos(Math.PI / 6)) continue;
      left.add(right).normalize();
      for (const i of indices) normals.setXYZ(i, left.x, left.y, left.z);
    }
  }
  return geometry.translate(0, 0, -depth / 2);
}
