import { onUnmounted, shallowRef, watch, type Ref } from "vue";
import http from "@/lib/http";

type InstalledPanel = { name: string; displayName: string; revision: string; enabled: boolean; loadError?: string };
export type HomePanel = Pick<InstalledPanel, "name" | "displayName" | "revision"> & { id: string };

export function useHomePanels(active: Ref<boolean>) {
  const panels = shallowRef<HomePanel[]>([]);
  const lifetime = new AbortController();
  let pending: AbortController | undefined;

  async function refresh() {
    pending?.abort();
    if (!active.value) return;
    const controller = new AbortController();
    pending = controller;
    try {
      const list = await http<InstalledPanel[]>({ method: "GET", url: "/api/panels/get", signal: controller.signal });
      if (controller.signal.aborted) return;
      panels.value = list.filter(panel => panel.enabled === true && !panel.loadError && /^[a-z][a-zA-Z0-9]{0,89}$/.test(panel.name)
        && /^[a-f0-9]{64}$/.test(panel.revision) && panel.displayName?.trim())
        .map(({ name, displayName, revision }) => ({ id: "panel-" + name, name, displayName, revision }));
    } catch (error) {
      if (controller.signal.aborted) return;
      panels.value = [];
      console.warn("读取首页面板失败", error);
    }
  }

  watch(active, refresh);
  window.addEventListener("focus", refresh, { signal: lifetime.signal });
  window.addEventListener("toonflow:plugin-installed", event => {
    if (event.detail.type === "panel") void refresh();
  }, { signal: lifetime.signal });
  onUnmounted(() => {
    lifetime.abort();
    pending?.abort();
  });
  return panels;
}
