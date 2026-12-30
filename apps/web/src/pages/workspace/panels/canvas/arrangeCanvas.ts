import { nextTick } from "vue";
import type { GraphNode, useVueFlow } from "@vue-flow/core";
import type { FitCanvasView } from "./useCanvasView";
import { graphlib, layout } from "@dagrejs/dagre";
import { mountPendingNodes } from "@toonflow/nodes-scaffold/nodeEvent";
import { getSelectionTree } from "./selectionNodes";
import { nodeMounts } from "./useDeferredNodes";

export async function measureNodes(flow: ReturnType<typeof useVueFlow>, signal?: AbortSignal, selection?: GraphNode[]) {
  signal?.throwIfAborted();
  await nextTick();
  signal?.throwIfAborted();
  const subset = selection && selection.length < flow.getNodes.value.length ? selection : undefined;
  if (subset) await Promise.all(subset.map(node => mountPendingNodes(flow, node.id)).filter(Boolean));
  else await mountPendingNodes(flow);
  signal?.throwIfAborted();
  const pending = (selection ?? flow.getNodes.value).map(node => nodeMounts.get(node)?.pending).filter(Boolean);
  if (pending.length) {
    await Promise.all(pending);
    await nextTick();
    signal?.throwIfAborted();
  }

  // 刚替换占位的骨架还没有可沿用的尺寸。整图测量期间临时恢复布局，选中的节点始终参与布局。
  const hidden = selection ? [] : Array.from(flow.vueFlowRef.value?.querySelectorAll<HTMLElement>(".nodeSkeleton") ?? [])
    .filter(element => element.style.contentVisibility === "hidden");
  try {
    for (const element of hidden) element.style.contentVisibility = "";
    flow.updateNodeInternals(subset?.map(node => node.id));
  } finally {
    for (const element of hidden) element.style.contentVisibility = "hidden";
  }
  await nextTick();
  signal?.throwIfAborted();
  if (selection?.some(node => flow.findNode(node.id) !== node)) throw new Error("节点已变化，请重新操作");
}

export async function arrangeCanvas(flow: ReturnType<typeof useVueFlow>, fitView: FitCanvasView, signal?: AbortSignal, getNodes = () => flow.getNodes.value) {
  await measureNodes(flow, signal);
  const allNodes = getNodes();
  const nodes = allNodes.filter((node) => !node.parentNode);
  const snapshot = nodes.map((node) => ({ id: node.id, position: { ...node.position } }));
  if (!nodes.length) return { snapshot, viewport: { ...flow.viewport.value }, arrangedNodeIds: [] };
  for (const node of nodes) {
    if (node.draggable === false) throw new Error(`节点 ${node.id} 不允许移动`);
    const { width, height } = node.dimensions;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      throw new Error(`节点 ${node.id} 尚未完成尺寸测量，请等待节点显示后重试`);
    }
    if (!Number.isFinite(node.position.x) || !Number.isFinite(node.position.y)) {
      throw new Error(`节点 ${node.id} 的位置无效`);
    }
  }

  const widths = nodes.map(node => node.dimensions.width).sort((left, right) => left - right);
  const heights = nodes.map(node => node.dimensions.height).sort((left, right) => left - right);
  const nodeGap = Math.max(96, Math.min(160, heights[Math.floor(heights.length / 2)]! / 4));
  const rankGap = Math.max(160, Math.min(320, widths[Math.floor(widths.length / 2)]! / 2));
  const groupGap = Math.max(nodeGap, rankGap) * 1.5;
  const graph = new graphlib.Graph();
  graph.setGraph({ rankdir: "LR", rankalign: "top", nodesep: nodeGap, ranksep: rankGap, edgesep: 32 });
  graph.setDefaultEdgeLabel(() => ({}));
  nodes.forEach((node) => graph.setNode(node.id, { width: node.dimensions.width, height: node.dimensions.height }));
  const rootIds = new Map<string, string>();
  for (const node of getSelectionTree(allNodes, allNodes)) {
    const rootId = node.parentNode ? rootIds.get(node.parentNode) : node.id;
    if (rootId) rootIds.set(node.id, rootId);
  }
  flow.getEdges.value.forEach((edge) => {
    const source = rootIds.get(edge.source);
    const target = rootIds.get(edge.target);
    if (source && target && source !== target) graph.setEdge(source, target);
  });
  const groups = graphlib.alg.components(graph).map(ids => {
    const members = new Set(ids);
    const subgraph = graph.filterNodes(id => members.has(id));
    subgraph.setGraph({ ...graph.graph() });
    layout(subgraph);
    return {
      ids,
      graph: subgraph,
      width: subgraph.graph().width as number,
      height: subgraph.graph().height as number,
    };
  });
  const { width, height } = flow.dimensions.value;
  const aspectRatio = width > 0 && height > 0 ? Math.max(0.75, Math.min(2, width / height)) : 1.6;
  const area = groups.reduce((sum, group) => sum + (group.width + groupGap) * (group.height + groupGap), 0);
  const rowWidth = Math.max(...groups.map(group => group.width), Math.sqrt(area * aspectRatio));
  const origin = { x: Math.min(...nodes.map(node => node.position.x)), y: Math.min(...nodes.map(node => node.position.y)) };
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  // ACT: 以连通分组分行排布，保持每条流程完整；不追求全局最紧凑的矩形装箱。
  const positions = groups.flatMap(group => {
    if (x > 0 && x + group.width > rowWidth) {
      x = 0;
      y += rowHeight + groupGap;
      rowHeight = 0;
    }
    const result = group.ids.map(id => {
      const node = group.graph.node(id);
      const position = { x: origin.x + x + node.x - node.width / 2, y: origin.y + y + node.y - node.height / 2 };
      if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) throw new Error(`节点 ${id} 的排列位置无效`);
      return { id, position };
    });
    x += group.width + groupGap;
    rowHeight = Math.max(rowHeight, group.height);
    return result;
  });
  positions.forEach(({ id, position }) => flow.updateNode(id, { position }));
  await nextTick();
  signal?.throwIfAborted();
  await fitView({ duration: 0, nodes: allNodes.map(node => node.id) });
  signal?.throwIfAborted();
  return { snapshot, viewport: { ...flow.viewport.value }, arrangedNodeIds: nodes.map((node) => node.id) };
}
