import { Comment, Fragment, Text, defineComponent, h, inject, isVNode, type PropType, type VNode } from "vue";
import nodeSlotButton from "./nodeSlotButton.vue";
import { slotControlsKey } from "./nodeSlots";

function nativeActions(children: unknown[], actions: VNode[]) {
  for (const child of children) {
    if (!isVNode(child) || child.type === Comment || (child.type === Text && !String(child.children).trim())) continue;
    if (child.type === Fragment && Array.isArray(child.children)) nativeActions(child.children, actions);
    else actions.push(child);
  }
}

export default defineComponent({
  props: { position: { type: String as PropType<"top" | "bottom">, default: "top" } },
  setup(props, { slots }) {
    const controls = inject(slotControlsKey, undefined);
    return () => {
      // 扩展按钮显隐时保持原有组件层级，避免重挂目标自己的下拉菜单。
      const actions: VNode[] = [];
      nativeActions(slots.default?.() ?? [], actions);
      const buttons = controls?.[props.position].value;
      if (!buttons?.length) return actions;
      // index 始终相对原有操作。前面的插件按钮不会挤占后续按钮的位置。
      const result: VNode[] = [];
      let cursor = 0;
      for (const button of buttons) {
        const index = Math.min(button.index ?? actions.length, actions.length);
        while (cursor < index) result.push(actions[cursor++]);
        result.push(h(nodeSlotButton, { key: button.key, button }));
      }
      return result.concat(actions.slice(cursor));
    };
  },
});
