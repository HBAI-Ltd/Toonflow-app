import { effectScope, onScopeDispose, shallowRef, toRaw, watch, type EffectScope, type Ref } from "vue";
import { useVueFlow, type GraphNode } from "@vue-flow/core";
import { useZoomLevel } from "./useZoomLevel";

type View = { x: number; y: number; zoom: number; width: number; height: number };
const flows = new Map<string, { updates: Set<(view: View) => void>; scope: EffectScope }>();

// ACT: 视口外的节点用 content-visibility: hidden 跳过样式、布局、绘制和命中测试，组件与运行时状态保留，尺寸由骨架的
// contain-intrinsic-size: auto 沿用最后一次渲染结果。该属性不继承，切换只影响根元素；直接写样式，切换时不重新渲染节点。
// 每个画布共用一个视口监听，逐帧只做坐标比较；进入视口外扩 200px 内即显示、离开 400px 外才隐藏，边界附近不反复切换。
// 隐藏期间内容变化（如预览图加载）的尺寸要到重新显示时才测量；不支持该属性的 WebView 不做裁剪。视口外节点也不在无障碍树中。
// 返回节点当前是否在视口附近（visible，keepVisible 的节点总算在附近）和是否露在视口里（inView，只看位置、不留余量），只在进出时变化；
// 节点内容据此决定要不要为视口外的节点读取文件。
// 画布缩放过程中这个返回值不变，停下后和 useZoomLevel 的缩放一起更新：两者先后更新的话，节点会按停下前的缩放给刚进入视口的自己选档，
// 从放大的状态缩小时就会把一路经过的原图都读进来。跳过渲染的切换不受影响，仍然逐帧进行。
export function useOffscreen(node: GraphNode, element: Ref<HTMLElement | undefined>, keepVisible: () => boolean) {
  const { id, viewport, dimensions } = useVueFlow();
  // ACT: 平移缩放时每帧对全部节点比较坐标，视口只读一次，节点读原始对象，避开逐个属性的响应式代理开销；
  // 节点位置、尺寸和保持显示条件的变化由下方逐节点监听负责重新计算。
  const raw = toRaw(node);
  const getView = (): View => ({ ...toRaw(viewport.value), width: dimensions.value.width, height: dimensions.value.height });
  let hidden = false;
  let onScreen = true;
  const visible = shallowRef(true);
  // 节点有没有露在视口里（不留余量），不论 keepVisible：选中、拖动中的节点移出视口后同样为 false。
  const inView = shallowRef(true);
  // 画布上只要有节点，就保持缩放监听，并统计视口附近的节点数：节点还没测量时按位置估，尺寸取上限 600（默认大小的媒体节点约 450）。
  const { zooming } = useZoomLevel(() => {
    if (hidden || raw.dimensions.width) return !hidden;
    const { x, y, zoom, width, height } = getView();
    const left = raw.computedPosition.x * zoom + x;
    const top = raw.computedPosition.y * zoom + y;
    return !width || !height || (left < width + 400 && top < height + 400 && left > -400 - 600 * zoom && top > -400 - 600 * zoom);
  });
  function update({ x, y, zoom, width, height }: View) {
    const { width: nodeWidth, height: nodeHeight } = raw.dimensions;
    let next = false;
    onScreen = true;
    if (width && height && nodeWidth && nodeHeight) {
      const margin = hidden ? 200 : 400;
      const left = raw.computedPosition.x * zoom + x;
      const top = raw.computedPosition.y * zoom + y;
      const right = left + nodeWidth * zoom;
      const bottom = top + nodeHeight * zoom;
      next = (left > width + margin || top > height + margin || right < -margin || bottom < -margin) && !keepVisible();
      onScreen = left < width && top < height && right > 0 && bottom > 0;
    }
    if (!zooming.value) inView.value = onScreen;
    if (next === hidden || !element.value) return;
    hidden = next;
    if (!zooming.value) visible.value = !next;
    element.value.style.contentVisibility = next ? "hidden" : "";
  }
  let flow = flows.get(id);
  if (!flow) {
    const updates = new Set<(view: View) => void>();
    const scope = effectScope(true);
    scope.run(() => watch(() => [viewport.value, dimensions.value.width, dimensions.value.height], () => {
      const view = getView();
      updates.forEach(run => run(view));
    }));
    flow = { updates, scope };
    flows.set(id, flow);
  }
  const current = flow;
  current.updates.add(update);
  watch([element, keepVisible, () => node.computedPosition.x, () => node.computedPosition.y, () => node.dimensions.width, () => node.dimensions.height], () => {
    // 元素重建时新元素没有隐藏样式，先按可见重新计算。
    if (element.value?.style.contentVisibility !== "hidden") hidden = false;
    update(getView());
    if (!zooming.value) visible.value = !hidden;
  }, { immediate: true, flush: "post" });
  watch(zooming, value => {
    if (value) return;
    visible.value = !hidden;
    inView.value = onScreen;
  });
  onScopeDispose(() => {
    current.updates.delete(update);
    if (current.updates.size) return;
    current.scope.stop();
    if (flows.get(id) === current) flows.delete(id);
  });
  return { visible, inView };
}
