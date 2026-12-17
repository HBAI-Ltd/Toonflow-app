import { inject, ref, watch, type Ref } from "vue";
import { useNode, useNodeId, useVueFlow } from "@vue-flow/core";
import type { NodeDocumentContext } from "./nodeDocument";

const previewObserverKey = Symbol.for("toonflow.nodePreviewObserver");
type PreviewObserver = { observer: IntersectionObserver; targets: Map<Element, Set<Ref<boolean>>> };
// 视口外这么多像素以内就算靠近视口。
const previewMargin = 240;
// ACT: 节点未测量时按这个边长估它够不够得着视口（画布坐标，默认大小的媒体节点约 450）。更大的节点只是晚一帧由观察器挂载预览。
const maxNodeSize = 600;

export function useNodePreviewReady() {
  const nodeId = useNodeId();
  const documentContext = inject<NodeDocumentContext | undefined>("nodeDocument", undefined);
  const ready = ref(!nodeId || typeof IntersectionObserver === "undefined");
  if (ready.value) return ready;
  watch(() => documentContext?.targets.has(nodeId), visible => {
    if (visible) ready.value = true;
  }, { immediate: true, flush: "sync" });
  const { node, nodeEl } = useNode();
  // 节点创建时已经落在视口附近（打开画布时视口内的节点、刚新建的节点）就直接挂载预览：等观察器回报要先把所有节点排版、绘制一遍，
  // 再整批重渲一轮，媒体也要晚一轮才开始读取。此时节点还没测量，尺寸按上限估；估不中的仍由下面的观察器补上。
  const { viewport, dimensions } = useVueFlow();
  const { width, height } = dimensions.value;
  const left = node.computedPosition.x * viewport.value.zoom + viewport.value.x;
  const top = node.computedPosition.y * viewport.value.zoom + viewport.value.y;
  const reach = previewMargin + maxNodeSize * viewport.value.zoom;
  // 画布自己还没测量（如后台未显示的画布）时宽高为 0，不估。
  if (width && height && left > -reach && top > -reach && left < width + previewMargin && top < height + previewMargin) {
    ready.value = true;
    return ready;
  }
  const host = globalThis as typeof globalThis & { [previewObserverKey]?: PreviewObserver };
  if (!host[previewObserverKey]) {
    const targets: PreviewObserver["targets"] = new Map();
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        targets.get(entry.target)?.forEach(value => { value.value = true; });
        targets.delete(entry.target);
        observer.unobserve(entry.target);
      }
    }, { rootMargin: `${previewMargin}px` });
    host[previewObserverKey] = { observer, targets };
  }
  const { observer, targets } = host[previewObserverKey];
  // ACT: 首次靠近视口才挂载预览，之后保留尺寸、播放器及插件 UI 状态；不卸载节点运行时。
  watch(nodeEl, (element, _previous, onCleanup) => {
    if (!element || ready.value) return;
    const subscribers = targets.get(element) ?? new Set<Ref<boolean>>();
    subscribers.add(ready);
    targets.set(element, subscribers);
    observer.observe(element);
    onCleanup(() => {
      subscribers.delete(ready);
      if (targets.get(element) === subscribers && !subscribers.size) {
        targets.delete(element);
        observer.unobserve(element);
      }
    });
  }, { immediate: true, flush: "post" });
  return ready;
}
