import type { Connection, GraphNode, useVueFlow } from "@vue-flow/core";
import { useNodeEvent } from "@toonflow/nodes-scaffold/nodeEvent";
import { connectionError, describePortTypes, isTypeCompatible, type NodeHandle } from "@toonflow/nodes-scaffold/connection";
import { useNodeInputs } from "@toonflow/nodes-scaffold/nodeInputs";
import { canConnectNode } from "./useDeferredNodes";

// 合并同伴连线或恢复历史时，同一个输入可能被再次占用。按实际端口检查，不受拖动、选中状态影响。
export function conflictingInputs(
  flow: ReturnType<typeof useVueFlow>,
  incoming: Set<string>,
  removed: Set<string>,
  canReplace?: (id: string) => boolean,
) {
  if (!incoming.size) return;
  const added = flow.edges.value.filter(edge => incoming.has(edge.id) && !removed.has(edge.id));
  const targets = new Set(added.map(edge => edge.target));
  const byTarget = Map.groupBy(flow.edges.value.filter(edge =>
    targets.has(edge.target) && !incoming.has(edge.id) && !removed.has(edge.id)), edge => edge.target);
  for (const edge of added) {
    const siblings = byTarget.get(edge.target) ?? [];
    byTarget.set(edge.target, siblings);
    const others = siblings.filter(other => other.targetHandle === edge.targetHandle);
    if (others.length) {
      const events = useNodeEvent(edge.target, flow);
      const allowed = (edges: typeof others) => {
        if (edges.some(other => other.source === edge.source && other.sourceHandle === edge.sourceHandle)) return false;
        try {
          return events.emit("canConnect", edge, {
            nodes: flow.nodes.value, edges, sourceNode: edge.sourceNode, targetNode: edge.targetNode,
          });
        } catch (error) {
          console.error("节点连接校验失败", error);
          return false;
        }
      };
      if (!allowed(others)) {
        const displaced = others.find(other => canReplace?.(other.id) && allowed(others.filter(candidate => candidate !== other)));
        if (!displaced) {
          removed.add(edge.id);
          continue;
        }
        removed.add(displaced.id);
        siblings.splice(siblings.indexOf(displaced), 1);
      }
    }
    siblings.push(edge);
  }
}

export function getSelectionConnections(
  sources: GraphNode[],
  target: GraphNode,
  flow: ReturnType<typeof useVueFlow>,
  targetHandleId?: string,
): { connections: Connection[]; error?: never } | { error: string; connections?: never } {
  if (!sources.length || flow.findNode(target.id) !== target || !canConnectNode(target)) return { error: "目标节点暂时无法连接" };
  const targets = (target.data.handles as NodeHandle[] | undefined)
    ?.filter(handle => handle.type === "target" && (targetHandleId === undefined || handle.id === targetHandleId)) ?? [];
  if (!targets.length) return { error: "目标节点没有可用的输入端口" };
  const existingBySource = Map.groupBy(useNodeInputs(flow).getTargetEdges(target.id), edge => edge.source);
  const choices: { source: GraphNode; candidates: Connection[] }[] = [];
  for (const source of new Set(sources)) {
    if (source.id === target.id) return { error: "目标节点已在选区内，请先取消选中它" };
    if (flow.findNode(source.id) !== source || !canConnectNode(source)) return { error: "选区中有节点暂时无法连接" };
    const outputs = ((source.data.handles as NodeHandle[] | undefined) ?? []).filter(handle => handle.type === "source");
    if (!outputs.length) return { error: `“${source.data.label || source.id}”没有输出端口` };
    const candidates = outputs.flatMap(handle => targets.filter(targetHandle => isTypeCompatible(handle.dataType, targetHandle.dataType))
        .map(targetHandle => ({ source: source.id, sourceHandle: handle.id, target: target.id, targetHandle: targetHandle.id })));
    if (!candidates.length) return { error: `“${source.data.label || source.id}”输出${describePortTypes(outputs)}，目标仅接受${describePortTypes(targets)}` };
    const existing = existingBySource.get(source.id);
    if (!existing || !candidates.some(connection => existing.some(edge => edge.sourceHandle === connection.sourceHandle && edge.targetHandle === connection.targetHandle))) {
      choices.push({ source, candidates });
    }
  }

  const connections: Connection[] = [];
  if (!choices.length) return { connections };
  let error = "目标节点无法接收整组连接，请尝试分别连接";
  const nextChoice = choices.map(() => 0);
  const pendingEdges = [...flow.getEdges.value];
  // ACT: 端口规则可检查任意候选边，须按原序回溯；多解时最坏仍为组合搜索，显式游标可处理大选区。
  while (connections.length < choices.length) {
    const index = connections.length;
    const { source, candidates } = choices[index]!;
    const connection = candidates[nextChoice[index]!];
    if (!connection) {
      if (!index) return { error };
      nextChoice[index] = 0;
      connections.pop();
      pendingEdges.pop();
      continue;
    }
    nextChoice[index] = nextChoice[index]! + 1;
    const reason = connectionError(connection, { sourceNode: source, targetNode: target, nodes: flow.getNodes.value, edges: pendingEdges });
    if (reason) {
      if (targets.length === 1) error = reason;
      continue;
    }
    connections.push(connection);
    if (connections.length === choices.length) break;
    pendingEdges.push({
      ...connection, id: crypto.randomUUID(), type: "default", selected: false, data: {}, events: {},
      sourceNode: source, targetNode: target,
      sourceX: source.computedPosition.x, sourceY: source.computedPosition.y,
      targetX: target.computedPosition.x, targetY: target.computedPosition.y,
    });
  }
  return { connections };
}
