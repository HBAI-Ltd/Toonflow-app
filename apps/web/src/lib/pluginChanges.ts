import type { PluginInstallType } from "@toonflow/contracts/desktop";

type ChangeStatus = "installed" | "updated" | "enabled" | "disabled" | "removed";
type Change = { type: PluginInstallType; name: string; status: ChangeStatus; revision: string };
declare global {
  interface WindowEventMap {
    "toonflow:plugin-installed": CustomEvent<Change>;
  }
}

// 同源窗口只通知重读，各自按当前会话获取插件目录。空名称的复核事件不再广播。
function changeChannel(type: "node" | "panel") {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(`toonflow.${type}Changes`);
  channel.onmessage = () => notifyPluginChange(type, "", "updated");
  import.meta.hot?.dispose(() => channel.close());
  return channel;
}
const channels = { node: changeChannel("node"), panel: changeChannel("panel") };

// 保留原安装事件供旧插件监听。早期安装接口只返回名称，使用本窗口的通知序号，实际脚本仍以目录摘要为准。
let sequence = 0;
export function notifyPluginChange(type: PluginInstallType, name: string, status: ChangeStatus = "installed", revision?: string, handled?: WeakSet<Event>) {
  const detail = { type, name, status, revision: revision || "local-" + ++sequence };
  const event = new CustomEvent("toonflow:plugin-installed", { detail });
  handled?.add(event);
  window.dispatchEvent(event);
  if ((type === "node" || type === "panel") && name) channels[type]?.postMessage(null);
  if (type === "ext") window.dispatchEvent(new CustomEvent("toonflow:ext-updated", { detail }));
}

function changed(event: Event) {
  const { revision, slots, changed } = (event as CustomEvent<{ revision: string; slots: string[]; changed: string[] }>).detail;
  // 空名称表示全目录复核。只根据插件接口的实际内容判断变更。
  notifyPluginChange("node", "", slots.includes("creation") ? "enabled" : "disabled", revision);
  notifyPluginChange("panel", "", slots.includes("creation") ? "enabled" : "disabled", revision);
  if (changed.includes("agent")) notifyPluginChange("tool", "", slots.includes("agent") ? "updated" : "disabled", revision);
}
window.addEventListener("toonflow:tenant-modules-changed", changed);
import.meta.hot?.dispose(() => {
  window.removeEventListener("toonflow:tenant-modules-changed", changed);
});
