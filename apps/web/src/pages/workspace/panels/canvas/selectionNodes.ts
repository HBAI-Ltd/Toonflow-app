import type { GraphNode, Node, useVueFlow } from "@vue-flow/core";
import { mountPendingNodes, useNodeEvent } from "@toonflow/nodes-scaffold/nodeEvent";

// 选区外框与节点之间的画布距离，连线按钮和工具栏共用此基准。
export const selectionPadding = 12;

// 缩小画布时让选中的分组标题保持约 10px，限制极小缩放下的外扩。
export function groupTitleScale(zoom: number) {
  return Math.min(3, Math.max(1, 10 / (12 * zoom)));
}

// 分组顶部相对选区的位置与视口无关，平移和缩放时复用。
export function selectionGroupOffset(nodes: GraphNode[]) {
  if (!nodes.some(node => node.type === "canvasGroup")) return Infinity;
  let top = Infinity;
  let groupTop = Infinity;
  for (const node of nodes) {
    const y = node.computedPosition.y;
    top = Math.min(top, y);
    if (node.type === "canvasGroup") groupTop = Math.min(groupTop, y);
  }
  return groupTop - top;
}

// 协作合并和撤销快照都可能只保留分组的子节点。沿旧父链换算到仍存在的最近祖先。
export function promoteChild(node: Node, findNode: (id: string) => GraphNode | undefined, kept: (id: string) => boolean) {
  const position = { ...node.position };
  let parent = node.parentNode;
  const visited = new Set([node.id]);
  while (parent && !kept(parent) && !visited.has(parent)) {
    const group: GraphNode | undefined = findNode(parent);
    if (!group) break;
    visited.add(parent);
    position.x += group.position.x;
    position.y += group.position.y;
    parent = group.parentNode;
  }
  return { position, parentNode: parent && !visited.has(parent) && kept(parent) ? parent : undefined, extent: undefined, expandParent: false };
}

// 只在执行操作时检查，避免拖动过程中逐帧遍历画布。
export function selectionInProgress(flow: ReturnType<typeof useVueFlow>) {
  return flow.userSelectionActive.value || flow.nodes.value.some(node => node.dragging);
}

export function getSelectionRoots(selection: GraphNode[], nodes: GraphNode[]) {
  const selected = new Map(selection.map(node => [node.id, node]));
  const byId = new Map(nodes.map(node => [node.id, node]));
  return [...selected.values()].filter(node => {
    const visited = new Set([node.id]);
    let parentId = node.parentNode;
    while (parentId && !visited.has(parentId)) {
      if (selected.has(parentId)) return false;
      visited.add(parentId);
      parentId = byId.get(parentId)?.parentNode;
    }
    return true;
  });
}

// 组操作会递归处理所有成员。只要有一个成员缺席，就不能保留该组及其祖先，
// 否则复制或删除会把隐藏、不可选或已反选的节点重新带进来。
export function pruneIncompleteGroups(ids: Set<string>, nodes: GraphNode[], lookup: ReadonlyMap<string, GraphNode>) {
  if (!ids.size) return;
  for (const node of nodes) {
    if (!node.parentNode || !ids.has(node.parentNode) || ids.has(node.id)) continue;
    for (const group of getNodeAncestors(node, lookup)) ids.delete(group.id);
  }
}

// 搜索、点选和操作选区都先按同一规则展开分组，避免重新带入被排除的成员。
export function selectableMembers(flow: ReturnType<typeof useVueFlow>, selection: GraphNode[], include?: (node: GraphNode) => boolean) {
  const grouped = selection.some(node => node.type === "canvasGroup");
  const members = grouped ? getSelectionTree(selection, flow.nodes.value) : selection;
  const ids = new Set(members.filter(node => !node.hidden && node.selectable !== false && (!include || include(node))).map(node => node.id));
  if (grouped) pruneIncompleteGroups(ids, members, flow.nodeLookup.value);
  return { members, ids };
}

export function getSelectableTree(flow: ReturnType<typeof useVueFlow>, selection: GraphNode[]) {
  const { members, ids } = selectableMembers(flow, selection);
  return members.filter(node => ids.has(node.id));
}

