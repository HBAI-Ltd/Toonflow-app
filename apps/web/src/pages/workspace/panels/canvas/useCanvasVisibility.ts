import { computed, ref, shallowReactive, shallowRef, watch, type Ref } from "vue";
import type { GraphNode, useVueFlow } from "@vue-flow/core";
import { generalSettings } from "@/stores/settings";

// 空视口提示、淡化和连线辉光共用可见性。切换选区不遍历画布或改写节点、连线数据。
export function useCanvasVisibility(flow: ReturnType<typeof useVueFlow>, active: () => boolean, showEdges: Ref<boolean>) {
  const allNodesOutside = ref(false);
  const surface = computed(() => active() ? flow.vueFlowRef.value : undefined);
  const enabled = computed(() => generalSettings.value.canvasDimUnrelatedEnabled);
  const glow = computed(() => generalSettings.value.canvasEdgeStyle === "glow");
  const visibleGlowEdges = shallowReactive(new Set<string>());
  const dragging = shallowRef<GraphNode>();
  flow.onNodeDragStart(({ node }) => { dragging.value = node; });
  flow.onNodeDragStop(() => { dragging.value = undefined; });
  const dim = computed(() => !!surface.value && enabled.value && (dragging.value?.dragging || flow.getSelectedNodes.value.some(node => !node.hidden)));
  const visible = new Set<Element>();
  watch(dim, value => {
    for (const element of visible) element.toggleAttribute("data-dim-unrelated", value);
  });

  watch([surface, enabled, () => enabled.value && showEdges.value, glow], ([root, trackDimming, dimEdges, trackGlow], _, cleanup) => {
    const layer = root?.querySelector(".vue-flow__nodes");
    const pane = layer?.parentElement;
    if (!root || !layer || !pane) return;
    // 隐藏连线时，直接连接选中节点的线仍会单独显示。
    const trackEdges = dimEdges || trackGlow;
    const visibleOrPendingNodes = new Set<Element>();
    function updateHint() {
      allNodesOutside.value = !!layer?.childElementCount && !visibleOrPendingNodes.size;
    }
    function leave(element: Element) {
      if (visible.delete(element)) element.removeAttribute("data-dim-unrelated");
      if (trackGlow && element.classList.contains("vue-flow__edge")) {
        const id = element.getAttribute("data-id");
        if (id) visibleGlowEdges.delete(id);
      }
    }
    const intersections = new IntersectionObserver(entries => {
      for (const { target, isIntersecting, intersectionRect } of entries) {
        // 横线和竖线的包围盒可能没有高度或宽度，只有节点要求正相交面积。
        const node = target.parentElement === layer;
        const inView = isIntersecting && (node ? intersectionRect.width > 0 && intersectionRect.height > 0 : target.parentElement?.parentElement === pane);
        if (node) {
          if (inView) visibleOrPendingNodes.add(target);
          else visibleOrPendingNodes.delete(target);
        }
        if (!inView) {
          leave(target);
          continue;
        }
        if (trackGlow && !node) {
          const id = target.getAttribute("data-id");
          if (id) visibleGlowEdges.add(id);
        }
        if (trackDimming && (node || dimEdges)) {
          visible.add(target);
          if (dim.value) target.setAttribute("data-dim-unrelated", "");
        }
      }
      updateHint();
    }, { root, threshold: Number.EPSILON });

    function track(element: Element, add: boolean) {
      // 每条线的 svg 铺满画布，实际相交范围由内部的 g 决定。隐藏端点时 Vue Flow 会单独卸载这个 g。
      if (trackEdges && element.matches("svg.vue-flow__edges:not(.vue-flow__connectionline)")) {
        if (add) changes.observe(element, { childList: true });
        if (element.firstElementChild) track(element.firstElementChild, add);
        return;
      }
      if (element.classList.contains("vue-flow__node")) {
        // 首次相交结果在下一帧返回，挂载期间先不显示空视口提示。
        if (add) visibleOrPendingNodes.add(element);
        else visibleOrPendingNodes.delete(element);
      } else if (!element.classList.contains("vue-flow__edge")) return;
      if (add) intersections.observe(element);
      else {
        intersections.unobserve(element);
        leave(element);
      }
    }
    const changes = new MutationObserver(records => {
      for (const record of records) {
        for (const node of record.removedNodes) if (node instanceof Element) track(node, false);
        for (const node of record.addedNodes) if (node instanceof Element) track(node, true);
      }
      updateHint();
    });
    for (const node of layer.children) track(node, true);
    changes.observe(layer, { childList: true });
    if (trackEdges) {
      for (const child of pane.children) track(child, true);
      changes.observe(pane, { childList: true });
    }
    cleanup(() => {
      changes.disconnect();
      intersections.disconnect();
      intersections.takeRecords();
      for (const element of visible) leave(element);
      visibleGlowEdges.clear();
      allNodesOutside.value = false;
    });
  }, { immediate: true, flush: "post" });
  return { allNodesOutside, visibleGlowEdges, dim };
}
