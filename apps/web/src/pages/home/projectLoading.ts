import { waitForControlValue } from "@/lib/mcpControl";
import { useWorkspaceStore } from "@/stores/workspace";

// 等全屏 Logo 完成描边并绘制一帧，再挂载工作区或白模预演。
export async function waitForProjectLoading(signal: AbortSignal, active = () => true) {
  const workspaceStore = useWorkspaceStore();
  do {
    await waitForControlValue(() => (active() && workspaceStore.projectLoadingDrawn) || undefined, signal);
    if (!document.hidden) await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    signal.throwIfAborted();
  } while (!active());
}
