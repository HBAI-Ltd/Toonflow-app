import { computed, nextTick, onBeforeUnmount, shallowReactive, shallowRef, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import type { PanelDirectory, PanelWorkspace } from "@toonflow/panel-scaffold/runtime";
import { titleBarPlatform } from "@/lib/platform";

// 面板标签只属于当前窗口，不参与画布项目的保存、重命名和最近项目同步。
export type PanelTab = PanelWorkspace & { key: string; panelId: string; back: () => void; beforeClose?: () => Promise<boolean> };
export const panelTabs = shallowRef<PanelTab[]>([]);
const closing = new WeakSet<PanelTab>();

export function usePanelTabs() {
  const route = useRoute();
  const router = useRouter();
  const activePanelTab = computed(() => route.path === "/home" ? panelTabs.value.find(tab => tab.key === route.query.panelTab) : undefined);

  function showPanelTab(tab: PanelTab) {
    void router.push({ path: "/home", query: { panelTab: tab.key } });
  }

  async function closePanelTab(tab: PanelTab) {
    if (closing.has(tab)) return false;
    closing.add(tab);
    try {
      if (tab.beforeClose && !await tab.beforeClose()) {
        if (!titleBarPlatform && activePanelTab.value !== tab && panelTabs.value.includes(tab)) showPanelTab(tab);
        return false;
      }
      if (activePanelTab.value === tab) {
        tab.back();
        if (await router.replace("/home")) return false;
        await nextTick();
        tab.trigger?.focus();
      }
      panelTabs.value = panelTabs.value.filter(item => item !== tab);
      return true;
    } finally { closing.delete(tab); }
  }

  async function closeWorkspaceTab(panelId: string, id: string) {
    const tab = panelTabs.value.find(item => item.panelId === panelId && item.id === id);
    return !tab || closePanelTab(tab);
  }

  return { activePanelTab, showPanelTab, closePanelTab, closeWorkspaceTab };
}

export function usePanelWorkspaces(panelId: string, back: () => void, validateDirectory?: (workspace: PanelDirectory) => void) {
  const { activePanelTab, showPanelTab, closePanelTab } = usePanelTabs();
  const tabs = computed(() => panelTabs.value.filter(tab => tab.panelId === panelId));
  let disposed = false;

  function openWorkspace(options: PanelWorkspace) {
    if (disposed) return;
    const { id, title, workspace, component, props, icon, trigger } = options;
    if (!id?.trim() || !title?.trim() || !component) throw new Error("请提供工作区标识、标题和组件");
    if (workspace !== undefined) {
      if (!validateDirectory) throw new Error("当前页面不支持绑定面板工作目录");
      validateDirectory(workspace);
    }
    let tab = tabs.value.find(item => item.id === id);
    if (!tab) {
      tab = shallowReactive({ id, title, workspace, component, props, icon, trigger, panelId, key: crypto.randomUUID(), back });
      panelTabs.value = [...panelTabs.value, tab];
    } else {
      if (tab.workspace?.directory !== workspace?.directory) throw new Error("该工作区标识已用于其他目录，请先关闭原标签");
      tab.trigger = trigger;
    }
    showPanelTab(tab);
  }

  // 手机没有常驻标签栏，通过系统返回离开详情时也释放该页。
  if (!titleBarPlatform) watch(activePanelTab, (current, previous) => {
    if (previous?.panelId === panelId && current !== previous) void closePanelTab(previous);
  });
  function disposeWorkspaces() {
    disposed = true;
    if (tabs.value.length) panelTabs.value = panelTabs.value.filter(tab => tab.panelId !== panelId);
  }
  onBeforeUnmount(disposeWorkspaces);
  return { tabs, activePanelTab, openWorkspace, showPanelTab, closePanelTab, disposeWorkspaces };
}
