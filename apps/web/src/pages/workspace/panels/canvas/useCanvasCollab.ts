import { inject, nextTick, onScopeDispose, provide, ref, watch } from "vue";
import { debounce, throttle } from "lodash-es";
import { isNode, type Edge, type GraphNode, type Node, type useVueFlow } from "@vue-flow/core";
import type { CanvasCommit } from "@/lib/canvasDelta";
import type { NodeCollabContext } from "@toonflow/nodes-scaffold/nodeDocument";
import { isNodeOutput } from "@toonflow/nodes-scaffold/values";
import type { CollabEvent, CollabPayload, CollabRoom } from "@/lib/collab";
import { pageStream, pageStreamError } from "@/lib/pageEvents";
import { currentUser, publicWeb } from "@/stores/multiTenant";
import { promoteChild } from "./selectionNodes";
import { edgeRuntimeFields, nodeRuntimeFields } from "./canvasFields";
type Change = { nodes: Node[]; edges: Edge[]; removedNodes: string[]; removedEdges: string[] };
type CanvasElements = { nodes: Node[]; edges: Edge[] };
type CollabOptions = {
  flow: ReturnType<typeof useVueFlow>;
  canvasId: () => string;
  ready: () => boolean;
  isPersistent: (element: Node | Edge) => boolean;
  beforeRemove: (id: string) => void;
  rebase: (nodes: Node[], edges: Edge[], removedNodes: string[], removedEdges: string[]) => void;
  save: () => void;
  reconnect: (signal: AbortSignal) => Promise<void>;
  receive: (event: CanvasCommit) => void;
};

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
    if (current === value || runtimeFields?.has(key) || selfSerialized(current)) continue;
    // 与节点本地替换素材保持一致。预览、播放器和下载按媒体值对象的变化释放旧地址。
    if (isPlain(value) && isPlain(current) && !(key === "value" && isNodeOutput(source))) assign(current, value);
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

