import { computed, shallowRef } from "vue";
import type { GraphNode, useVueFlow, XYPosition } from "@vue-flow/core";
import { getSelectionTree } from "./selectionNodes";

type Rect = { left: number; right: number; top: number; bottom: number };
type Axis = "x" | "y";
// 矩形在某一轴上的投影：start/end 沿该轴，crossStart/crossEnd 沿另一轴。
type Span = { start: number; end: number; crossStart: number; crossEnd: number };
type Guide = { along: [number, number]; across: [number, number]; spacing?: boolean };

// 吸附距离与间距标记端点长度按屏幕像素计。
const snapDistance = 6;
const tickSize = 4;
const tolerance = 0.5;

const project = (rect: Rect, axis: Axis): Span => axis === "x"
  ? { start: rect.left, end: rect.right, crossStart: rect.top, crossEnd: rect.bottom }
  : { start: rect.top, end: rect.bottom, crossStart: rect.left, crossEnd: rect.right };
const getAnchors = (span: Span) => [span.start, (span.start + span.end) / 2, span.end];

// 同一行（列）与选区交叠的节点里，取选区前后最近的节点及其外侧相邻节点。
function getNeighbors(box: Span, targets: Span[], distance: number) {
  const row = targets.filter(target => target.crossStart < box.crossEnd && target.crossEnd > box.crossStart);
  const before = (edge: number) => row.reduce<Span | undefined>((best, target) => target.end <= edge && (!best || target.end > best.end) ? target : best, undefined);
  const after = (edge: number) => row.reduce<Span | undefined>((best, target) => target.start >= edge && (!best || target.start < best.start) ? target : best, undefined);
  const prev = before(box.start + distance);
  const next = after(box.end - distance);
  return { prev, prevPrev: prev && before(prev.start), next, nextNext: next && after(next.end) };
}

// anchor 是选区上对齐的那条线（0 起边、1 中线、2 止边）；没有 anchor 表示按间距吸附。
type Snap = { offset: number; anchor?: number };

// 距离相同时先对齐后间距，对齐里先边后中线，同尺寸节点并排时只取边线。
const getPriority = (snap: Snap) => snap.anchor === undefined ? 2 : snap.anchor === 1 ? 1 : 0;

// 边与中线任意两两对齐，或让前后间距相等、延续相邻两节点的间距，取最近的一处。
function findSnap(box: Span, targets: Span[], distance: number) {
  const snaps: Snap[] = targets.flatMap(target => getAnchors(target).flatMap(to => getAnchors(box).map((from, anchor) => ({ offset: to - from, anchor }))));
  const { prev, prevPrev, next, nextNext } = getNeighbors(box, targets, distance);
  const size = box.end - box.start;
  if (prev && next && next.start - prev.end > size) snaps.push({ offset: (prev.end + next.start - size) / 2 - box.start });
  if (prev && prevPrev && prev.start > prevPrev.end) snaps.push({ offset: prev.end + prev.start - prevPrev.end - box.start });
  if (next && nextNext && nextNext.start > next.end) snaps.push({ offset: next.start - (nextNext.start - next.end) - size - box.start });
  const valid = snaps.filter(snap => Math.abs(snap.offset) <= distance);
  const nearest = Math.min(...valid.map(snap => Math.abs(snap.offset)));
  // 不同锚点算出的偏移有浮点误差，相差 0.01 以内视为同一距离。
  return valid.filter(snap => Math.abs(snap.offset) - nearest < 0.01).sort((a, b) => getPriority(a) - getPriority(b))[0];
}

