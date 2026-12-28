import { inject, nextTick, onScopeDispose } from "vue";
import { useNode, useVueFlow, type GraphNode } from "@vue-flow/core";
import { connectionError, type NodeData } from "./connection";
import { getSourceValue } from "./nodeInputs";

export type CreateConnectedNodeOptions = {
  type: string;
  label: string;
  sourceHandle: string;
  targetHandle: string;
  data?: Record<string, unknown>;
};

function childPosition(node: GraphNode, nodes: GraphNode[]) {
  // 组内节点也按画布绝对坐标定位，新节点不继承父组。
  const width = Math.max(240, node.dimensions.width || 320);
  const x = node.computedPosition.x + (node.dimensions.width || 320) + 80;
  let y = node.computedPosition.y;
  for (const other of [...nodes].sort((a, b) => a.computedPosition.y - b.computedPosition.y)) {
    const position = other.computedPosition;
    if (position.x < x + width && position.x + (other.dimensions.width || 320) > x
      && position.y < y + 320 && position.y + (other.dimensions.height || 300) > y) {
      y = position.y + (other.dimensions.height || 300) + 40;
    }
  }
  return { x, y };
}

export function useCreateConnectedNode() {
  const { node } = useNode<NodeData>();
  const flow = useVueFlow();
  const getCanvas = inject<() => { id: string } | undefined>("canvas");
  const mountRemoteNode = inject<(node: GraphNode) => Promise<GraphNode>>("mountRemoteNode");
  const activeNodeComponent = inject<(type: string) => unknown>("activeNodeComponent");
  const batchHistory = inject<(action: () => Promise<void>) => Promise<void>>("batchCanvasHistory");
  let disposed = false;
  onScopeDispose(() => { disposed = true; });

  return async function createConnectedNode(options: CreateConnectedNodeOptions, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const canvasId = getCanvas?.()?.id;
    if (!canvasId || !mountRemoteNode || !activeNodeComponent || !batchHistory) throw new Error("当前画布不支持创建并连接节点");
    if (!options || typeof options !== "object") throw new Error("创建并连接节点需要提供节点和端口信息");
    const { type, label, sourceHandle, targetHandle, data } = options;
    if (typeof type !== "string" || !/^[a-z][a-zA-Z0-9]*$/.test(type)
      || ![label, sourceHandle, targetHandle].every(value => typeof value === "string" && value.trim())
      || (data !== undefined && (!data || typeof data !== "object" || Array.isArray(data)))) {
      throw new Error("节点类型、名称、端口或初始数据无效");
    }
    const targetType = `remote-${type}`;
    const plugin = activeNodeComponent(targetType);
    if (!plugin) throw new Error(`${label}节点插件不可用`);
    const readSource = () => getSourceValue(node.id, sourceHandle, flow.nodeLookup.value);
    const source = readSource();
    if (!source) throw new Error("来源端口尚无有效输出");
    // 协作更新可能原地修改媒体地址，因此在异步挂载之前单独记录值。
    const sourceType = source.dataType;
    const sourceValue = typeof source.value === "object" ? source.value.url : source.value;
    const current = () => !disposed && !signal?.aborted && getCanvas?.()?.id === canvasId
      && flow.findNode(node.id) === node && activeNodeComponent(targetType) === plugin;
    const position = childPosition(node, flow.getNodes.value);
    const id = crypto.randomUUID();
    const connection = { source: node.id, sourceHandle, target: id, targetHandle };
    let created: GraphNode | undefined;
    await batchHistory(async () => {
      if (!current()) throw new Error("画布或来源节点已变化，请重新操作");
      const name = node.data.label ? `${node.data.label} · ${label}` : label;
      flow.addNodes({ id, type: targetType, position, data: { ...data, label: name } });
      const target = flow.findNode(id);
      if (!target) throw new Error("节点创建失败");
      try {
        await mountRemoteNode(target);
        signal?.throwIfAborted();
        const output = readSource();
        if (!current() || flow.findNode(id) !== target || !output || output.dataType !== sourceType
          || (typeof output.value === "object" ? output.value.url : output.value) !== sourceValue) {
          throw new Error("画布、节点或来源输出已变化，请重新操作");
        }
        if (!flow.nodesConnectable.value || node.connectable === false || target.connectable === false) {
          throw new Error("画布或节点当前不允许连接");
        }
        const reason = connectionError(connection, { sourceNode: node, targetNode: target, nodes: flow.getNodes.value, edges: flow.getEdges.value });
        if (reason) throw new Error(reason);
        const edgeId = crypto.randomUUID();
        flow.addEdges({ id: edgeId, ...connection });
        if (!flow.findEdge(edgeId)) throw new Error("节点连接失败");
        created = target;
      } catch (error) {
        // 只撤回本次创建且尚未被其他操作使用的节点，避免误删切换画布或协作产生的节点和连线。
        if (getCanvas?.()?.id === canvasId && flow.findNode(id) === target && target.type === targetType
          && !target.parentNode && !target.isParent && !flow.getConnectedEdges(id).length) {
          flow.removeNodes(id, false, false);
        }
        throw error;
      }
    });
    if (!created || !current() || flow.findNode(id) !== created) return;
    flow.removeSelectedElements();
    flow.addSelectedNodes([created]);
    flow.nodesSelectionActive.value = false;
    await nextTick();
    if (!current() || flow.findNode(id) !== created || !created.selected) return;
    if (!await flow.fitView({ nodes: [id], padding: 0.4, maxZoom: 1, duration: 200 }) && current() && flow.findNode(id) === created) {
      await flow.setCenter(position.x + (created.dimensions.width || 320) / 2, position.y + (created.dimensions.height || 320) / 2, { zoom: 1, duration: 200 });
    }
  };
}