// 单机沿用局域网同伴同步。多租户仅消费服务端已落盘的增量，独立正文仍经节点频道同步。
export function useCanvasCollab(options: CollabOptions) {
  const room = inject<CollabRoom | undefined>("collabRoom", undefined);
  const { flow, canvasId, isPersistent } = options;
  // 远端写入后的元素序列化结果；监听回调与之相同即为远端修改。
  const echo = new Map<string, string>();
  const removedEcho = new WeakSet<Node | Edge>();
  const remoteNodes = new WeakSet<Node>();
  const mounting = new WeakSet<Node>();
  const dirty = new Set<string>();
  const receivedWhileOpening = new Set<string>();
  const unsaved = new Set<string>();
  const unsynced = new Set<string>();
  let awaiting: ReturnType<typeof setTimeout> | undefined;
  let syncing: Promise<void> | undefined;
  const reconnecting = ref(false);
  const waiting = () => !!awaiting || (publicWeb.value && !!syncing);
  const online = () => !!room?.client.value && room.peers.size > 0;
  const isRemoteChange = (id: string) => echo.has("n" + id);
  // 节点存在画布 JSON 之外的内容（如文本正文）单独收发，由节点自己保存和应用。
  const nodeListeners = new Map<string, Set<(payload: unknown) => void>>();
  const reconnectListeners = new Set<() => void | Promise<void>>();
  async function refreshNodes() {
    await Promise.all([...reconnectListeners].map(async listener => {
      try { await listener(); }
      catch (error) { console.error("同步节点正文失败", error); }
    }));
  }
  if (room) provide("nodeCollab", {
    // 房间连接编号在刷新和主备切换后会变化，媒体任务始终归属于提交账号。
    peer: () => publicWeb.value ? currentUser.value?.id ?? "" : room.peer.value,
    sharedProject: publicWeb.value,
    isRemoteChange,
    isRemoteNode(id) {
      const node = flow.findNode(id);
      return !!node && remoteNodes.has(node);
    },
    onReconnect(listener) {
      reconnectListeners.add(listener);
      return () => reconnectListeners.delete(listener);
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

  // 打组、解组和复制子图会在同一轮触发多个监听。先收齐父子关系和连线再发送。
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
      else if (isPersistent(element)) {
        (isNode(element) ? change.nodes : change.edges).push(JSON.parse(serialize(element)));
      }
    }
    dirty.clear();
    // 父节点必须先于子节点加入画布。
    change.nodes.sort((left, right) => (order.get(left.id) ?? 0) - (order.get(right.id) ?? 0));
    room!.send({ type: "change", canvas: id, ...change });
  }, 50, { leading: false });

  function mark(key: string) {
    if (!room) return;
    unsaved.add(key);
    if (publicWeb.value) return;
    if (!online() || waiting()) {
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
      const current = serialize(element);
      if (current === expected) return false;
      // 远端新节点挂载时会补齐端口、输出和默认参数，这些初始化值不能作为本地修改回发。
      if (isNode(element) && mounting.has(element)) {
        echo.set(key, current);
        return false;
      }
      echo.delete(key);
    }
    mark(key);
    return true;
  }

  function removed(element: Node | Edge) {
    if (!canvasId()) return true;
    if (removedEcho.delete(element)) return false;
    const key = keyOf(element);
    echo.delete(key);
    mark(key);
    return true;
  }

  function detachChildren(removing: Set<string>) {
    const detached: GraphNode[] = [];
    if (!removing.size) return detached;
    for (const node of flow.nodes.value) {
      if (!node.parentNode || !removing.has(node.parentNode) || removing.has(node.id)) continue;
      flow.updateNode(node.id, promoteChild(node, flow.findNode, id => !removing.has(id)));
      detached.push(node);
    }
    return detached;
  }

  // 本地副本会先插入。补读后按实际提交顺序排列，保持插件临时节点的位置及对象引用。
  function restoreOrder<T extends Node | Edge>(items: T[], order: { id: string }[]) {
    const byId = new Map(items.filter(isPersistent).map(item => [item.id, item]));
    if (byId.size !== order.length || !order.every(item => byId.has(item.id))) return;
    let index = 0;
    const next = items.map(item => isPersistent(item) ? byId.get(order[index++]!.id)! : item);
    if (next.some((item, i) => items[i] !== item)) items.splice(0, items.length, ...next);
  }

  function apply(change: Change, fromPeer = false, order?: CanvasElements) {
    const incomingIds = new Set(change.nodes.map(node => node.id));
    const addedNodes = change.nodes.filter(node => {
      const live = flow.findNode(node.id);
      // 解组后收到另一端按旧分组发来的修改时，保留当前坐标系，不能恢复悬空的父引用。
      if (node.parentNode && !incomingIds.has(node.parentNode) && !flow.findNode(node.parentNode)) {
        node.parentNode = live?.parentNode;
        if (live) node.position = { ...live.position };
        node.extent = undefined;
        node.expandParent = false;
      }
      if (live && isPersistent(live)) assign(live as unknown as Record<string, unknown>, node as unknown as Record<string, unknown>, nodeRuntimeFields);
      return !live;
    });
    if (addedNodes.length) flow.addNodes(addedNodes);
    if (fromPeer && addedNodes.length) {
      const incoming = addedNodes.flatMap(node => flow.findNode(node.id) ?? []);
      for (const node of incoming) {
        remoteNodes.add(node);
        mounting.add(node);
      }
      void nextTick(() => incoming.forEach(node => mounting.delete(node)));
    }
    // 撤销会重建整份边列表。内容未变的边不属于对方的修改，不能覆盖本页撤销记录。
    change.edges = change.edges.filter(edge => {
      const live = flow.findEdge(edge.id);
      return !live || canonical(live, edgeRuntimeFields) !== canonical(edge, edgeRuntimeFields);
    });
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
    const detached = detachChildren(nodeIds);
    for (const id of removedEdges) {
      removedEcho.add(flow.findEdge(id)!);
      echo.delete(`e${id}`);
    }
    for (const id of removedNodes) {
      options.beforeRemove(id);
      removedEcho.add(flow.findNode(id)!);
      echo.delete(`n${id}`);
    }
    if (removedEdges.length) flow.removeEdges(removedEdges);
    if (removedNodes.length) flow.removeNodes(removedNodes);
    if (order) {
      restoreOrder(flow.nodes.value, order.nodes);
      restoreOrder(flow.edges.value, order.edges);
    }

    const nodes = change.nodes.flatMap(node => flow.findNode(node.id) ?? []);
    for (const child of detached) if (!incomingIds.has(child.id)) nodes.push(child);
    const edges = change.edges.flatMap(edge => flow.findEdge(edge.id) ?? []);
    if (fromPeer && awaiting) {
      for (const element of [...nodes, ...edges]) receivedWhileOpening.add(keyOf(element));
      for (const id of change.removedNodes) receivedWhileOpening.add(`n${id}`);
      for (const id of edgeIds) receivedWhileOpening.add(`e${id}`);
    }
    for (const element of [...nodes, ...edges]) echo.set(keyOf(element), serialize(element));
    if (nodes.length || edges.length || removedNodes.length || removedEdges.length) {
      options.rebase(nodes, edges, removedNodes, removedEdges);
    }
  }

  function indexElements({ nodes, edges }: CanvasElements) {
    return new Map<string, string>([
      ...nodes.map(node => [`n${node.id}`, canonical(node, nodeRuntimeFields)] as const),
      ...edges.map(edge => [`e${edge.id}`, canonical(edge, edgeRuntimeFields)] as const),
    ]);
  }

  // 仅单机模式存在多个独立文件写入者。
  function restoreChanges(base: CanvasElements, draft: CanvasElements) {
    const before = indexElements(base);
    const now = indexElements(draft);
    for (const key of new Set([...before.keys(), ...now.keys()])) {
      if (before.get(key) !== now.get(key)) {
        unsynced.add(key);
        unsaved.add(key);
      }
    }
  }

  function merge(base: CanvasElements, local: CanvasElements, remote: CanvasElements, reconnecting = false) {
    const before = indexElements(base);
    const now = indexElements(local);
    const disk = indexElements(remote);
    const edited = (key: string) => unsaved.has(key) || (!reconnecting && now.get(key) !== before.get(key));
    const take = (key: string) => !edited(key) && now.get(key) !== disk.get(key);
    apply({
      nodes: remote.nodes.filter(node => take("n" + node.id)),
      edges: remote.edges.filter(edge => take("e" + edge.id)),
      removedNodes: local.nodes.filter(node => !disk.has("n" + node.id) && take("n" + node.id)).map(node => node.id),
      removedEdges: local.edges.filter(edge => !disk.has("e" + edge.id) && take("e" + edge.id)).map(edge => edge.id),
    });
    let conflicts = 0;
    for (const key of new Set([...now.keys(), ...disk.keys(), ...before.keys()])) {
      if (edited(key) && disk.get(key) !== before.get(key) && now.get(key) !== disk.get(key)) conflicts++;
    }
    return conflicts;
  }

  function release() {
    clearTimeout(awaiting);
    awaiting = undefined;
    if (!syncing) reconnecting.value = false;
    receivedWhileOpening.clear();
    for (const key of unsynced) dirty.add(key);
    unsynced.clear();
    if (!dirty.size) return;
    broadcast();
    options.save();
  }

  function request() {
    if (publicWeb.value || waiting() || !canvasId() || !options.ready() || !online()) return;
    // ACT: 对方没有打开这个画布时收不到快照，5 秒后直接补发本地修改。
    awaiting = setTimeout(release, 5000);
    room!.send({ type: "open", canvas: canvasId() });
  }

  function applySnapshot(change: Change) {
    const keep = (key: string) => unsynced.has(key) || dirty.has(key) || receivedWhileOpening.has(key);
    const nodeIds = new Set(change.nodes.map(node => node.id));
    const edgeIds = new Set(change.edges.map(edge => edge.id));
    // 重连收到的是整张画布。相同的元素不算对方的改动，否则会把本人的撤销记录也覆盖掉。
    apply({
      nodes: change.nodes.filter(node => {
        const live = flow.findNode(node.id);
        return !keep("n" + node.id) && (!live || canonical(live, nodeRuntimeFields) !== canonical(node, nodeRuntimeFields));
      }),
      edges: change.edges.filter(edge => {
        const live = flow.findEdge(edge.id);
        return !keep(`e${edge.id}`) && (!live || canonical(live, edgeRuntimeFields) !== canonical(edge, edgeRuntimeFields));
      }),
      removedNodes: flow.nodes.value.filter(node => {
        const key = "n" + node.id;
        if (!isPersistent(node) || nodeIds.has(node.id) || receivedWhileOpening.has(key)) return false;
        return !keep(key);
      }).map(node => node.id),
      removedEdges: flow.edges.value.filter(edge => isPersistent(edge) && !edgeIds.has(edge.id) && !keep(`e${edge.id}`)).map(edge => edge.id),
    }, true);
    release();
  }

  async function handle(event: CollabEvent) {
    const id = canvasId();
    if (event.type === "commit" && event.canvas === id) return options.receive(event);
    if (!publicWeb.value && event.type === "join") {
      // 局域网同时重连时，两边按运行时长估算都可能认为自己更早。无需请求快照的一方也主动补发离线修改。
      if (event.older) request();
      else if (!waiting() && unsynced.size) release();
      return;
    }
    if (event.type !== "message" || !id || event.payload.canvas !== id) return;
    const { payload } = event;
    if (payload.type === "change" && !publicWeb.value) {
      const change = readChange(payload);
      if (!change) return;
      const take = (key: string) => !dirty.has(key) && !(waiting() && unsynced.has(key));
      change.nodes = change.nodes.filter(node => take("n" + node.id));
      change.edges = change.edges.filter(edge => take("e" + edge.id));
      change.removedNodes = change.removedNodes.filter(id => take("n" + id));
      change.removedEdges = change.removedEdges.filter(id => take("e" + id));
      apply(change, true);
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

  // 主备切换时，在途正文可能在第一次补读后才落盘，旧房间也无法再广播。
  // 同伴集中离开、返回和本页重连共用一次延后核对。
  const refresh = debounce(refreshNodes, 1000);
  onScopeDispose(refresh.cancel);
  // 多租户收到房间 hello 后再补读，不能在公共事件流刚恢复时就允许编辑。
  watch(() => publicWeb.value && room ? !room.client.value : pageStreamError.value, (disconnected, _, onCleanup) => {
    if (disconnected) {
      reconnecting.value = true;
      return;
    }
    if (!reconnecting.value) return;
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    syncing = options.reconnect(controller.signal).then(async () => {
      if (!publicWeb.value) return;
      // 只补读仍挂载的正文。新挂载的节点自行加载。
      await nextTick();
      if (controller.signal.aborted) return;
      await refreshNodes();
      if (!controller.signal.aborted) refresh();
    }).finally(() => {
      if (controller.signal.aborted) return;
      syncing = undefined;
      if (!awaiting) reconnecting.value = false;
    });
  }, { flush: "sync", immediate: true });
  if (room) {
    onScopeDispose(room.on(handle));
    let lostPeers = false;
    watch([() => pageStream.value?.collab ? room.client.value : pageStream.value?.stream, () => room.peers.size],
      ([client, peers], [previous, previousPeers]) => {
        if (!client) {
          refresh.cancel();
          lostPeers = false;
        } else if (peers < previousPeers) {
          lostPeers = true;
          if (publicWeb.value) refresh();
        } else if ((!publicWeb.value && client !== previous) || (lostPeers && peers > previousPeers)) {
          lostPeers = false;
          refresh();
        }
      });
    // 画布晚于房间打开时才主动请求。重连的 hello 和 join 可能同批到达，不能因 client 变化再反向请求。
    watch(() => !!canvasId() && options.ready(), ready => { if (ready) request(); });
    watch(room.client, client => {
      if (client) return;
      clearTimeout(awaiting);
      awaiting = undefined;
      receivedWhileOpening.clear();
      if (publicWeb.value) return;
      for (const key of unsaved) unsynced.add(key);
      broadcast.flush();
    }, { flush: "sync" });
  }
  onScopeDispose(() => {
    clearTimeout(awaiting);
    broadcast.flush();
  });
  watch(canvasId, id => {
    if (id) return;
    unsaved.clear();
    unsynced.clear();
    dirty.clear();
    echo.clear();
  }, { flush: "sync" });
  const sameEdge = (before: Edge, after: Edge) => canonical(before, edgeRuntimeFields) === canonical(after, edgeRuntimeFields);
  // 只由正在编辑子节点的一方调整共享分组，避免加载骨架和其他设备的测量结果反复覆盖已保存的组尺寸。
  const canFitParent = (id: string) => !publicWeb.value || (!!room?.client.value && unsaved.has("n" + id) && !isRemoteChange(id));
  return { room, restoring: reconnecting, canFitParent, sameEdge, changed, removed, merge, restoreChanges,
    saved: () => unsaved.clear(), apply: (change: Change, order?: CanvasElements) => apply(change, true, order) };
}
