import type { NodeTypesObject } from "@vue-flow/core";
import type { NodeSlotMetadata } from "@toonflow/plugin-server/nodeSlots";
import type { NodeSlotActions, NodeSlotContext, NodeSlotItem, RegisteredSlotButton } from "@toonflow/nodes-scaffold/runtime";
import { createPluginDB } from "@/lib/pluginDB";

export type LoadedNodePlugin = NodeSlotMetadata & {
  name: string;
  component: NodeTypesObject[string];
  actions: Map<string, RegisteredSlotButton["action"]>;
};

// 每次加载只绑定一次，其他插件刷新按钮列表时仍能通过回调身份识别进行中的操作。
export function bindSlotActions(name: string, component: LoadedNodePlugin["component"], slots: NodeSlotMetadata, active: () => boolean) {
  const result = new Map<string, RegisteredSlotButton["action"]>();
  function bindClick(click: NodeSlotItem["onClick"]) {
    if (typeof click !== "function") throw new Error("按钮缺少点击回调");
    return async (context: Omit<NodeSlotContext, "db">) => {
      let running = true;
      const db = createPluginDB("node", name, () => running && !context.signal.aborted && active());
      try { await click({ ...context, db }); }
      finally { running = false; }
    };
  }
  for (const { id } of slots.slotButtons ?? []) {
    try {
      const actions = (component as { slotActions?: NodeSlotActions }).slotActions;
      const action = actions && Object.hasOwn(actions, id) && actions[id];
      if (!action || typeof action.label !== "string" || !action.label.trim()
        || (action.items === undefined ? typeof action.onClick !== "function"
          : !Array.isArray(action.items) || !action.items.length || action.onClick !== undefined)) {
        throw new Error("按钮需要名称，且只能提供点击回调或下拉菜单中的一种");
      }
      result.set(id, action.items
        ? { ...action, items: action.items.map(item => ({ ...item, onClick: bindClick(item.onClick) })) }
        : { ...action, onClick: bindClick(action.onClick) });
    } catch (error) {
      console.error(`注册节点按钮 remote-${name}:${id} 失败`, error);
    }
  }
  return result;
}

export function collectSlotButtons(plugins: Map<string, LoadedNodePlugin>) {
  const result = new Map<string, { top: RegisteredSlotButton[]; bottom: RegisteredSlotButton[] }>();
  for (const [owner, plugin] of plugins) {
    for (const { id, targets, slot, index } of plugin.slotButtons ?? []) {
      const key = `${owner}:${id}`;
      const action = plugin.actions.get(id);
      if (!action) continue;
      for (const name of targets) {
        const target = `remote-${name}`;
        if (!plugins.get(target)?.supportedSlots?.includes(slot)) continue;
        let buttons = result.get(target);
        if (!buttons) result.set(target, buttons = { top: [], bottom: [] });
        buttons[slot].push({ key, owner, action, index });
      }
    }
  }
  // 输入按插件名排列。同一位置的按钮保持插件名、声明先后顺序，与网络到达顺序无关。
  for (const { top, bottom } of result.values()) {
    for (const buttons of [top, bottom]) buttons.sort((a, b) => a.index === b.index ? 0 : (a.index ?? Infinity) - (b.index ?? Infinity));
  }
  return result;
}
