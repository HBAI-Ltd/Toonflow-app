import { onScopeDispose, provide, shallowReactive, toRaw, watch, type InjectionKey } from "vue";
import { getNodesInside, SelectionMode, type VueFlowStore } from "@vue-flow/core";
import { nodeMounts } from "./useDeferredNodes";

export const selectionPreviewKey: InjectionKey<ReadonlyMap<string, boolean>> = Symbol("selectionPreview");

export function useSelectionPreview(flow: VueFlowStore, mergeBoxSelection: (hits: Set<string>) => void) {
  // 只标记选中状态将要改变的节点。分组自行渲染，插件卡片通过外层属性预览，避免触发端口和连线更新。
  const groups = shallowReactive(new Map<string, boolean>());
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
    // 拖动时仅标记与当前选区相反的节点。松手再提交差异，避免全选后先清空再选回整张画布。
    for (const { id } of flow.getSelectedNodes.value) {
      if (!ids.delete(id)) ids.add(id);
    }
    for (const [id, element] of cards) {
      if (ids.has(id)) continue;
      element.removeAttribute("data-selection-preview");
      cards.delete(id);
    }
    for (const id of groups.keys()) if (!ids.has(id)) groups.delete(id);
    for (const id of ids) {
      const node = flow.findNode(id);
      if (!node) continue;
      if (node.type === "canvasGroup") {
        groups.set(id, !node.selected);
      } else if (!cards.has(id)) {
        const element = nodeMounts.get(node)?.element;
        if (!element) continue;
        element.setAttribute("data-selection-preview", node.selected ? "remove" : "add");
        cards.set(id, element);
      }
    }
  }, { flush: "post" });
  onScopeDispose(clear);
}
