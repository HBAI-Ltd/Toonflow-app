import axios from "axios";
import { isEqual } from "lodash-es";
import type { Edge, Node } from "@vue-flow/core";
import type { CollabRoom } from "./collab";
import { beforeMemberAction } from "./memberActions";

type Edit = { id: string; path: string[]; before?: unknown; after?: unknown };
type Input = { target: string; targetHandle: string | null; edgeIds: string[] };
export type CanvasDelta = { nodes: Edit[]; edges: Edit[]; inputs?: Input[] };
export type CanvasOperation = { operationId: string; identity: string; delta: CanvasDelta };
export type RoomDraft = { operations: CanvasOperation[]; copies: { label: string; text: string }[] };
export type CanvasCommit = CanvasOperation & { canvas: string; client: string; before: string; revision: string };
export type CanvasElements = { nodes: Node[]; edges: Edge[] };
type Receipt = { before: string; revision: string; duplicate: boolean };

const object = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

// 显示数据可能含插件装载时的默认值。只提交实际改动的字段，比较条件始终取服务端原值。
function fields(edits: Edit[], id: string, path: string[], saved: unknown, previous: unknown, current: unknown) {
  if (isEqual(previous, current) || isEqual(saved, current)) return;
  // 任务编号与状态、同一端口的类型与值不可分别接受不同用户的修改。
  const atomic = path[0] === "position" || (path[0] === "data" &&
    (path[1] === "mediaTask" || (path[1] === "outputs" && path.length === 3)));
  if (!atomic && object(saved) && object(previous) && object(current)) {
    for (const key of new Set([...Object.keys(previous), ...Object.keys(current)])) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
      fields(edits, id, [...path, key], saved[key], previous[key], current[key]);
    }
  } else edits.push({ id, path, before: saved, after: current });
}

export function canvasDelta(saved: CanvasElements, previous: CanvasElements, current: CanvasElements) {
  const delta: CanvasDelta = { nodes: [], edges: [] };
  for (const kind of ["nodes", "edges"] as const) {
    const disk = new Map(saved[kind].map(item => [item.id, item] as const));
    const before = new Map(previous[kind].map(item => [item.id, item] as const));
    for (const item of current[kind]) {
      const prior = before.get(item.id);
      // 改接时以整条旧边作条件，防止并发改源节点与端口而拼出不存在的组合。
      if (kind === "edges" && prior && !isEqual(prior, item) && !isEqual(disk.get(item.id), item)) {
        delta.edges.push({ id: item.id, path: [], before: disk.get(item.id), after: item });
      } else fields(delta[kind], item.id, [], disk.get(item.id), prior, item);
      before.delete(item.id);
    }
    for (const id of before.keys()) if (disk.has(id)) delta[kind].push({ id, path: [], before: disk.get(id) });
  }
  const connected = new Set(delta.edges.filter(edit => edit.after !== undefined).map(edit => edit.id));
  for (const { id, target, targetHandle = null } of current.edges) {
    if (!connected.has(id) || delta.inputs?.some(input => input.target === target && input.targetHandle === targetHandle)) continue;
    const edgeIds = saved.edges.filter(edge => edge.target === target && (edge.targetHandle ?? null) === targetHandle).map(edge => edge.id);
    (delta.inputs ??= []).push({ target, targetHandle, edgeIds });
  }
  return delta;
}

// 只应用服务端已校验的字段；数组、位置和新建元素整体替换。
export function applyCanvasDelta(document: CanvasElements, delta: CanvasDelta) {
  for (const kind of ["nodes", "edges"] as const) {
    const items: (Node | Edge)[] = document[kind];
    const index = new Map(items.map(item => [item.id, item]));
    for (const { id, path, after } of delta[kind]) {
      if (path.length === 0) {
        if (after === undefined) index.delete(id);
        else index.set(id, structuredClone(after) as Node | Edge);
        continue;
      }
      let target: unknown = index.get(id);
      for (const key of path.slice(0, -1)) {
        if (!object(target) || !Object.hasOwn(target, key)) throw new Error("画布字段已变化");
        target = target[key];
      }
      if (!object(target)) throw new Error("画布对象已变化");
      const key = path.at(-1)!;
      if (after === undefined) delete target[key];
      else target[key] = structuredClone(after);
    }
    if (kind === "nodes") document.nodes = [...index.values()] as Node[];
    else document.edges = [...index.values()] as Edge[];
  }
}

export async function submitCanvas(directory: string, canvas: string, room: CollabRoom | undefined, operation: CanvasOperation) {
  const client = room?.client.value;
  if (!client) throw new Error("协同连接已中断，画布已暂停保存");
  await beforeMemberAction("workspace.write", "snapshot", directory);
  const response = await axios.post<{ data: Receipt }>("/api/collab/commit", { directory, canvas, client, ...operation }, {
    timeout: 25000, headers: { "x-toonflow-workspace": "1" },
  });
  return response.data.data;
}

export async function commitNodeData(directory: string, canvas: string, room: CollabRoom | undefined, identity: string, id: string, before: unknown, after: unknown) {
  const delta: CanvasDelta = { nodes: [], edges: [] };
  fields(delta.nodes, id, ["data"], before, before, after);
  if (delta.nodes.length) await submitCanvas(directory, canvas, room, { operationId: crypto.randomUUID(), identity, delta });
}
