import { computed, inject, onScopeDispose, provide, readonly, shallowRef, watch, type Component, type DeepReadonly, type InjectionKey, type Ref } from "vue";
import { ElMessage } from "element-plus";
import type { NodeSlotRegistration } from "@toonflow/plugin-server/nodeSlots";
import type { PluginDB } from "@toonflow/plugin-server/pluginDB";
import type { NodeData, NodeHandle } from "./connection";
import type { NodeOutputs } from "./values";
import { useNodeFiles, type WorkspaceFiles } from "./workspaceFiles";
import { useCreateConnectedNode, type CreateConnectedNodeOptions } from "./createConnectedNode";

type Slot = NodeSlotRegistration["slot"];
export type NodeSlotState = {
  nodeId: string;
  nodeType: string;
  label: string;
  handles: DeepReadonly<NodeHandle[]>;
  outputs: DeepReadonly<NodeOutputs>;
  config: DeepReadonly<Record<string, unknown>>;
};
type TargetContext = NodeSlotState & {
  files: WorkspaceFiles;
  signal: AbortSignal;
  canvas: { createConnectedNode(options: CreateConnectedNodeOptions): Promise<void> };
};
export type NodeSlotContext = TargetContext & { readonly db: PluginDB };
type Action = {
  label: string;
  icon?: Component;
  visible?: (state: NodeSlotState) => boolean;
  disabled?: (state: NodeSlotState) => boolean;
};
type Click<T> = (context: T) => void | Promise<void>;
export type NodeSlotItem<T = NodeSlotContext> = Action & { id: string; onClick: Click<T> };
export type NodeSlotAction<T = NodeSlotContext> = Action & ({ onClick: Click<T>; items?: never } | { items: NodeSlotItem<T>[]; onClick?: never });
export type NodeSlotActions = Record<string, NodeSlotAction>;
export type RegisteredSlotButton = { key: string; owner: string; index?: number; action: NodeSlotAction<TargetContext> };
export type NodeSlotRegistry = {
  buttons(type: string, slot: Slot): RegisteredSlotButton[];
  signal(): AbortSignal;
};

type MenuItem = { id: string; label: string; icon?: Component; disabled: boolean; onClick: Click<TargetContext> };
export type SlotButton = RegisteredSlotButton & { slot: Slot; disabled: boolean; items?: MenuItem[] };
export const slotControlsKey: InjectionKey<{
  top: Ref<SlotButton[]>;
  bottom: Ref<SlotButton[]>;
  busy: Ref<string>;
  run(button: SlotButton, itemId?: string): Promise<void>;
}> = Symbol.for("toonflow.slotControls");

function menuItems(items: NodeSlotItem<TargetContext>[], state: NodeSlotState) {
  const seen = new Set<string>();
  const result: MenuItem[] = [];
  for (const item of items) {
    if (!item || typeof item.id !== "string" || !/^[a-z][a-zA-Z0-9]*$/.test(item.id) || seen.has(item.id)
      || typeof item.label !== "string" || !item.label.trim() || typeof item.onClick !== "function") {
      throw new Error("下拉选项需提供唯一 ID、名称和点击回调");
    }
    seen.add(item.id);
    if (item.visible && !item.visible(state)) continue;
    result.push({ id: item.id, label: item.label, icon: item.icon, disabled: !!item.disabled?.(state), onClick: item.onClick });
  }
  return result;
}

export function useNodeSlots(
  node: { id: string; type: string },
  props: Required<NodeData> & { slotDisabled?: boolean; slotHidden?: boolean; loading?: boolean },
  interactive: Ref<boolean>,
  busyChange: (busy: boolean) => void,
) {
  const registry = inject<NodeSlotRegistry | undefined>("nodeSlotRegistry", undefined);
  const config = inject<((type: string) => Record<string, unknown>) | undefined>("nodeConfig", undefined);
  const files = useNodeFiles();
  const createConnectedNode = registry && useCreateConnectedNode();
  const busy = shallowRef("");
  let running: AbortController | undefined;
  onScopeDispose(() => running?.abort());

  function state(owner: string): NodeSlotState {
    return {
      nodeId: node.id, nodeType: node.type.replace(/^remote-/, ""), label: props.label,
      outputs: readonly(props.outputs), handles: readonly(props.handles), config: readonly(config?.(owner) ?? {}),
    };
  }

  function buttons(slot: Slot) {
    return computed(() => {
      const result: SlotButton[] = [];
      if (!registry || props.slotHidden || !interactive.value) return result;
      for (const button of registry.buttons(node.type, slot)) {
        try {
          const { action } = button;
          const context = state(button.owner);
          if (action.visible && !action.visible(context)) continue;
          const items = action.items && menuItems(action.items, context);
          if (items && !items.length) continue;
          const disabled = !!(props.slotDisabled || props.loading || action.disabled?.(context) || items?.every(item => item.disabled));
          result.push({ ...button, slot, items, disabled });
        } catch (error) {
          console.error(`读取节点按钮 ${button.key} 失败`, error);
        }
      }
      return result;
    });
  }

  const controls = { top: buttons("top"), bottom: buttons("bottom"), busy, run };
  provide(slotControlsKey, controls);
  return controls;

  async function run(button: SlotButton, itemId?: string) {
    if (!registry || !createConnectedNode || running) return;
    const current = controls[button.slot].value.find(item => item.key === button.key && item.action === button.action);
    if (!current || current.disabled) return;
    const item = current.items?.find(item => item.id === itemId);
    const click = current.items ? item?.onClick : current.action.onClick;
    if (!click || item?.disabled) return;

    // 任务属于目标节点，收起工具栏不终止。画布切换、插件换版或卸载时使本次操作失效。
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, registry.signal()]);
    if (signal.aborted) return;
    running = controller;
    const stop = watch(() => registry.buttons(node.type, button.slot)
      .some(item => item.key === button.key && item.action === button.action), active => {
      if (!active) controller.abort();
    }, { flush: "sync" });
    function finish() {
      if (running !== controller) return;
      signal.removeEventListener("abort", finish);
      stop();
      running = undefined;
      busy.value = "";
      busyChange(false);
    }
    signal.addEventListener("abort", finish, { once: true });
    busy.value = button.key;
    busyChange(true);
    try {
      signal.throwIfAborted();
      await click({
        ...state(button.owner), signal, files: files.getWorkspaceFiles(),
        canvas: { createConnectedNode: options => createConnectedNode(options, signal) },
      });
    } catch (error) {
      if (!signal.aborted) ElMessage.error(error instanceof Error ? error.message : "节点按钮操作失败");
    } finally {
      finish();
    }
  }
}
