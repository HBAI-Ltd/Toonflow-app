import { isDeepStrictEqual } from "node:util";
import { z } from "zod";

const id = z.string().min(1).max(1024);
const nodeId = id.refine(value => !/[\\/\0]/.test(value) && value !== "." && value !== "..");
const handle = z.string().max(1024).nullable();
const node = z.looseObject({
  id: nodeId, position: z.looseObject({ x: z.number(), y: z.number() }), parentNode: nodeId.nullish(),
});
const edge = z.looseObject({
  id, source: nodeId, target: nodeId, sourceHandle: handle.optional(), targetHandle: handle.optional(),
});
const canvas = z.looseObject({
  toonflowCanvas: z.literal(true), nodes: z.array(node), edges: z.array(edge),
  viewport: z.looseObject({ x: z.number(), y: z.number(), zoom: z.number().positive() }),
});

const field = z.string().min(1).refine(key => !["__proto__", "constructor", "prototype"].includes(key));
const edit = z.strictObject({
  id, path: z.array(field), before: z.json().optional(), after: z.json().optional(),
}).refine(({ id, path, before, after }) => {
  if (path.length) return path[0] !== "id" && (before !== undefined || after !== undefined);
  return (before !== undefined || after !== undefined) &&
    [before, after].every(item => item === undefined || (record(item) && item.id === id));
});
type Edit = z.infer<typeof edit>;

// 每条改动都基于同一个旧版本，不能先替换整个对象再改它的子字段。
function distinctPaths(edits: Edit[]) {
  const paths = edits.map(({ id, path }) => JSON.stringify([id, ...path]).slice(0, -1) + ",").sort();
  return paths.every((path, index) => !index || !path.startsWith(paths[index - 1]));
}

export const canvasDelta = z.strictObject({
  nodes: z.array(edit.refine(({ path, before, after }) => {
    if (!path.length) return before === undefined || after === undefined;
    if (path[0] === "position") return path.length === 1;
    if (path[0] === "data" && path[1] === "mediaTask") return path.length === 2;
    if (path[0] === "data" && path[1] === "outputs") return path.length <= 3;
    return true;
  })).refine(distinctPaths),
  edges: z.array(edit.refine(({ path }) => !path.length)).refine(distinctPaths),
  inputs: z.array(z.strictObject({ target: nodeId, targetHandle: handle, edgeIds: z.array(id) })).optional(),
}).refine(delta => delta.nodes.length + delta.edges.length > 0);
export type CanvasDelta = z.infer<typeof canvasDelta>;
type Edge = z.infer<typeof edge>;

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function stale(): never {
  throw Object.assign(new Error("画布内容已变化，请同步后重新操作"), { status: 409, code: "ESTALE" });
}

function apply<T extends { id: string }>(items: T[], edits: Edit[], schema: z.ZodType<T>) {
  const next = new Map(items.map(item => [item.id, item]));
  if (next.size !== items.length) stale();
  const changed = new Set<string>();
  for (const { id, path, before, after } of edits) {
    const item = next.get(id);
    if (!path.length) {
      if (!isDeepStrictEqual(item, before)) stale();
      if (after === undefined) next.delete(id);
      else next.set(id, schema.parse(after));
      continue;
    }
    if (!item) stale();
    // 只复制本次要修改的元素，后续校验失败时原画布和请求都保持不变。
    if (!changed.has(id)) {
      next.set(id, structuredClone(item));
      changed.add(id);
    }
    let parent: unknown = next.get(id);
    for (const key of path.slice(0, -1)) {
      if (!record(parent) || !Object.hasOwn(parent, key)) stale();
      parent = parent[key];
    }
    if (!record(parent)) stale();
    const key = path[path.length - 1];
    const current = Object.hasOwn(parent, key) ? parent[key] : undefined;
    // 多个页面挂载同一插件可能同时补齐相同的默认端口。相同结果无需再写，也不构成冲突。
    if (isDeepStrictEqual(current, after)) continue;
    if (!isDeepStrictEqual(current, before)) stale();
    if (after === undefined) delete parent[key];
    else parent[key] = after;
  }
  for (const id of changed) schema.parse(next.get(id));
  return next;
}

function port(edge: { target: string; targetHandle?: string | null }) {
  return JSON.stringify([edge.target, edge.targetHandle]);
}

function checkEdges(previous: Edge[], edges: Map<string, Edge>, nodes: Map<string, unknown>, delta: CanvasDelta) {
  // 插件在客户端判定端口能否多连，提交时核对它判定时所见的占用集合。
  const occupied = Map.groupBy(previous, port);
  const verified = new Set<string>();
  for (const input of delta.inputs ?? []) {
    const key = port(input);
    const ids = (occupied.get(key) ?? []).map(item => item.id);
    if (!isDeepStrictEqual(ids.sort(), [...input.edgeIds].sort())) stale();
    verified.add(key);
  }
  const old = new Map(previous.map(item => [item.id, item]));
  const seen = new Set<string>();
  for (const item of edges.values()) {
    const { source, sourceHandle, target, targetHandle } = item;
    if (!nodes.has(source) || !nodes.has(target)) stale();
    const signature = JSON.stringify([source, sourceHandle, target, targetHandle]);
    if (seen.has(signature)) stale();
    seen.add(signature);
    const before = old.get(item.id);
    if (before && before.source === source && before.sourceHandle === sourceHandle && before.target === target && before.targetHandle === targetHandle) continue;
    const key = port(item);
    if (!verified.has(key) && occupied.get(key)?.some(edge => edge.id !== item.id)) stale();
  }
}

export function applyDelta(document: unknown, delta: CanvasDelta) {
  const original = canvas.parse(document);
  const nodes = apply(original.nodes, delta.nodes, node);
  const edges = apply(original.edges, delta.edges, edge);
  // 并发删除分组、移动子节点时不能留下不存在的父节点或形成包含环。
  const checked = new Set<string>();
  for (const item of nodes.values()) {
    const path = new Set<string>();
    let current = item;
    while (current.parentNode && !checked.has(current.id)) {
      if (path.has(current.id)) stale();
      path.add(current.id);
      current = nodes.get(current.parentNode) ?? stale();
    }
    for (const id of path) checked.add(id);
  }
  checkEdges(original.edges, edges, nodes, delta);
  return { ...original, nodes: [...nodes.values()], edges: [...edges.values()] };
}
