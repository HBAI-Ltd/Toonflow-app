import { computed, nextTick, onScopeDispose, ref, shallowRef, toRaw, watch } from "vue";
import { debounce, isEqual } from "lodash-es";
import { useVueFlow, type Node, type Edge } from "@vue-flow/core";
import { useNodeEvent } from "@toonflow/nodes-scaffold/nodeEvent";
import type { NodeMediaValue, NodeOutputs } from "@toonflow/nodes-scaffold/runtime";

type ImageChange = { nodeId: string; before: NodeMediaValue; after: NodeMediaValue };
type CanvasSnapshot = { nodes: Node[]; edges: Edge[]; key: string; imageChange?: ImageChange };

export function useCanvasHistory(flow: ReturnType<typeof useVueFlow>, isPersistent: (element: Node | Edge) => boolean, binding: () => string) {
  const snapshots = shallowRef<CanvasSnapshot[]>([]);
  const cursor = ref(-1);
  const applying = ref(false);
  const grouping = ref(0);
  const nodeReferences = new Map<string, Node>();
  const edgeReferences = new Map<string, Edge>();
  const nodeRuntimeFields = new Set(["data", "computedPosition", "handleBounds", "selected", "dimensions", "isParent", "resizing", "dragging", "events", "initialized"]);
  const edgeRuntimeFields = new Set(["data", "selected", "sourceNode", "targetNode", "sourceX", "sourceY", "targetX", "targetY", "events", "initialized"]);
  let revision = 0;
  let dragging = false;
  const remoteNodes = new Map<string, Node | null>();
  const remoteEdges = new Map<string, Edge | null>();
  const canUndo = computed(() => !!binding() && !applying.value && !grouping.value && cursor.value > 0);
  const canRedo = computed(() => !!binding() && !applying.value && !grouping.value && cursor.value < snapshots.value.length - 1);
  // 读原始对象再序列化，逐字段经响应式代理复制在拖动开始、结束时要多花数毫秒；结果只用于生成快照，不需要建立依赖。
  // 逐个键复制，不为每个节点先建一份键值对数组：几千个节点时每次提交能省一半。
  const fields = (element: object, runtimeFields: Set<string>) => {
    const source = toRaw(element) as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const key in source) if (!runtimeFields.has(key)) result[key] = source[key];
    return result;
  };
  // ACT: 只复制结构和名称；删除后恢复内容由节点、连线引用保留。
  const nodeEntry = (node: Node) => ({ ...fields(node, nodeRuntimeFields), data: { label: node.data?.label } });
  const edgeEntry = (edge: Edge) => fields(edge, edgeRuntimeFields);

  function captureKey() {
    const nodes = flow.getNodes.value.filter(isPersistent);
    const edges = flow.getEdges.value.filter(isPersistent);
    nodes.forEach(node => nodeReferences.set(node.id, node));
    edges.forEach(edge => edgeReferences.set(edge.id, edge));
    return JSON.stringify({ nodes: nodes.map(nodeEntry), edges: edges.map(edgeEntry) });
  }

  // 只比较是否变化时用 captureKey，不解析出快照副本。
  const capture = (key = captureKey()): CanvasSnapshot => ({ ...JSON.parse(key), key });

  // 他人的修改记为一直存在：写入全部历史快照，撤销和重做只回退本人改动，已被他人改过的元素跳过。
  function rebase(nodes: Node[], edges: Edge[], removedNodes: string[], removedEdges: string[]) {
    for (const node of nodes) remoteNodes.set(node.id, JSON.parse(JSON.stringify(nodeEntry(node))));
    for (const edge of edges) remoteEdges.set(edge.id, JSON.parse(JSON.stringify(edgeEntry(edge))));
    for (const id of removedNodes) remoteNodes.set(id, null);
    for (const id of removedEdges) remoteEdges.set(id, null);
  }

  function merge<T extends { id: string }>(items: T[], changes: Map<string, T | null>, update?: (item: T, next: T) => T, existingGroups?: Set<string>) {
    const result = items.flatMap((item): T[] => {
      const next = changes.get(item.id);
      if (next === null) return [];
      return [next === undefined ? item : update?.(item, next) ?? next];
    });
    const existing = new Set(items.map(item => item.id));
    // 已有分组在别处重新测量或改名，不等于对方新建了这个组。撤销本地打组时不能补回一个空组。
    for (const [id, item] of changes) if (item && !existing.has(id) && !existingGroups?.has(id)) result.push(item);
    return result;
  }

  function applyRebase() {
    if (!remoteNodes.size && !remoteEdges.size) return;
    // 对方只改了名称或节点内容时，旧快照保留当时的分组和坐标，撤销打组仍能回到原位。
    const sameStructure = new Map<string, Node>();
    const existingGroups = new Set<string>();
    for (const node of snapshots.value[cursor.value]?.nodes ?? []) {
      const next = remoteNodes.get(node.id);
      if (node.type === "canvasGroup" && next) existingGroups.add(node.id);
      if (next && isEqual({ ...node, data: undefined }, { ...next, data: undefined })) sameStructure.set(node.id, node);
    }
    // ACT: 合并时重算每份快照的键，代价是历史步数 × 画布规模；只在有他人修改后的下一次提交或撤销时发生。
    const merged: CanvasSnapshot[] = [];
    let next = cursor.value;
    snapshots.value.forEach((snapshot, index) => {
      const nodes = merge(snapshot.nodes, remoteNodes, (node, next) => {
        const current = sameStructure.get(node.id);
        if (!current) return next;
        return current.data?.label === next.data?.label ? node : { ...node, data: next.data };
      }, existingGroups);
      const ids = new Set(nodes.map(node => node.id));
      // 对方在本地新建的分组里添加或移动了节点，而旧快照里还没有这个组。把坐标换算到仍存在的祖先下。
      for (const [nodeIndex, node] of nodes.entries()) {
        if (!node.parentNode || ids.has(node.parentNode)) continue;
        const position = { ...node.position };
        let parent = flow.findNode(node.parentNode);
        const visited = new Set([node.id]);
        while (parent && !ids.has(parent.id) && !visited.has(parent.id)) {
          visited.add(parent.id);
          position.x += parent.position.x;
          position.y += parent.position.y;
          parent = flow.findNode(parent.parentNode);
        }
        nodes[nodeIndex] = { ...node, position, parentNode: parent && ids.has(parent.id) ? parent.id : undefined, extent: undefined, expandParent: false };
      }
      const edges = merge(snapshot.edges, remoteEdges).filter(edge => ids.has(edge.source) && ids.has(edge.target));
      const key = JSON.stringify({ nodes, edges });
      // 本人改动被他人撤掉后，这一步与上一步相同，合并掉，避免撤销时按下却没有变化。
      if (!snapshot.imageChange && key === merged.at(-1)?.key) {
        if (index <= cursor.value) next--;
        return;
      }
      merged.push({ ...JSON.parse(key), key, imageChange: snapshot.imageChange });
    });
    snapshots.value = merged;
    cursor.value = next;
    remoteNodes.clear();
    remoteEdges.clear();
  }

  function commit(imageChange?: ImageChange) {
    if (!binding() || applying.value || grouping.value) return;
    applyRebase();
    const key = captureKey();
    if (!imageChange && key === snapshots.value[cursor.value]?.key) return;
    // ACT: 最多保存 100 步画布结构；节点内部内容、生成结果和外部文件不属于撤销历史。
    snapshots.value = [...snapshots.value.slice(0, cursor.value + 1), { ...capture(key), imageChange }].slice(-101);
    cursor.value = snapshots.value.length - 1;
    const nodeIds = new Set(snapshots.value.flatMap(item => item.nodes.map(node => node.id)));
    const edgeIds = new Set(snapshots.value.flatMap(item => item.edges.map(edge => edge.id)));
    for (const id of nodeReferences.keys()) if (!nodeIds.has(id)) nodeReferences.delete(id);
    for (const id of edgeReferences.keys()) if (!edgeIds.has(id)) edgeReferences.delete(id);
  }

  const record = debounce(() => commit(), 0);

  function restoreFields(element: Node | Edge, snapshot: Node | Edge, runtimeFields: Set<string>) {
    // 值为 undefined 的字段序列化后本来就不在快照里（如 Vue Flow 给每个节点放的 parentNode），不删：删了会让所有节点重新渲染，Vue Flow 随后又会加回来。
    for (const key of Object.keys(element)) {
      const value = Reflect.get(element, key);
      if (!runtimeFields.has(key) && !Object.hasOwn(snapshot, key) && value !== undefined && typeof value !== "function") Reflect.deleteProperty(element, key);
    }
    // 只写回变了的字段：快照是解析出来的新对象，原样写回会让每个元素的位置、样式都换成新对象，画布上所有节点都要重新渲染。
    // 快照字段本来就是序列化得到的，按序列化结果比较即可。
    for (const [key, value] of Object.entries(snapshot)) {
      if (!runtimeFields.has(key) && JSON.stringify(toRaw(Reflect.get(element, key))) !== JSON.stringify(value)) Reflect.set(element, key, value);
    }
  }

  async function restore(index: number) {
    if (!binding() || applying.value || grouping.value) return;
    applyRebase();
    const target = snapshots.value[index];
    if (!target) return;
    const snapshot = JSON.parse(JSON.stringify(target)) as CanvasSnapshot;
    const currentRevision = revision;
    const undoing = index < cursor.value;
    const imageChange = (undoing ? snapshots.value[cursor.value] : target)?.imageChange;
    const before = captureKey();
    const nodeIds = new Set(snapshot.nodes.map(node => node.id));
    const removedNodes = flow.getNodes.value.filter(node => isPersistent(node) && !nodeIds.has(node.id));
    applying.value = true;
    record.cancel();
    try {
      for (const node of removedNodes) {
        await useNodeEvent(node.id, flow).emit("save");
        if (currentRevision !== revision) return;
        await useNodeEvent(node.id, flow).emit("delete");
        if (currentRevision !== revision) return;
      }
      if (captureKey() !== before || removedNodes.some(node => flow.findNode(node.id) !== node)) {
        throw new Error("画布已发生变化，请重新撤销或重做");
      }
      const restoredNodes = snapshot.nodes.map(saved => {
        const node = flow.findNode(saved.id);
        if (node) {
          restoreFields(node, saved, nodeRuntimeFields);
          if (Object.hasOwn(saved.data ?? {}, "label")) node.data.label = saved.data!.label;
          else delete node.data.label;
          return node;
        }
        const data = JSON.parse(JSON.stringify(nodeReferences.get(saved.id)?.data ?? saved.data ?? {}));
        if (Object.hasOwn(saved.data ?? {}, "label")) data.label = saved.data!.label;
        else delete data.label;
        const restored = { ...saved, data };
        Reflect.deleteProperty(restored, "initialized");
        return restored;
      });
      flow.setNodes([...restoredNodes, ...flow.nodes.value.filter(node => !isPersistent(node))]);
      flow.setEdges(snapshot.edges.map(saved => {
        const edge = flow.findEdge(saved.id);
        if (edge) {
          restoreFields(edge, saved, edgeRuntimeFields);
          return edge;
        }
        return { ...saved, data: JSON.parse(JSON.stringify(edgeReferences.get(saved.id)?.data ?? saved.data ?? {})) };
      }));
      if (imageChange) {
        const outputs = flow.findNode(imageChange.nodeId)?.data?.outputs as NodeOutputs | undefined;
        const current = outputs?.image;
        const from = undoing ? imageChange.after : imageChange.before;
        const to = undoing ? imageChange.before : imageChange.after;
        // Later generation or replacement may already have changed this output.
        if (outputs && current?.dataType === "IMAGE" && current.value.url === from.url && current.value.mimeType === from.mimeType) {
          outputs.image = { dataType: "IMAGE", value: { ...to } };
        }
      }
      await nextTick();
      if (currentRevision !== revision) return;
      snapshots.value[index] = { ...capture(), imageChange: target.imageChange };
      cursor.value = index;
    } finally {
      if (currentRevision === revision) {
        record.cancel();
        applying.value = false;
        commit();
      }
    }
  }

  async function undo() {
    record.cancel();
    commit();
    if (canUndo.value) await restore(cursor.value - 1);
  }

  async function redo() {
    record.cancel();
    commit();
    if (canRedo.value) await restore(cursor.value + 1);
  }

  async function batch(action: () => Promise<void>, imageChange?: ImageChange) {
    if (!binding() || applying.value) throw new Error("画布尚未就绪");
    record.cancel();
    commit();
    const currentRevision = revision;
    grouping.value++;
    let completed = false;
    try {
      await action();
      completed = true;
    } finally {
      await nextTick();
      if (currentRevision === revision) {
        grouping.value--;
        record.cancel();
        commit(completed ? imageChange : undefined);
      }
    }
  }

  flow.onNodeDragStart(({ nodes }) => {
    if (!binding() || applying.value || dragging || !nodes.some(isPersistent)) return;
    record.cancel();
    commit();
    dragging = true;
    grouping.value++;
  });
  flow.onNodeDragStop(async () => {
    if (!dragging) return;
    const currentRevision = revision;
    dragging = false;
    await nextTick();
    if (currentRevision !== revision) return;
    grouping.value--;
    record.cancel();
    commit();
  });

  watch(binding, value => {
    revision++;
    record.cancel();
    snapshots.value = [];
    cursor.value = -1;
    nodeReferences.clear();
    edgeReferences.clear();
    remoteNodes.clear();
    remoteEdges.clear();
    applying.value = false;
    grouping.value = 0;
    dragging = false;
    if (value) commit();
  }, { immediate: true, flush: "sync" });
  onScopeDispose(() => { revision++; record.cancel(); });

  const getRetainedNodes = () => [
    ...nodeReferences.values(), ...flow.getNodes.value.filter(isPersistent),
    ...snapshots.value.flatMap(({ imageChange }) => imageChange ? [{ id: imageChange.nodeId, data: { outputs: {
      before: { dataType: "IMAGE", value: imageChange.before }, after: { dataType: "IMAGE", value: imageChange.after },
    } } }] : []),
  ];
  return { canUndo, canRedo, record, commit, undo, redo, batch, rebase, getRetainedNodes };
}