// 删除菜单、工具栏和快捷键共用同一份可删除名单。受保护成员和它的祖先必须一起保留。
export function getDeletableSelection(flow: ReturnType<typeof useVueFlow>, selection: GraphNode[]) {
  const members = getSelectableTree(flow, selection);
  const protectedGroups = new Set(members.filter(node => node.type === "canvasGroup" && node.deletable === false).map(node => node.id));
  const ids = new Set<string>();
  for (const node of members) {
    if (node.deletable === false) continue;
    if (protectedGroups.size && getNodeAncestors(node, flow.nodeLookup.value).some(parent => protectedGroups.has(parent.id))) continue;
    ids.add(node.id);
  }
  pruneIncompleteGroups(ids, members, flow.nodeLookup.value);
  return members.filter(node => ids.has(node.id));
}

export function getSelectionTree(selection: GraphNode[], nodes: GraphNode[]) {
  const children = new Map<string, GraphNode[]>();
  for (const node of nodes) {
    if (!node.parentNode) continue;
    const siblings = children.get(node.parentNode) ?? [];
    siblings.push(node);
    children.set(node.parentNode, siblings);
  }
  const result: GraphNode[] = [];
  const visited = new Set<string>();
  function visit(node: GraphNode) {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    result.push(node);
    children.get(node.id)?.forEach(visit);
  }
  getSelectionRoots(selection, nodes).forEach(visit);
  selection.forEach(visit);
  return result;
}

export async function deleteCanvasNodes(flow: ReturnType<typeof useVueFlow>, nodes: GraphNode[], signal: AbortSignal) {
  const parents = new Map(nodes.map(node => [node.id, node.parentNode]));

  function checkNode(node: GraphNode) {
    signal.throwIfAborted();
    if (flow.findNode(node.id) !== node || node.parentNode !== parents.get(node.id)) throw new Error("节点或分组已变化，请重新删除");
    if (node.deletable === false) throw new Error(`节点不允许删除：${node.id}`);
  }

  function checkRemoval() {
    nodes.forEach(checkNode);
    for (const node of flow.nodes.value) {
      if (node.parentNode && parents.has(node.parentNode) && !parents.has(node.id)) {
        throw new Error(`请先删除此节点的子节点：${node.parentNode}`);
      }
    }
    const edges = flow.getConnectedEdges(nodes);
    const blocked = edges.find(edge => edge.deletable === false);
    if (blocked) throw new Error(`节点存在不可删除的连接：${parents.has(blocked.source) ? blocked.source : blocked.target}`);
    return edges;
  }

  checkRemoval();
  // 屏幕外的节点分批挂载，按原顺序等待每个节点保存、停止任务，期间不逐个更新画布。
  const batchSize = 32;
  let started = performance.now();
  for (let offset = 0; offset < nodes.length; offset += batchSize) {
    if (performance.now() - started >= 16) {
      await new Promise(resolve => setTimeout(resolve, 0));
      started = performance.now();
    }
    signal.throwIfAborted();
    const batch = nodes.slice(offset, offset + batchSize);
    const mounting = batch.map(node => mountPendingNodes(flow, node.id)).filter(Boolean);
    if (mounting.length) await Promise.all(mounting);
    for (const node of batch) {
      checkNode(node);
      await useNodeEvent(node.id, flow).emit("delete");
    }
  }

  // 回调等待期间可能收到协作修改。提交前整批复核，关联边只收集一次，避免 Vue Flow 为每个节点遍历所有边。
  const edges = checkRemoval();
  if (edges.length) flow.removeEdges(edges);
  flow.removeNodes(nodes, false);
  return edges;
}

export function groupContentBounds(children: GraphNode[]) {
  if (!children.length || children.some(node => !node.dimensions.width || !node.dimensions.height)) return;
  return {
    left: Math.min(...children.map(node => node.position.x)) - 24,
    top: Math.min(...children.map(node => node.position.y)) - 40,
    right: Math.max(...children.map(node => node.position.x + node.dimensions.width)) + 24,
    bottom: Math.max(...children.map(node => node.position.y + node.dimensions.height)) + 24,
  };
}

