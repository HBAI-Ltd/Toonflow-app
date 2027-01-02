import { inject, nextTick, provide, shallowRef, watch, type Ref } from "vue";
import { getRectOfNodes, getTransformForBounds, type GraphNode, type useVueFlow, type ViewportTransform } from "@vue-flow/core";
import { getSelectableTree } from "./selectionNodes";

type Flow = ReturnType<typeof useVueFlow>;
type Area = Pick<DOMRect, "left" | "top" | "right" | "bottom">;
export type FitCanvasView = Flow["fitView"];

export function useFitCanvasView() {
  return inject<FitCanvasView>("fitCanvasView")!;
}

export function selectCanvasNode(flow: Flow, node: GraphNode) {
  flow.removeSelectedElements();
  const members = node.selectable === false ? [] : getSelectableTree(flow, [node]);
  const selected = members.includes(node) ? [node] : members;
  flow.addSelectedNodes(selected);
  flow.nodesSelectionActive.value = selected.length > 1;
  const single = selected[0];
  if (selected.length === 1 && single && single !== node) {
    flow.emits.nodeClick({ event: new MouseEvent("click"), node: single });
  }
}

export function useCanvasView(flow: Flow, canvas: Ref<HTMLElement | undefined>, active: () => boolean,
  overlays: () => (Element | undefined)[], visibleArea: (rect: DOMRect) => Area, assetsVisible: Ref<boolean>, pastedNodes: WeakSet<GraphNode>) {
  // Vue Flow 和节点用画布局部像素，工作区工具、浮窗和指针事件用屏幕坐标。
  const area = shallowRef<Area>();
  function measure() {
    const rect = canvas.value?.getBoundingClientRect();
    if (!rect?.width || !rect.height) return;
    const { left, right, top, bottom } = visibleArea(rect);
    const next = {
      left: left - rect.left, right: right - rect.left,
      top: top - rect.top, bottom: bottom - rect.top,
    };
    if (right <= left || bottom <= top) return;
    const old = area.value;
    if (!old || old.left !== next.left || old.top !== next.top || old.right !== next.right || old.bottom !== next.bottom) area.value = next;
    return next;
  }
  provide("canvasSlotArea", area);

  function slotHeight(position: "top" | "bottom") {
    const slot = canvas.value?.querySelector<HTMLElement>(`.vue-flow__node.selected .nodeSkeleton > .${position}Slot`);
    const box = area.value;
    const gap = box && box.bottom - box.top < 220 ? 4 : 12;
    return slot?.offsetHeight ? slot.offsetHeight + gap : 0;
  }

  const fitView: FitCanvasView = async (options = {}) => {
    const box = measure();
    if (!box) return flow.fitView(options);
    const ids = options.nodes?.length ? new Set(options.nodes) : undefined;
    const nodes = flow.getNodes.value.filter(node => node.dimensions.width && node.dimensions.height &&
      (options.includeHiddenNodes || !node.hidden) && (!ids || ids.has(node.id)));
    if (!nodes.length) return false;
    await nextTick();
    const selected = flow.getSelectedNodes.value;
    // 工具与提示词固定在屏幕像素，按实测值留出空间，避免按节点缩放比例放大它们。
    const hasPanel = selected.length === 1 && nodes.some(node => node.id === selected[0]?.id);
    const y = box.top + (hasPanel ? slotHeight("top") : 0);
    const width = box.right - box.left;
    const height = Math.max(1, box.bottom - y - (hasPanel ? slotHeight("bottom") : 0));
    const view = getTransformForBounds(getRectOfNodes(nodes), width, height,
      options.minZoom ?? flow.minZoom.value, options.maxZoom ?? flow.maxZoom.value, options.padding ?? 0.1);
    return flow.setViewport({ x: view.x + box.left, y: view.y + y, zoom: view.zoom },
      { duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : options.duration });
  };
  const selectedNode = () => flow.getSelectedNodes.value.length === 1 ? flow.getSelectedNodes.value[0] : undefined;
  watch([canvas, active, selectedNode, overlays], ([element, enabled, node, panels], _, onCleanup) => {
    if (!element || !enabled || !node) return;
    let frame = 0;
    // 仅撤回本次打开素材库触发的自动调整。用户移动、缩放或切换节点后保留新视角。
    let adjusted: { original: ViewportTransform; fitted: ViewportTransform } | undefined;
    function unchanged() {
      const { x, y, zoom } = flow.viewport.value;
      return adjusted && x === adjusted.fitted.x && y === adjusted.fitted.y && zoom === adjusted.fitted.zoom;
    }
    const stopAssets = watch(assetsVisible, visible => {
      if (visible) return align();
      cancelAnimationFrame(frame);
      if (adjusted && unchanged() && active() && node === selectedNode()) {
        void flow.setViewport(adjusted.original, { duration: 0 });
      }
      adjusted = undefined;
    }, { flush: "post" });
    function align() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!node || !element || !active() || node !== selectedNode() || node.dragging || node.resizing || node.parentNode) return;
        const box = measure();
        if (!box) return;
        const { width, height } = node.dimensions;
        const { x, y, zoom } = flow.viewport.value;
        const left = node.computedPosition.x * zoom + x;
        const top = node.computedPosition.y * zoom + y;
        if (!width || !height || left >= element.clientWidth || top >= element.clientHeight || left + width * zoom <= 0 || top + height * zoom <= 0) return;
        const above = slotHeight("top");
        const below = slotHeight("bottom");
        // 素材库等临时浮层可能占满画布。没有足够空间时保持原视角。
        if (!(above || below) || box.bottom - box.top <= above + below) return;
        if (left < box.left || left + width * zoom > box.right || top < box.top + above || top + height * zoom > box.bottom - below) {
          const original = adjusted && unchanged() ? adjusted.original : { x, y, zoom };
          const temporary = assetsVisible.value;
          void fitView({ nodes: [node.id], maxZoom: zoom, duration: 0 }).then(fitted => {
            if (temporary && fitted && assetsVisible.value) adjusted = { original, fitted: { ...flow.viewport.value } };
          });
        }
      });
    }
    // 单击选中、调整助手或窗口尺寸时只更新浮层边界，保留用户的画布视角。
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const panel of panels) if (panel) observer.observe(panel);
    // 粘贴允许超出视窗，首次测量时保留指针落点和画布视角。
    const measured = () => node.dimensions.width > 0 && node.dimensions.height > 0;
    const stop = measured() || pastedNodes.has(node) ? undefined : watch(measured, () => align(), { flush: "post", once: true });
    onCleanup(() => { stop?.(); stopAssets(); observer.disconnect(); cancelAnimationFrame(frame); });
  }, { immediate: true, flush: "post" });
  provide("fitCanvasView", fitView);
  return fitView;
}
