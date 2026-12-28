import { nextTick, onScopeDispose, shallowReactive, shallowRef, toRaw } from "vue";
import type { GraphNode, useVueFlow } from "@vue-flow/core";
import { mountPendingNodes, mountPendingNodesKey, useNodeEvent } from "@toonflow/nodes-scaffold/nodeEvent";

// 节点还没测量时，按这个尺寸上限估算它是否在视口里，与节点骨架判断“在视口附近”时一致。
const estimatedSize = 600;

// 载入画布时 data.handles 可能已有快照，实际端口和接收规则要等插件挂载后才能用。
export const nodeMounts = shallowReactive(new WeakMap<GraphNode, {
  readonly element: HTMLDivElement | null;
  readonly ready: boolean;
  readonly pending?: Promise<void>;
}>());

export function isNodeReady(node: GraphNode) {
  return !node.type.startsWith("remote-") || !!nodeMounts.get(node)?.ready;
}

export function canConnectNode(node: GraphNode) {
  return node.connectable !== false && isNodeReady(node);
}

// 插件未挂载时 copy 事件没有监听器，直接复制快照会让副本沿用原节点的正文路径。
export async function copyNodeData(flow: ReturnType<typeof useVueFlow>, node: GraphNode) {
  if (!isNodeReady(node)) await mountRemoteNode(flow, node);
  return useNodeEvent(node.id, flow).emit("copy");
}

export async function mountRemoteNode(flow: ReturnType<typeof useVueFlow>, node?: GraphNode) {
  if (!node) throw new Error("节点创建失败");
  const { id, type } = node;
  await nextTick();
  if (flow.findNode(id) !== node || node.type !== type) throw new Error("节点已变化，请重新操作");
  await mountPendingNodes(flow, id);
  const mount = nodeMounts.get(node);
  // 复用 remoteNode 已发起的加载，等组件替换加载占位并注册端口。
  await mount?.pending;
  await nextTick();
  if (flow.findNode(id) !== node || node.type !== type || nodeMounts.get(node) !== mount) throw new Error("节点已变化，请重新操作");
  if (!mount?.ready) throw new Error("节点未能正常加载，请刷新节点后重试");
  return node;
}

/**
 * 几千个节点的画布打开时，视口外的节点先显示加载占位，空闲时由近到远分批挂上，画布不必等全部节点挂完才出现。
 * 复制、删除、节点函数和文档视图要用节点自己的组件：用到哪个先挂哪个，Agent 操作画布前把剩下的一次挂完。
 * 分组里的节点不延后：位置相对分组，估算不准；占位换成节点时尺寸一变，分组还会重新贴合。
 * ACT: 每批的数量按上一批的脚本用时调到约 40 毫秒，随后一帧的排版和测量没有算进去；页面一直不空闲时最多 0.5 秒挂一批。
 * 每批另有一笔和节点总数成正比的开销（Vue Flow 检查节点是否都量过尺寸、整理按钮判断能否整理等），批太小总用时反而成倍增加。
 */
export function useDeferredNodes(flow: ReturnType<typeof useVueFlow>) {
  const pending = new Map<string, () => void>();
  // 正在挂载的节点：节点挂载时会写入自己的数据（如补上默认输出），这不算修改，自动保存和撤销记录据此跳过。
  const mounting = new Set<string>();
  let batchSize = 32;
  let scheduled = false;
  let waitingSince = 0;

  function isNear(node: GraphNode) {
    const { width, height } = flow.dimensions.value;
    if (!width || !height) return true;
    const { x, y, zoom } = flow.viewport.value;
    const left = node.position.x * zoom + x;
    const top = node.position.y * zoom + y;
    return left < width && top < height && left > -estimatedSize * zoom && top > -estimatedSize * zoom;
  }

  // 在节点组件的 setup 里调用，返回节点是否还在等待挂载。
  function defer(node?: GraphNode) {
    const deferred = shallowRef(!!node && !node.parentNode && !isNear(node));
    if (node && deferred.value) {
      pending.set(node.id, () => { deferred.value = false; });
      onScopeDispose(() => pending.delete(node.id));
      schedule();
    }
    return deferred;
  }

  // 不传 ID 时挂上全部；没有要挂的节点时返回 undefined，调用方不用多等一轮。
  function mount(ids = [...pending.keys()]) {
    const ready = ids.filter(id => pending.has(id));
    if (!ready.length) return;
    for (const id of ready) {
      pending.get(id)!();
      pending.delete(id);
      mounting.add(id);
    }
    return nextTick().finally(() => { for (const id of ready) mounting.delete(id); });
  }

  // 每批挂离视口中心最近的节点，画布移动后跟着新的视口走。
  async function mountBatch(deadline?: IdleDeadline) {
    scheduled = false;
    if (!pending.size) return void (waitingSince = 0);
    // 拖动、缩放画布时每帧之间只剩几毫秒空闲，这时挂一批会让操作掉帧：先等一等，最多等 0.5 秒。
    const now = performance.now();
    waitingSince ||= now;
    if (deadline && deadline.timeRemaining() < 20 && now - waitingSince < 500) return schedule();
    waitingSince = 0;
    const { width, height } = flow.dimensions.value;
    const { x, y, zoom } = flow.viewport.value;
    const centerX = (width / 2 - x) / zoom;
    const centerY = (height / 2 - y) / zoom;
    const nearest = [...pending.keys()].map(id => {
      const position = toRaw(flow.findNode(id))?.position;
      return { id, distance: position ? (position.x - centerX) ** 2 + (position.y - centerY) ** 2 : 0 };
    }).sort((a, b) => a.distance - b.distance).slice(0, batchSize);
    const started = performance.now();
    await mount(nearest.map(item => item.id));
    batchSize = Math.min(200, Math.max(8, Math.round(batchSize * 40 / Math.max(1, performance.now() - started))));
    schedule();
  }

  function schedule() {
    if (scheduled || !pending.size) return;
    scheduled = true;
    if (typeof requestIdleCallback === "function") requestIdleCallback(mountBatch, { timeout: 200 });
    else setTimeout(mountBatch, 16);
  }

  Object.defineProperty(flow, mountPendingNodesKey, { configurable: true, value: (id?: string) => mount(id === undefined ? undefined : [id]) });
  onScopeDispose(() => pending.clear());
  return { defer, mount, mounting };
}
