import { inject, onScopeDispose, provide, watch } from "vue";
import { throttle } from "lodash-es";
import { isNode, type Edge, type Node, type useVueFlow } from "@vue-flow/core";
import type { NodeCollabContext } from "@toonflow/nodes-scaffold/nodeDocument";
import type { CollabEvent, CollabPayload, CollabRoom } from "@/lib/collab";
import { pageStream, pageStreamError } from "@/lib/pageEvents";

type Change = { nodes: Node[]; edges: Edge[]; removedNodes: string[]; removedEdges: string[] };
type CanvasElements = { nodes: Node[]; edges: Edge[] };
type CollabOptions = {
  flow: ReturnType<typeof useVueFlow>;
  canvasId: () => string;
  ready: () => boolean;
  isPersistent: (element: Node | Edge) => boolean;
  rebase: (nodes: Node[], edges: Edge[], removedNodes: string[], removedEdges: string[]) => void;
  save: () => void;
  reconnect: (signal: AbortSignal) => Promise<void>;
};

const nodeRuntimeFields = new Set(["computedPosition", "handleBounds", "selected", "dimensions", "isParent", "resizing", "dragging", "events", "initialized"]);
const edgeRuntimeFields = new Set(["selected", "sourceNode", "targetNode", "sourceX", "sourceY", "targetX", "targetY", "events", "initialized"]);
const isPlain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const keyOf = (element: Node | Edge) => `${isNode(element) ? "n" : "e"}${element.id}`;

function serialize(element: Node | Edge) {
  const runtimeFields = isNode(element) ? nodeRuntimeFields : edgeRuntimeFields;
  return JSON.stringify(Object.fromEntries(Object.entries(element).filter(([key]) => !runtimeFields.has(key))));
}

