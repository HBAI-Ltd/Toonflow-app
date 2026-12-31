import { toRaw } from "vue";

// 拖动节点会让 Vue Flow 重算连线端点坐标。保存、协作和撤销都必须忽略这些显示字段。
export const nodeRuntimeFields = new Set(["computedPosition", "handleBounds", "selected", "dimensions", "isParent", "resizing", "dragging", "events", "initialized"]);
export const edgeRuntimeFields = new Set(["selected", "sourceNode", "targetNode", "sourceX", "sourceY", "targetX", "targetY", "events", "initialized"]);

export const nodeNonStructuralFields = new Set([...nodeRuntimeFields, "data"]);
export const edgeNonStructuralFields = new Set([...edgeRuntimeFields, "data"]);

// 快照只读原始对象，不让拖动时的响应式监听依赖整个画布。
export function persistentFields(element: object, runtimeFields: Set<string>) {
  const source = toRaw(element) as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const key in source) if (!runtimeFields.has(key)) result[key] = source[key];
  return result;
}
