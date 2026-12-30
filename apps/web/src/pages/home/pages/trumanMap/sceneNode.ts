import axios from "axios";
import { onMounted, onUnmounted, shallowRef } from "vue";
import { ElMessage } from "element-plus";

export const projectPath = "白模预演.json";

type SceneNode = { name: string; revision: string; projectKind?: string; enabled?: boolean; slotOnly?: boolean };

export function useSceneNode(saveBeforeChange: () => Promise<void> | undefined) {
  const current = shallowRef<SceneNode>();
  let request = 0;
  async function refresh(event?: WindowEventMap["toonflow:plugin-installed"]) {
    if (event && event.detail.type !== "node") return;
    const id = ++request;
    const stopped = event?.detail.status === "disabled" && !event.detail.name;
    let next: SceneNode | undefined;
    if (!stopped) {
      try {
        const { data } = await axios.get<{ data: SceneNode[] }>("/api/nodes/get", { headers: { "x-toonflow-workspace": "1" } });
        const active = data.data.filter(node => node.enabled !== false && !node.slotOnly);
        // 较早的白模预演版本没有 projectKind，打开前仍须检查组件的 nodeProject 声明。
        next = active.find(node => node.projectKind === "scene") ?? active.find(node => !node.projectKind && node.name === "trumanMap");
      } catch { return; }
    }
    if (id !== request || (current.value?.name === next?.name && current.value?.revision === next?.revision)) return;
    try { await saveBeforeChange(); }
    catch {
      if (id === request) ElMessage.warning("白模预演尚未保存，暂时保留当前场景。请保存后重试。");
      return;
    }
    if (id === request) current.value = next;
  }
  onMounted(() => {
    window.addEventListener("toonflow:plugin-installed", refresh);
    void refresh();
  });
  onUnmounted(() => {
    request++;
    window.removeEventListener("toonflow:plugin-installed", refresh);
  });
  return current;
}
