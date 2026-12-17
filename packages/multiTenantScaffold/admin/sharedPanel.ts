import { defineComponent, h, inject, type Component, type InjectionKey } from "vue";
import { t } from "@toonflow/i18n/vue";

export const panelKey: InjectionKey<ReadonlyMap<string, Component>> = Symbol.for("toonflow.multiTenant.panels.v1");

// 仅复用由 Web 明确导出的设置编辑器。路由、菜单、权限随模块装卸。
export function sharedPanel(id: string) {
  return defineComponent({
    inheritAttrs: false,
    setup() {
      const panel = inject(panelKey)?.get(id);
      if (!panel) throw new Error(t`当前宿主未提供此编辑器 ${id}`);
      return () => h(panel);
    },
  });
}