// 合并时比较用：同样去掉运行态字段，对象的键按名称排序，内容相同只是键的先后不同不算修改。
function canonical(element: Node | Edge, runtimeFields: Set<string>) {
  return JSON.stringify(Object.fromEntries(Object.entries(element).filter(([key]) => !runtimeFields.has(key))),
    (_key, value: unknown) => isPlain(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
}

// 节点自定义 toJSON 的对象（如文本节点的输出）只在本机维护，序列化结果不代表其内容，不能据此改写。
const selfSerialized = (value: unknown) => isPlain(value) && typeof value.toJSON === "function";

// 原地写入且跳过相同的值，节点组件持有的 data 及其子对象、数组引用保持不变。
// 值为 undefined 的字段序列化后本来就不在对方的数据里（如 Vue Flow 给每个节点放的 parentNode），不删：删了会让画布上所有节点重新渲染。
function assign(target: Record<string, unknown>, source: Record<string, unknown>, runtimeFields?: Set<string>) {
  for (const key of Object.keys(target)) {
    const current = target[key];
    if (current !== undefined && !runtimeFields?.has(key) && !Object.hasOwn(source, key) && typeof current !== "function" && !selfSerialized(current)) delete target[key];
  }
  for (const [key, value] of Object.entries(source)) {
    if (key === "__proto__") continue;
    const current = target[key];
    if (runtimeFields?.has(key) || selfSerialized(current)) continue;
    if (isPlain(value) && isPlain(current)) assign(current, value);
    else if (JSON.stringify(current) !== JSON.stringify(value)) target[key] = value;
  }
}

function readChange(payload: CollabPayload): Change | undefined {
  const { nodes, edges, removedNodes = [], removedEdges = [] } = payload;
  const ids = (value: unknown): value is string[] => Array.isArray(value) && value.every(id => typeof id === "string");
  if (!Array.isArray(nodes) || !Array.isArray(edges) || !ids(removedNodes) || !ids(removedEdges)) return;
  if (!nodes.every(node => isPlain(node) && typeof node.id === "string" && isPlain(node.position)
    && Number.isFinite(node.position.x) && Number.isFinite(node.position.y))) return;
  if (!edges.every(edge => isPlain(edge) && typeof edge.id === "string" && typeof edge.source === "string" && typeof edge.target === "string")) return;
  return { nodes: nodes as Node[], edges: edges as Edge[], removedNodes, removedEdges };
}

// 谁改谁存：本地修改广播给其他人并照常保存；收到的修改只更新画布，不保存、不回发、不进入撤销。
export function useCanvasCollab(options: CollabOptions) {
  const room = inject<CollabRoom | undefined>("collabRoom", undefined);
  const { flow, canvasId, isPersistent } = options;
  // 远端写入后的元素序列化结果；监听回调与之相同即为远端修改。
  const echo = new Map<string, string>();
  const removedEcho = new Set<string>();
  const dirty = new Set<string>();
  // 消息发出到确认落盘之间也可能断线，重连时这些本地修改仍要保留。
  const unsaved = new Set<string>();
  // 无人在线时的本地修改，重新连上后合并到对方快照之上再广播。
  const unsynced = new Set<string>();
  let awaiting: ReturnType<typeof setTimeout> | undefined;
  let syncing: Promise<void> | undefined;
  const online = () => !!room?.client.value && room.peers.size > 0;
  // 节点存在画布 JSON 之外的内容（如文本正文）单独收发，由节点自己保存和应用。
  const nodeListeners = new Map<string, Set<(payload: unknown) => void>>();
  if (room) provide("nodeCollab", {
    peer: () => room.peer.value,
    onReconnect(listener) {
      // 等加入房间后再补存，成功时才能把独立文件的新版本通知其他人。
      let disconnected = pageStreamError.value;
      let lostPeers = false;
      return watch([() => pageStream.value?.collab ? room.client.value : pageStream.value?.stream, () => room.peers.size > 0], ([client, peers], [, previousPeers]) => {
        if (previousPeers && !peers) lostPeers = true;
        if (!client) disconnected = true;
        else if (disconnected || (lostPeers && peers)) {
          disconnected = false;
          if (peers) lostPeers = false;
          listener();
        }
      });
    },
    send(nodeId, payload) {
      const id = canvasId();
      if (id && online()) room.send({ type: "node", canvas: id, node: nodeId, payload });
    },
    on(nodeId, listener) {
      const listeners = nodeListeners.get(nodeId) ?? new Set();
      nodeListeners.set(nodeId, listeners.add(listener));
      return () => {
        listeners.delete(listener);
        if (!listeners.size && nodeListeners.get(nodeId) === listeners) nodeListeners.delete(nodeId);
      };
    },
  } satisfies NodeCollabContext);

  const broadcast = throttle(() => {
    const id = canvasId();
    if (!id || !dirty.size) return;
    if (!online()) {
      for (const key of dirty) unsynced.add(key);
      dirty.clear();
      return;
    }
    const order = new Map(flow.nodes.value.map((node, index) => [node.id, index]));
    const change: Change = { nodes: [], edges: [], removedNodes: [], removedEdges: [] };
    for (const key of dirty) {
      const elementId = key.slice(1);
      const element = key[0] === "n" ? flow.findNode(elementId) : flow.findEdge(elementId);
      if (!element) (key[0] === "n" ? change.removedNodes : change.removedEdges).push(elementId);
      else if (isPersistent(element)) (isNode(element) ? change.nodes : change.edges).push(JSON.parse(serialize(element)));
    }
    dirty.clear();
    // 父节点必须先于子节点加入画布。
    change.nodes.sort((left, right) => (order.get(left.id) ?? 0) - (order.get(right.id) ?? 0));
    room!.send({ type: "change", canvas: id, ...change });
  }, 50);

  function mark(key: string) {
    if (!room) return;
    unsaved.add(key);
    if (!online() || awaiting) {
      unsynced.add(key);
      return;
    }
    dirty.add(key);
    broadcast();
  }

  function changed(element: Node | Edge) {
    if (!canvasId()) return true;
    const key = keyOf(element);
    const expected = echo.get(key);
    if (expected !== undefined) {
      if (serialize(element) === expected) return false;
      echo.delete(key);
    }
    mark(key);
    return true;
  }

  function removed(element: Node | Edge) {
    if (!canvasId()) return true;
    const key = keyOf(element);
    if (removedEcho.delete(key)) return false;
    echo.delete(key);
    mark(key);
    return true;
  }

  function apply(change: Change) {
    const addedNodes = change.nodes.filter(node => {
      const live = flow.findNode(node.id);
      if (live && isPersistent(live)) assign(live as unknown as Record<string, unknown>, node as unknown as Record<string, unknown>, nodeRuntimeFields);
      return !live;
    });
    if (addedNodes.length) flow.addNodes(addedNodes);
    const addedEdges = change.edges.filter(edge => {
      const live = flow.findEdge(edge.id);
      if (live && isPersistent(live)) assign(live as unknown as Record<string, unknown>, edge as unknown as Record<string, unknown>, edgeRuntimeFields);
      return !live;
    });
    if (addedEdges.length) flow.addEdges(addedEdges);
    const removedNodes = change.removedNodes.filter(id => flow.findNode(id));
    const nodeIds = new Set(removedNodes);
    const edgeIds = new Set(change.removedEdges);
    // 节点与相连连线的删除可能分两条消息到达；随节点一起删除的连线同样记为他人的修改，不当作本人删除去保存和记入撤销。
    const removedEdges = flow.edges.value.filter(edge => edgeIds.has(edge.id)
      || isPersistent(edge) && (nodeIds.has(edge.source) || nodeIds.has(edge.target))).map(edge => edge.id);
    for (const id of removedEdges) removedEcho.add(`e${id}`);
    for (const id of removedNodes) removedEcho.add(`n${id}`);
    if (removedEdges.length) flow.removeEdges(removedEdges);
    if (removedNodes.length) flow.removeNodes(removedNodes);
    const nodes = change.nodes.flatMap(node => flow.findNode(node.id) ?? []);
    const edges = change.edges.flatMap(edge => flow.findEdge(edge.id) ?? []);
    for (const element of [...nodes, ...edges]) echo.set(keyOf(element), serialize(element));
    options.rebase(nodes, edges, removedNodes, removedEdges);
  }

  function indexElements({ nodes, edges }: CanvasElements) {
    return new Map<string, string>([
      ...nodes.map(node => [`n${node.id}`, canonical(node, nodeRuntimeFields)] as const),
      ...edges.map(edge => [`e${edge.id}`, canonical(edge, edgeRuntimeFields)] as const),
    ]);
  }

  // 重连时先保留刷新前尚未保存的增删改，其余元素照常采用在线成员的快照。
  function restoreChanges(base: CanvasElements, draft: CanvasElements) {
    const before = indexElements(base);
    const now = indexElements(draft);
    for (const key of new Set([...before.keys(), ...now.keys()])) {
      if (before.get(key) === now.get(key)) continue;
      unsynced.add(key);
      unsaved.add(key);
    }
  }

  // 和磁盘上的画布三方合并，三份都是画布文件里的节点和连线：base 是上次读到或写入的画布，local 是本页现在的画布，remote 是磁盘上别处保存的画布。
  // 本页没改过的节点和连线换成磁盘上的（包括对方新增和删除的），本页改过的保留；返回双方都改过、保留了本页版本的个数。
  // ACT: 以整个节点或连线为单位，双方改了同一个节点时保留本页的，对方对这个节点的修改不再合并；要逐字段合并时改这里。
  function merge(base: CanvasElements, local: CanvasElements, remote: CanvasElements, reconnecting = false) {
    const [before, now, disk] = [indexElements(base), indexElements(local), indexElements(remote)];
    // 断线前收到过的协作修改也可能与上次读盘不同，重连时只保留本人尚未保存的元素。
    const edited = (key: string) => reconnecting ? unsaved.has(key) : now.get(key) !== before.get(key);
    const take = (key: string) => !edited(key) && now.get(key) !== disk.get(key);
    apply({
      nodes: remote.nodes.filter(node => take(`n${node.id}`)),
      edges: remote.edges.filter(edge => take(`e${edge.id}`)),
      removedNodes: local.nodes.filter(node => !disk.has(`n${node.id}`) && take(`n${node.id}`)).map(node => node.id),
      removedEdges: local.edges.filter(edge => !disk.has(`e${edge.id}`) && take(`e${edge.id}`)).map(edge => edge.id),
    });
    let conflicts = 0;
    for (const key of new Set([...now.keys(), ...disk.keys(), ...before.keys()])) {
      const value = now.get(key);
      if (edited(key) && disk.get(key) !== before.get(key) && value !== disk.get(key)) conflicts++;
    }
    return conflicts;
  }

  // 合并完成后补发离线期间的本地修改，并由本人保存合并后的画布。
  function release() {
    clearTimeout(awaiting);
    awaiting = undefined;
    for (const key of unsynced) dirty.add(key);
    unsynced.clear();
    if (!dirty.size) return;
    broadcast();
    options.save();
  }

  function request() {
    if (awaiting || !canvasId() || !options.ready() || !online()) return;
    // ACT: 对方没有打开这个画布时收不到快照，5 秒后直接补发本地修改。
    awaiting = setTimeout(release, 5000);
    room!.send({ type: "open", canvas: canvasId() });
  }

  function applySnapshot(change: Change) {
    const keep = (key: string) => unsynced.has(key) || dirty.has(key);
    const nodeIds = new Set(change.nodes.map(node => node.id));
    const edgeIds = new Set(change.edges.map(edge => edge.id));
    // 重连收到的是整张画布。相同的元素不算对方的改动，否则会把本人的撤销记录也覆盖掉。
    apply({
      nodes: change.nodes.filter(node => {
        const live = flow.findNode(node.id);
        return !keep(`n${node.id}`) && (!live || canonical(live, nodeRuntimeFields) !== canonical(node, nodeRuntimeFields));
      }),
      edges: change.edges.filter(edge => {
        const live = flow.findEdge(edge.id);
        return !keep(`e${edge.id}`) && (!live || canonical(live, edgeRuntimeFields) !== canonical(edge, edgeRuntimeFields));
      }),
      removedNodes: flow.nodes.value.filter(node => isPersistent(node) && !nodeIds.has(node.id) && !keep(`n${node.id}`)).map(node => node.id),
      removedEdges: flow.edges.value.filter(edge => isPersistent(edge) && !edgeIds.has(edge.id) && !keep(`e${edge.id}`)).map(edge => edge.id),
    });
    release();
  }

  async function handle(event: CollabEvent) {
    const id = canvasId();
    if (event.type === "join") {
      // 局域网同时重连时，两边按运行时长估算都可能认为自己更早。无需请求快照的一方也主动补发离线修改。
      if (event.older) request();
      else if (!awaiting && unsynced.size) release();
      return;
    }
    if (event.type !== "message" || !id || event.payload.canvas !== id) return;
    const { payload } = event;
    if (payload.type === "change") {
      const change = readChange(payload);
      if (!change) return;
      if (awaiting && unsynced.size) {
        change.nodes = change.nodes.filter(node => !unsynced.has(`n${node.id}`));
        change.edges = change.edges.filter(edge => !unsynced.has(`e${edge.id}`));
        change.removedNodes = change.removedNodes.filter(id => !unsynced.has(`n${id}`));
        change.removedEdges = change.removedEdges.filter(id => !unsynced.has(`e${id}`));
      }
      apply(change);
    } else if (payload.type === "node" && typeof payload.node === "string") {
      for (const listener of nodeListeners.get(payload.node) ?? []) listener(payload.payload);
    } else if (payload.type === "open" && options.ready()) {
      // 本页刚恢复连接时先补读磁盘，避免把断线前的旧画面发给后来者。
      const client = room!.client.value;
      if (syncing) await syncing;
      if (!client || client !== room!.client.value || id !== canvasId() || !options.ready()) return;
      const nodes = flow.nodes.value.filter(isPersistent).map(node => JSON.parse(serialize(node)));
      const edges = flow.edges.value.filter(isPersistent).map(edge => JSON.parse(serialize(edge)));
      room!.send({ type: "snapshot", canvas: id, to: event.client, nodes, edges });
    } else if (payload.type === "snapshot" && awaiting && payload.to === room!.client.value) {
      const change = readChange(payload);
      if (change) applySnapshot(change);
    }
  }

  watch(pageStreamError, (disconnected, _, onCleanup) => {
    if (disconnected) return;
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    syncing = options.reconnect(controller.signal).finally(() => {
      if (!controller.signal.aborted) syncing = undefined;
    });
  });
  if (room) {
    onScopeDispose(room.on(handle));
    // 画布晚于房间打开时才主动请求。重连的 hello 和 join 可能同批到达，不能因 client 变化再反向请求。
    watch(() => !!canvasId() && options.ready(), ready => { if (ready) request(); });
    watch(room.client, client => {
      if (client) return;
      clearTimeout(awaiting);
      awaiting = undefined;
      for (const key of unsaved) unsynced.add(key);
      broadcast.flush();
    }, { flush: "sync" });
  }
  onScopeDispose(() => {
    clearTimeout(awaiting);
    broadcast.flush();
  });
  return { room, changed, added: changed, removed, merge, restoreChanges, saved: () => unsaved.clear() };
}
