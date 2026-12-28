import { computed, nextTick, onScopeDispose, provide, ref, shallowRef, toRaw, watch } from "vue";
import { debounce, isEqual } from "lodash-es";
import { useVueFlow, type Node, type Edge } from "@vue-flow/core";
import { useNodeEvent } from "@toonflow/nodes-scaffold/nodeEvent";
import { ElMessage } from "element-plus";
import { publicWeb } from "@/stores/multiTenant";
import { conflictingInputs } from "./selectionConnections";
import { promoteChild } from "./selectionNodes";
import { edgeNonStructuralFields, nodeNonStructuralFields, persistentFields } from "./canvasFields";

type CanvasSnapshot = { nodes: Node[]; edges: Edge[]; key: string };

export function useCanvasHistory(flow: ReturnType<typeof useVueFlow>, isPersistent: (element: Node | Edge) => boolean, binding: () => string) {
  const snapshots = shallowRef<CanvasSnapshot[]>([]);
  const cursor = ref(-1);
  const applying = ref(false);
  const restoredEdges = new Set<string>();
  provide("restoringCanvasEdge", (id: string) => applying.value && restoredEdges.has(id));
  const grouping = ref(0);
  const nodeReferences = new Map<string, Node>();
  const edgeReferences = new Map<string, Edge>();
  let revision = 0;
  let dragging = false;
  const remoteNodes = new Map<string, Node | null>();
  const remoteEdges = new Map<string, Edge | null>();
  const canUndo = computed(() => !!binding() && !applying.value && !grouping.value && cursor.value > 0);
  const canRedo = computed(() => !!binding() && !applying.value && !grouping.value && cursor.value < snapshots.value.length - 1);
  // ACT: 只复制结构和名称；删除后恢复内容由节点、连线引用保留。
  const nodeEntry = (node: Node) => ({ ...persistentFields(node, nodeNonStructuralFields), data: { label: node.data?.label } });
  const edgeEntry = (edge: Edge) => persistentFields(edge, edgeNonStructuralFields);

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
    // 对方创建后本页可能直接删除，首次撤销时也要能恢复完整的正文路径、插件参数和连线数据。
    for (const node of nodes) {
      nodeReferences.set(node.id, node);
      remoteNodes.set(node.id, JSON.parse(JSON.stringify(nodeEntry(node))));
    }
    for (const edge of edges) {
      edgeReferences.set(edge.id, edge);
      remoteEdges.set(edge.id, JSON.parse(JSON.stringify(edgeEntry(edge))));
    }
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

  // 服务端按提交顺序追加新元素。撤销删除时，被恢复的元素也按新增处理。
  function orderOf(items: { id: string }[]) {
    const order = new Map(items.map((item, index) => [item.id, index]));
    return (a: { id: string }, b: { id: string }) => (order.get(a.id) ?? order.size) - (order.get(b.id) ?? order.size);
  }

  function applyRebase() {
    if (!remoteNodes.size && !remoteEdges.size) return;
    // 名称和布局分别回放。另一人只拖动节点时，仍可撤销自己的改名，并保留对方的新坐标。
    const sameStructure = new Set<string>();
    const sameLabel = new Set<string>();
    const existingGroups = new Set<string>();
    for (const node of snapshots.value[cursor.value]?.nodes ?? []) {
      const next = remoteNodes.get(node.id);
      if (node.type === "canvasGroup" && next) existingGroups.add(node.id);
      if (!next) continue;
      if (node.data?.label === next.data?.label) sameLabel.add(node.id);
      if (isEqual({ ...node, data: undefined }, { ...next, data: undefined })) sameStructure.add(node.id);
    }
    // ACT: 合并时重算每份快照的键，代价是历史步数 × 画布规模；只在有他人修改后的下一次提交或撤销时发生。
    const merged: CanvasSnapshot[] = [];
    let next = cursor.value;
    // 协作确认可能把先到的同伴新增排在本页新增之前。回放历史沿用同一顺序，避免多出一次仅改变排列的撤销。
    const nodeOrder = publicWeb.value && remoteNodes.size && orderOf(flow.nodes.value);
    const edgeOrder = publicWeb.value && remoteEdges.size && orderOf(flow.edges.value);
    snapshots.value.forEach((snapshot, index) => {
      const nodes = merge(snapshot.nodes, remoteNodes, (node, next) => {
        const structure = sameStructure.has(node.id) ? node : next;
        const data = sameLabel.has(node.id) ? node.data : next.data;
        return structure.data === data ? structure : { ...structure, data };
      }, existingGroups);
      const ids = new Set(nodes.map(node => node.id));
      // 对方在本地新建的分组里添加或移动了节点，而旧快照里还没有这个组。把坐标换算到仍存在的祖先下。
      for (const [nodeIndex, node] of nodes.entries()) {
        if (!node.parentNode || ids.has(node.parentNode)) continue;
        nodes[nodeIndex] = { ...node, ...promoteChild(node, flow.findNode, id => ids.has(id)) };
      }
      const edges = merge(snapshot.edges, remoteEdges).filter(edge => ids.has(edge.source) && ids.has(edge.target));
      if (nodeOrder) nodes.sort(nodeOrder);
      if (edgeOrder) edges.sort(edgeOrder);
      const key = JSON.stringify({ nodes, edges });
      // 本人改动被他人撤掉后，这一步与上一步相同，合并掉，避免撤销时按下却没有变化。
      if (key === merged.at(-1)?.key) {
        if (index <= cursor.value) next--;
        return;
      }
      merged.push({ ...JSON.parse(key), key });
    });
    snapshots.value = merged;
    cursor.value = next;
    remoteNodes.clear();
    remoteEdges.clear();
  }

  function commit() {
    if (!binding() || applying.value || grouping.value) return;
    applyRebase();
    const key = captureKey();
    if (key === snapshots.value[cursor.value]?.key) return;
    // ACT: 最多保存 100 步画布结构；节点内部内容、生成结果和外部文件不属于撤销历史。
    snapshots.value = [...snapshots.value.slice(0, cursor.value + 1), capture(key)].slice(-101);
    cursor.value = snapshots.value.length - 1;
    const nodeIds = new Set(snapshots.value.flatMap(item => item.nodes.map(node => node.id)));
    const edgeIds = new Set(snapshots.value.flatMap(item => item.edges.map(edge => edge.id)));
    for (const id of nodeReferences.keys()) if (!nodeIds.has(id)) nodeReferences.delete(id);
    for (const id of edgeReferences.keys()) if (!edgeIds.has(id)) edgeReferences.delete(id);
  }

  const record = debounce(commit, 0);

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
      if (publicWeb.value) {
        snapshot.nodes.sort(orderOf(flow.nodes.value));
        snapshot.edges.sort(orderOf(flow.edges.value));
      }
      const restoredNodes = snapshot.nodes.map(saved => {
        const node = flow.findNode(saved.id);
        if (node) {
          restoreFields(node, saved, nodeNonStructuralFields);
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
      restoredEdges.clear();
      flow.setEdges(snapshot.edges.map(saved => {
        const edge = flow.findEdge(saved.id);
        if (edge) {
          restoreFields(edge, saved, edgeNonStructuralFields);
          return edge;
        }
        restoredEdges.add(saved.id);
        return { ...saved, data: JSON.parse(JSON.stringify(edgeReferences.get(saved.id)?.data ?? saved.data ?? {})) };
      }));
      if (publicWeb.value && restoredEdges.size) {
        const conflicts = new Set<string>();
        conflictingInputs(flow, restoredEdges, conflicts);
        if (conflicts.size) {
          flow.removeEdges([...conflicts]);
          ElMessage.warning("输入已被占用，已跳过冲突的历史连线。");
        }
      }
      await nextTick();
      if (currentRevision !== revision) return;
      snapshots.value[index] = capture();
      cursor.value = index;
    } finally {
      restoredEdges.clear();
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

  async function batch(action: () => Promise<void>) {
    if (!binding() || applying.value) throw new Error("画布尚未就绪");
    record.cancel();
    commit();
    const currentRevision = revision;
    grouping.value++;
    try {
      await action();
    } finally {
      await nextTick();
      if (currentRevision === revision) {
        grouping.value--;
        record.cancel();
        commit();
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

  const getRetainedNodes = () => [...nodeReferences.values(), ...flow.getNodes.value.filter(isPersistent)];
  return { canUndo, canRedo, record, commit, undo, redo, batch, rebase, getRetainedNodes };
}