// 每个方向只画实际吸附的那一处：一条对齐线，或一组等间距标记。
function getGuides(box: Span, targets: Span[], snap: Snap | undefined): Guide[] {
  if (!snap) return [];
  if (snap.anchor !== undefined) {
    // 对齐线从选区延伸到这条线上最远的节点。
    const value = getAnchors(box)[snap.anchor];
    const aligned = targets.filter(target => getAnchors(target).some(anchor => Math.abs(anchor - value) <= tolerance));
    return [{ along: [value, value], across: [Math.min(box.crossStart, ...aligned.map(target => target.crossStart)), Math.max(box.crossEnd, ...aligned.map(target => target.crossEnd))] }];
  }
  // 相等的间距各画一段标记，放在两节点交叠范围的中间。
  const guides: Guide[] = [];
  const { prev, prevPrev, next, nextNext } = getNeighbors(box, targets, tolerance);
  const gapBefore = prev ? box.start - prev.end : 0;
  const gapAfter = next ? next.start - box.end : 0;
  // 以间距前侧的节点为键，同一段间距只画一次。
  const gaps = new Map<Span, Span>();
  if (prev && next && gapBefore > tolerance && Math.abs(gapBefore - gapAfter) <= tolerance) gaps.set(prev, box).set(box, next);
  if (prev && prevPrev && gapBefore > tolerance && Math.abs(gapBefore - (prev.start - prevPrev.end)) <= tolerance) gaps.set(prevPrev, prev).set(prev, box);
  if (next && nextNext && gapAfter > tolerance && Math.abs(gapAfter - (nextNext.start - next.end)) <= tolerance) gaps.set(box, next).set(next, nextNext);
  for (const [from, to] of gaps) {
    const cross = (Math.max(from.crossStart, to.crossStart) + Math.min(from.crossEnd, to.crossEnd)) / 2;
    guides.push({ along: [from.end, to.start], across: [cross, cross], spacing: true });
  }
  return guides;
}

export function useAlignment(viewport: () => { x: number; y: number; zoom: number }) {
  const guides = shallowRef<{ axis: Axis; guide: Guide }[]>([]);
  const lines = computed(() => {
    // 无辅助线时不依赖视口，平移缩放时不重算、不重渲辅助线组件。
    if (!guides.value.length) return [];
    const { x, y, zoom } = viewport();
    return guides.value.flatMap(({ axis, guide }) => {
      const [x1, x2, y1, y2] = axis === "x" ? [...guide.along, ...guide.across] : [...guide.across, ...guide.along];
      const line = { x1: x1 * zoom + x, y1: y1 * zoom + y, x2: x2 * zoom + x, y2: y2 * zoom + y, class: guide.spacing ? "spacingGuide" : undefined };
      if (!guide.spacing) return [line];
      // 间距标记是两端带短线的实线，与虚线对齐线区分。
      const tick = (px: number, py: number) => axis === "x"
        ? { x1: px, y1: py - tickSize, x2: px, y2: py + tickSize, class: line.class }
        : { x1: px - tickSize, y1: py, x2: px + tickSize, y2: py, class: line.class };
      return [line, tick(line.x1, line.y1), tick(line.x2, line.y2)];
    });
  });
  function snap(box: Rect, targets: Rect[]) {
    const distance = snapDistance / viewport().zoom;
    const targetsX = targets.map(rect => project(rect, "x"));
    const targetsY = targets.map(rect => project(rect, "y"));
    const snapX = findSnap(project(box, "x"), targetsX, distance);
    const snapY = findSnap(project(box, "y"), targetsY, distance);
    const dx = snapX?.offset ?? 0;
    const dy = snapY?.offset ?? 0;
    const moved = { left: box.left + dx, right: box.right + dx, top: box.top + dy, bottom: box.bottom + dy };
    const next = [
      ...getGuides(project(moved, "x"), targetsX, snapX).map(guide => ({ axis: "x" as const, guide })),
      ...getGuides(project(moved, "y"), targetsY, snapY).map(guide => ({ axis: "y" as const, guide })),
    ];
    if (next.length || guides.value.length) guides.value = next;
    return { dx, dy };
  }

  // 等比缩放只能沿对角线移动，在两轴上选需要移动距离最短的边线或中线。
  function snapCorner(point: XYPosition, direction: XYPosition, targets: Rect[]) {
    const limit = snapDistance / viewport().zoom;
    let nearest: { distance: number; axis: Axis; guide: Guide } | undefined;
    for (const axis of ["x", "y"] as const) {
      const cross = axis === "x" ? "y" : "x";
      for (const target of targets) {
        const span = project(target, axis);
        for (const anchor of getAnchors(span)) {
          const distance = (anchor - point[axis]) / direction[axis];
          if (Math.abs(distance) > limit || nearest && Math.abs(distance) >= Math.abs(nearest.distance)) continue;
          const end = point[cross] + direction[cross] * distance;
          nearest = { distance, axis, guide: {
            along: [anchor, anchor], across: [Math.min(end, span.crossStart), Math.max(end, span.crossEnd)],
          } };
        }
      }
    }
    guides.value = nearest ? [nearest] : [];
    return nearest?.distance ?? 0;
  }

  return { lines, snap, snapCorner, clear: () => { guides.value = []; } };
}

