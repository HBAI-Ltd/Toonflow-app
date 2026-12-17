import { defineAsyncComponent, type Component } from "vue";

const editors = import.meta.glob<{ default: Component }>([
  "../../components/settings/panels/*/adminPanel.ts",
]);
export const adminPanels = new Map<string, Component>();
for (const [path, load] of Object.entries(editors)) {
  const id = path.split("/").at(-2)!;
  if (adminPanels.has(id)) throw new Error("重复的编辑器 " + id);
  adminPanels.set(id, defineAsyncComponent(load));
}
