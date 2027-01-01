import { onScopeDispose, watch } from "vue";
import { debounce } from "lodash-es";
import type { VueFlowStore, ViewportTransform } from "@vue-flow/core";
import { isMac, isWindows } from "@/lib/platform";

// 同一帧内依次处理每个缩放锚点和边界，只向 D3 提交最后的视口。连续滚动只广播一对开始、结束事件。
export function useCanvasWheel(flow: VueFlowStore, activeCanvas: () => string, wheelZoom: () => boolean) {
  let pending: { view: ViewportTransform; event: WheelEvent; bounds?: DOMRect } | undefined;
  let frame = 0;
  let moving = false;
  let nativeWheel: WheelEvent | undefined;

  const end = debounce((event: WheelEvent) => {
    moving = false;
    const flowTransform = flow.viewport.value;
    flow.emits.viewportChangeEnd(flowTransform);
    flow.emits.moveEnd({ event, flowTransform });
  }, 150);

  function flush() {
    frame = 0;
    if (!pending) return;
    const { view: next, event } = pending;
    pending = undefined;
    const view = flow.viewport.value;
    if (next.x === view.x && next.y === view.y && next.zoom === view.zoom) return;
    if (!moving) {
      moving = true;
      flow.emits.viewportChangeStart(view);
      flow.emits.moveStart({ event, flowTransform: view });
    }
    // setViewport 同步更新 D3、发出 move 和 viewportChange，但不会重复触发每个节点的 moveStart。
    void flow.setViewport(next);
    end(event);
  }

  function queue(event: WheelEvent) {
    if (!pending) {
      pending = { event, view: { ...flow.viewport.value } };
      frame = requestAnimationFrame(flush);
    } else pending.event = event;
    return pending;
  }

  function zoom(event: WheelEvent, factor: number) {
    nativeWheel = undefined;
    const root = flow.viewportRef.value;
    if (!root) return;
    const update = queue(event);
    const bounds = update.bounds ??= root.getBoundingClientRect();
    const view = update.view;
    const scale = Math.max(flow.minZoom.value, Math.min(flow.maxZoom.value, view.zoom * factor));
    const ratio = 1 - scale / view.zoom;
    view.x += (event.clientX - bounds.left - view.x) * ratio;
    view.y += (event.clientY - bounds.top - view.y) * ratio;
    view.zoom = scale;
  }

  // scroll-axis-lock 只作用于原生滚动。保留 Vue Flow 的坐标系，用滚动容器实际走过的两轴距离平移画布。
  if (isWindows && CSS.supports("scroll-axis-lock", "none")) {
    watch([flow.viewportRef, activeCanvas, wheelZoom], ([root, active, zooming], _, onCleanup) => {
      if (!root || !active || zooming) return;
      root.classList.add("freePan");
      let left = 0;
      let top = 0;
      const reset = () => {
        nativeWheel = undefined;
        root.scrollTo((root.scrollWidth - root.clientWidth) / 2, (root.scrollHeight - root.clientHeight) / 2);
        left = root.scrollLeft;
        top = root.scrollTop;
      };
      const scroll = () => {
        const x = root.scrollLeft;
        const y = root.scrollTop;
        if (nativeWheel && !flow.userSelectionActive.value && !document.fullscreenElement && (x !== left || y !== top)) {
          const { view } = queue(nativeWheel);
          view.x += left - x;
          view.y += top - y;
        }
        left = x;
        top = y;
      };
      reset();
      // 只有通过冒泡阶段筛选的滚轮才驱动画布，忽略节点内部滚动和焦点引起的滚动。
      const controller = new AbortController();
      const options = { signal: controller.signal, passive: true };
      root.addEventListener("wheel", () => { nativeWheel = undefined; }, { ...options, capture: true });
      root.addEventListener("scroll", scroll, options);
      root.addEventListener("scrollend", reset, options);
      onCleanup(() => {
        controller.abort();
        nativeWheel = undefined;
        root.classList.remove("freePan");
      });
    }, { flush: "post", immediate: true });
  }

  // 在冒泡阶段处理平移，让节点内部的滚动容器和工具条先消费滚轮。
  function pan(event: WheelEvent) {
    if (event.defaultPrevented || event.ctrlKey || wheelZoom() || !activeCanvas() || flow.userSelectionActive.value || document.fullscreenElement) return;
    const root = flow.viewportRef.value;
    if (!(event.target instanceof Element) || !root?.contains(event.target) || event.target.closest(".nowheel")) return;
    event.stopPropagation();
    if (!event.shiftKey && event.deltaMode === WheelEvent.DOM_DELTA_PIXEL && root.classList.contains("freePan")) {
      nativeWheel = event;
      return;
    }
    event.preventDefault();
    const { view } = queue(event);
    const unit = event.deltaMode === 1 ? 20 : 1;
    if (!isMac && event.shiftKey && !event.deltaX) view.x -= event.deltaY * unit;
    else {
      view.x -= event.deltaX * unit;
      view.y -= event.deltaY * unit;
    }
  }

  function finish() {
    nativeWheel = undefined;
    cancelAnimationFrame(frame);
    flush();
    end.flush();
  }

  function cancel() {
    nativeWheel = undefined;
    cancelAnimationFrame(frame);
    end.cancel();
    frame = 0;
    moving = false;
    pending = undefined;
  }
  watch(activeCanvas, cancel, { flush: "sync" });
  onScopeDispose(cancel);
  return { pan, zoom, finish };
}
