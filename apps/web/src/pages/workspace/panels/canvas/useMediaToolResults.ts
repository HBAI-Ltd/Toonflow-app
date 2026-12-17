import { provide, shallowReactive, toRaw } from "vue";
import { isNode, type Edge, type Node, type useVueFlow } from "@vue-flow/core";
import type { MediaToolResults, MediaToolResultState } from "@toonflow/node-shared/mediaTools";

// 与 Vue Flow 的 toObject 去掉的运行态字段一致。
const nodeRuntimeFields = new Set(["computedPosition", "handleBounds", "selected", "dimensions", "isParent", "resizing", "dragging", "events"]);
const edgeRuntimeFields = new Set(["selected", "sourceNode", "targetNode", "events"]);

function persistentFields(element: object, runtimeFields: Set<string>) {
  const source = element as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const key in source) if (!runtimeFields.has(key)) result[key] = source[key];
  return result;
}

export function useMediaToolResults(flow: ReturnType<typeof useVueFlow>) {
  const pending = shallowReactive(new Map<string, MediaToolResultState>());
  // 元素类型与端点不会变化，按原始对象判断：isNode 用 in 检查 position，会让计算属性在拖动中每次改位置都重算。
  const isPersistent = (element: Node | Edge) => {
    const raw = toRaw(element);
    return isNode(raw) ? !pending.has(raw.id) : !pending.has(raw.source) && !pending.has(raw.target);
  };

  function getSnapshot() {
    const snapshot = flow.toObject();
    snapshot.nodes = snapshot.nodes.filter(isPersistent);
    snapshot.edges = snapshot.edges.filter(isPersistent);
    return snapshot;
  }

  // 画布文件的文本，和 getSnapshot 的结果按缩进写成 JSON 一样。自动保存只要文本：直接从原始对象序列化一次，
  // 不用 toObject 先序列化再解析出一份副本（几千个节点时多花约 50 毫秒，这份副本随后还要回收）。
  function serialize() {
    const nodes = toRaw(flow.nodes.value).filter(isPersistent).map(node => persistentFields(node, nodeRuntimeFields));
    const edges = toRaw(flow.edges.value).filter(isPersistent).map(edge => persistentFields(edge, edgeRuntimeFields));
    return `${JSON.stringify({ toonflowCanvas: true, nodes, edges, viewport: toRaw(flow.viewport.value) }, null, 2)}\n`;
  }

  const results: MediaToolResults = {
    add(node, state) {
      const current = flow.findNode(node.id);
      if (current || pending.has(node.id)) {
        if (!current || pending.get(node.id) !== state) throw new Error("处理结果节点已变化，请重新操作");
        if (current.type === node.type) flow.updateNodeData(node.id, { label: node.data?.label });
        else flow.updateNode(node.id, { type: node.type, data: { label: node.data?.label } });
        return;
      }
      pending.set(node.id, state);
      flow.addNodes({ ...node, selectable: false, connectable: false, deletable: false });
    },
    discard(ids) {
      const removed = ids.filter(id => pending.has(id));
      for (const id of removed) {
        const node = flow.findNode(id);
        if (node) node.deletable = true;
      }
      flow.removeNodes(removed);
      for (const id of removed) pending.delete(id);
    },
    commit(nodes) {
      if (nodes.some(node => !pending.has(node.id) || !flow.findNode(node.id))) throw new Error("处理结果节点已变化，请重新操作");
      for (const node of nodes) {
        const current = flow.findNode(node.id)!;
        // 已挂载的素材插件持有这个响应式输出对象，沿用画布导出节点的写入方式。
        const outputs = Object.assign(current.data.outputs ?? {}, node.data.outputs);
        flow.updateNode(node.id, { data: { ...current.data, ...node.data, outputs },
          selectable: node.selectable, connectable: node.connectable, deletable: node.deletable });
        pending.delete(node.id);
      }
    },
  };
  provide("mediaToolResults", results);
  provide("pendingMediaToolResult", (id: string) => pending.get(id));

  function cancelAll() {
    for (const state of new Set(pending.values())) state.cancel();
    results.discard([...pending.keys()]);
  }
  return { pending, isPersistent, getSnapshot, serialize, cancelAll };
}