export function fitGroupBounds(nodes: GraphNode[], groups: Set<GraphNode>, expandOnly = false) {
  for (const group of getSelectionTree([...groups], nodes).reverse()) {
    if (!groups.has(group)) continue;
    const children = nodes.filter(node => node.parentNode === group.id);
    const bounds = groupContentBounds(children);
    if (!bounds) continue;
    const style = typeof group.style === "function" ? group.style(group) : group.style;
    // 首次测量、媒体加载、撤销都可能触发尺寸监听。保留手工留白，仅在子项越界时向外扩展。
    const existingWidth = Number.parseFloat(String(style?.width)) || group.dimensions.width;
    const existingHeight = Number.parseFloat(String(style?.height)) || group.dimensions.height;
    const left = expandOnly ? Math.min(0, bounds.left) : bounds.left;
    const top = expandOnly ? Math.min(0, bounds.top) : bounds.top;
    const width = (expandOnly ? Math.max(existingWidth, bounds.right) : bounds.right) - left;
    const height = (expandOnly ? Math.max(existingHeight, bounds.bottom) : bounds.bottom) - top;
    if (!left && !top && width === existingWidth && height === existingHeight) continue;
    if (left || top) {
      group.position = { x: group.position.x + left, y: group.position.y + top };
      for (const child of children) child.position = { x: child.position.x - left, y: child.position.y - top };
    }
    group.style = { ...style, width: `${width}px`, height: `${height}px` };
    group.dimensions = { width, height };
  }
}

export function getNodeAncestors(node: GraphNode, byId: ReadonlyMap<string, GraphNode>) {
  const result: GraphNode[] = [];
  const visited = new Set([node.id]);
  let parent = byId.get(node.parentNode ?? "");
  while (parent && !visited.has(parent.id)) {
    visited.add(parent.id);
    result.push(parent);
    parent = byId.get(parent.parentNode ?? "");
  }
  return result;
}

export function finishGroupDrag(nodes: GraphNode[], draggedNodes: GraphNode[]) {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const affected = new Set<GraphNode>();
  const ancestors = (node: GraphNode) => getNodeAncestors(node, byId);
  // 所有归属判断使用松手时的矩形，避免先贴合的组吸收原本不相交的节点。
  const rectangles = new Map(nodes.map(node => {
    const parents = ancestors(node);
    const position = parents.reduce((point, parent) => ({ x: point.x + parent.position.x, y: point.y + parent.position.y }), { ...node.position });
    return [node.id, { ...position, ...node.dimensions, depth: parents.length }];
  }));
  const groups = nodes.filter(node => node.type === "canvasGroup" && !node.hidden).sort((a, b) => {
    const first = rectangles.get(a.id)!;
    const second = rectangles.get(b.id)!;
    return second.depth - first.depth || first.width * first.height - second.width * second.height;
  });
  function intersects(node: GraphNode, group: GraphNode) {
    const a = rectangles.get(node.id)!;
    const b = rectangles.get(group.id)!;
    return a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0
      && a.x < b.x + b.width && a.x + a.width > b.x
      && a.y < b.y + b.height && a.y + a.height > b.y;
  }
  let reparented = false;
  for (const node of getSelectionRoots(draggedNodes.filter(node => byId.get(node.id) === node), nodes)) {
    const parent = byId.get(node.parentNode ?? "");
    ancestors(node).filter(ancestor => ancestor.type === "canvasGroup").forEach(ancestor => affected.add(ancestor));
    if (!node.dimensions.width || !node.dimensions.height) continue;
    const retainsParent = parent?.type === "canvasGroup" && intersects(node, parent);
    const target = groups.find(group => {
      const parents = ancestors(group);
      return group !== node && intersects(node, group) && !parents.includes(node) && (!retainsParent || parents.includes(parent));
    }) ?? (retainsParent ? parent : undefined);
    if (target === parent || (!target && parent?.type !== "canvasGroup")) continue;
    const position = rectangles.get(node.id)!;
    const parentPosition = target ? rectangles.get(target.id)! : { x: 0, y: 0 };
    node.parentNode = target?.id;
    node.position = { x: position.x - parentPosition.x, y: position.y - parentPosition.y };
    node.extent = undefined;
    node.expandParent = false;
    reparented = true;
    ancestors(node).filter(ancestor => ancestor.type === "canvasGroup").forEach(ancestor => affected.add(ancestor));
  }

  fitGroupBounds(nodes, affected);
  if (reparented) nodes.splice(0, nodes.length, ...getSelectionTree(nodes, nodes));
}
