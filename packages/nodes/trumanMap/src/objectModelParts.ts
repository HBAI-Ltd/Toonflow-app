import { part, beam, groundModelParts, type ModelPart, type Triple } from "./assetModelParts";
import type { ModelDefinition } from "./modelGeometry";

export const objectColors = { body: "#929da3", frame: "#38454d", wood: "#987653", edge: "#c4c1ac", glass: "#8ca9b2", light: "#f1dba0", accent: "#bd7752" };
export function objectCode(design: number) { return { frame: Math.floor(design / 8), layout: Math.floor(design / 2) % 4, joint: design % 2 }; }
export function objectBox(parts: ModelPart[], name: string, x: number, y: number, z: number, width: number, height: number, depth: number, color = objectColors.body, rotation: Triple = [0, 0, 0]) { parts.push(part(name, "box", color, [x, y, z], [width, height, depth], rotation)); }
export function objectCylinder(parts: ModelPart[], name: string, x: number, y: number, z: number, width: number, height: number, depth = width, color = objectColors.frame, rotation: Triple = [0, 0, 0]) { parts.push(part(name, "cylinder", color, [x, y, z], [width, height, depth], rotation)); }
export function objectBeam(parts: ModelPart[], name: string, start: Triple, end: Triple, width = 0.06, color = objectColors.frame) { parts.push(beam(name, color, start, end, width)); }
export function objectGrid(parts: ModelPart[], name: string, count: number, center: Triple, span: number, size: Triple, axis: "x" | "z" = "x", color = objectColors.wood) {
  for (let index = 0; index < count; index++) { const position = [...center] as Triple; position[axis === "x" ? 0 : 2] += (index / Math.max(1, count - 1) - 0.5) * span; parts.push(part(`${name}${index + 1}`, "box", color, position, size)); }
}

// 五种承力方式分别改变受力骨架，不用附加装饰件代表设计差异。
export function objectFrame(parts: ModelPart[], mode: number, width: number, depth: number, height: number, joint: number) {
  const x = width * 0.42, z = depth * 0.4;
  if (mode === 0) {
    for (const side of [-1, 1]) for (const end of [-1, 1]) objectBox(parts, "独立支足", side * x, height / 2, end * z, 0.09, height, 0.09, objectColors.frame);
  } else if (mode === 1) {
    for (const side of [-1, 1]) { objectBox(parts, "门式侧架立柱", side * x, height / 2, 0, 0.11, height, 0.12, objectColors.frame); objectBox(parts, "门架横足", side * x, 0.055, 0, 0.16, 0.11, depth, objectColors.frame); objectBox(parts, "门架托梁", side * x, height - 0.05, 0, 0.13, 0.1, depth, objectColors.frame); }
  } else if (mode === 2) {
    for (const side of [-1, 1]) { objectBox(parts, "承重侧板", side * x, height / 2, 0, 0.075, height, depth * 0.88, objectColors.wood); objectBox(parts, "侧板外伸足", side * x, 0.04, 0, 0.24, 0.08, depth, objectColors.frame); }
  } else if (mode === 3) {
    objectCylinder(parts, "中央承重柱", 0, height / 2, 0, 0.18, height);
    for (let index = 0; index < 4; index++) { const angle = index * Math.PI / 2; objectBeam(parts, "放射底足", [0, 0.08, 0], [Math.cos(angle) * x, 0.045, Math.sin(angle) * z], 0.09); }
    objectCylinder(parts, "柱头托盘", 0, height - 0.045, 0, Math.min(width, depth) * 0.7, 0.09);
  } else {
    for (const side of [-1, 1]) { objectBox(parts, "后置承重脊", side * x, height / 2, z, 0.1, height, 0.12, objectColors.frame); objectBox(parts, "悬臂底轨", side * x, 0.045, 0, 0.12, 0.09, depth, objectColors.frame); objectBeam(parts, "前伸悬臂", [side * x, height * 0.45, z], [side * x, height, -z], 0.09); }
  }
  if (joint === 0) {
    for (const end of [-1, 1]) objectBox(parts, "贯通横梁", 0, height * 0.72, end * z, width * 0.88, 0.075, 0.075, objectColors.frame);
    objectBox(parts, "纵向连接梁", 0, height * 0.35, 0, 0.075, 0.075, depth * 0.88, objectColors.frame);
  } else {
    objectBeam(parts, "交叉承力撑", [-x, 0.12, z], [x, height * 0.83, -z], 0.055);
    objectBeam(parts, "交叉承力撑", [x, 0.12, z], [-x, height * 0.83, -z], 0.055);
    objectBox(parts, "斜撑中心接头", 0, height * 0.47, 0, 0.15, 0.13, 0.15, objectColors.edge);
  }
}

export function objectPanel(parts: ModelPart[], name: string, center: Triple, width: number, height: number, columns: number, color = objectColors.frame) {
  const [x, y, z] = center;
  const pitch = width / columns, surround = Math.min(pitch, height) * .085;
  parts.push(part(name + "外壳", "box", color, center, [width, height, .07], [0, 0, 0], { bevel: Math.min(.022, surround) }));
  for (let i = 0; i < columns; i++) {
    const cx = x + (i - (columns - 1) / 2) * pitch;
    parts.push(part(name + "嵌边", "box", objectColors.frame, [cx, y, z - .041], [pitch * .86, height * .8, .021], [0, 0, 0], { bevel: Math.min(.008, surround) }),
      part(name + "功能单元", "box", objectColors.glass, [cx, y, z - .053], [pitch * .86 - surround, height * .8 - surround, .006], [0, 0, 0], { roughness: .22, bevel: .002 }));
  }
}

export function finishObjectModel(name: string, parts: ModelPart[], finishEdges = false): ModelDefinition {
  if (finishEdges) parts = parts.map(item => {
    if (item.shape !== "box" || item.bevel !== undefined || item.opacity !== undefined) return item;
    const thickness = Math.min(item.scale.x, item.scale.y, item.scale.z);
    return thickness < .005 ? item : { ...item, bevel: Math.min(.018, thickness * .065) };
  });
  return { name, parts: groundModelParts(parts) };
}
