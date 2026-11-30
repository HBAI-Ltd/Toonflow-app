import { effectScope, onScopeDispose, watch, type EffectScope, type Ref } from "vue";
import { useVueFlow, type GraphNode } from "@vue-flow/core";

const flows = new Map<string, { updates: Set<() => void>; scope: EffectScope }>();

// ACT: 视口外的节点用 content-visibility: hidden 跳过样式、布局、绘制和命中测试，组件与运行时状态保留，尺寸由骨架的
// contain-intrinsic-size: auto 沿用最后一次渲染结果。该属性不继承，切换只影响根元素；直接写样式，切换时不重新渲染节点。
// 每个画布共用一个视口监听，逐帧只做坐标比较；进入视口外扩 200px 内即显示、离开 400px 外才隐藏，边界附近不反复切换。
// 隐藏期间内容变化（如预览图加载）的尺寸要到重新显示时才测量；不支持该属性的 WebView 不做裁剪。视口外节点也不在无障碍树中。
export function useOffscreen(node: GraphNode, element: Ref<HTMLElement | undefined>, keepVisible: () => boolean) {
  const { id, viewport, dimensions } = useVueFlow();
  let hidden = false;
  function update() {
    const { x, y, zoom } = viewport.value;
    const { width, height } = dimensions.value;
    let next = false;
    if (!keepVisible() && width && height && node.dimensions.width && node.dimensions.height) {
      const margin = hidden ? 200 : 400;
      const left = node.computedPosition.x * zoom + x;
      const top = node.computedPosition.y * zoom + y;
      next = left > width + margin || top > height + margin
        || left + node.dimensions.width * zoom < -margin || top + node.dimensions.height * zoom < -margin;
    }
    if (next === hidden || !element.value) return;
    hidden = next;
    element.value.style.contentVisibility = next ? "hidden" : "";
  }
  let flow = flows.get(id);
  if (!flow) {
    const updates = new Set<() => void>();
    const scope = effectScope(true);
    scope.run(() => watch(() => [viewport.value, dimensions.value.width, dimensions.value.height], () => updates.forEach(run => run())));
    flow = { updates, scope };
    flows.set(id, flow);
  }
  const current = flow;
  current.updates.add(update);
  watch([element, keepVisible, () => node.computedPosition.x, () => node.computedPosition.y, () => node.dimensions.width, () => node.dimensions.height], () => {
    // 元素重建时新元素没有隐藏样式，先按可见重新计算。
    if (element.value?.style.contentVisibility !== "hidden") hidden = false;
    update();
  }, { immediate: true, flush: "post" });
  onScopeDispose(() => {
    current.updates.delete(update);
    if (current.updates.size) return;
    current.scope.stop();
    if (flows.get(id) === current) flows.delete(id);
  });
}
