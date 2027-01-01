import { onScopeDispose, provide, shallowReactive, toRaw, watch, type InjectionKey } from "vue";
import { getNodesInside, SelectionMode, type VueFlowStore } from "@vue-flow/core";
import { nodeMounts } from "./useDeferredNodes";

export const selectionPreviewKey: InjectionKey<ReadonlySet<string>> = Symbol("selectionPreview");

export function useSelectionPreview(flow: VueFlowStore, mergeBoxSelection: (hits: Set<string>) => void) {
  // 分组由自身渲染选中态。插件卡片只切换外层标记，复用正式选中样式，不触发端口和连线更新。
  const groups = shallowReactive(new Set<string>());
  provide(selectionPreviewKey, groups);
  const cards = new Map<string, HTMLDivElement>();

  function clear() {
    for (const element of cards.values()) element.removeAttribute("data-selection-preview");
    cards.clear();
    groups.clear();
  }

  // Vue Flow 每帧更新一次选框。只订阅选框，在回调里按松手时相同的规则命中节点。
  watch(() => flow.userSelectionActive.value && flow.userSelectionRect.value
    ? { ...flow.userSelectionRect.value } : null, rect => {
    if (!rect?.width || !rect.height) return clear();
    const hits = getNodesInside(toRaw(flow.nodes.value), rect, flow.viewport.value, flow.selectionMode.value === SelectionMode.Partial, true);
    const ids = new Set(hits.map(node => node.id));
    mergeBoxSelection(ids);
    for (const [id, element] of cards) {
      if (ids.has(id)) continue;
      element.removeAttribute("data-selection-preview");
      cards.delete(id);
    }
    for (const id of groups) if (!ids.has(id)) groups.delete(id);
    for (const id of ids) {
      const node = flow.findNode(id);
      if (!node) continue;
      if (node.type === "canvasGroup") {
        groups.add(id);
      } else if (!cards.has(id)) {
        const element = nodeMounts.get(node)?.element;
        if (!element) continue;
        element.setAttribute("data-selection-preview", "");
        cards.set(id, element);
      }
    }
  }, { flush: "post" });
  onScopeDispose(clear);
}