export function useNodeAlignment(flow: ReturnType<typeof useVueFlow>) {
  const alignment = useAlignment(() => flow.viewport.value);
  let origins: Rect[] = [];
  let targets: Rect[] = [];

  // 拖动中的节点 computedPosition 要到渲染后才更新，按 position 与父节点位置换算。
  function getRect(node: GraphNode): Rect {
    const parent = node.parentNode ? flow.findNode(node.parentNode) : undefined;
    const left = node.position.x + (parent?.computedPosition.x ?? 0);
    const top = node.position.y + (parent?.computedPosition.y ?? 0);
    return { left, right: left + node.dimensions.width, top, bottom: top + node.dimensions.height };
  }

  // ACT: 拖动期间其余节点不动，开始时取一次目标矩形，每次移动只按视口筛选，不再逐帧对全部节点做响应式读取；
  // 拖动途中他人移动、尺寸变化或增删的节点要到下次拖动才参与吸附。
  function start(dragged: GraphNode[]) {
    const nodes = flow.getNodes.value;
    // 拖动的节点连同子节点一起排除；拖动复制的副本在此之后才加入，不会成为目标。
    const moving = new Set(getSelectionTree([...dragged, ...nodes.filter(node => node.dragging)], nodes));
    targets = nodes.filter(node => !moving.has(node) && !node.hidden && node.dimensions.width && node.dimensions.height).map(getRect);
    origins = dragged.map(getRect);
    alignment.clear();
  }

  // 拖动复制时原节点留在起点，作为副本的对齐目标。
  function snap(dragged: GraphNode[], copying: boolean) {
    if (!dragged.length) return;
    const { x, y, zoom } = flow.viewport.value;
    const { width, height } = flow.dimensions.value;
    const view = { left: -x / zoom, top: -y / zoom, right: (width - x) / zoom, bottom: (height - y) / zoom };
    // ACT: 每次移动线性扫描缓存的矩形，O(节点数 × 9)；节点上千时再按坐标建索引。
    const visible = (copying ? targets.concat(origins) : targets)
      .filter(rect => rect.right > view.left && rect.left < view.right && rect.bottom > view.top && rect.top < view.bottom);
    const rects = dragged.map(getRect);
    const box = {
      left: Math.min(...rects.map(rect => rect.left)),
      right: Math.max(...rects.map(rect => rect.right)),
      top: Math.min(...rects.map(rect => rect.top)),
      bottom: Math.max(...rects.map(rect => rect.bottom)),
    };
    const { dx, dy } = alignment.snap(box, visible);
    if (dx || dy) for (const node of dragged) node.position = { x: node.position.x + dx, y: node.position.y + dy };
  }

  function stop() {
    origins = [];
    targets = [];
    alignment.clear();
  }

  return { lines: alignment.lines, start, snap, stop };
}
