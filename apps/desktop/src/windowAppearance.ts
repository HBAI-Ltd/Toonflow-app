import { dlopen, ptr } from "bun:ffi";
import Electrobun, { type BrowserWindow } from "electrobun/main";

// 主窗口可能来自远端。向本地弹窗只传解析后的颜色与有界的圆角，不传网页样式。
function readAppearance(detail: Record<string, unknown>) {
  const dark = detail.dark === true;
  function color(value: unknown, fallback: string) {
    return typeof value === "string" && value.length <= 128 ? Bun.color(value, "hex") ?? fallback : fallback;
  }
  return {
    dark,
    background: color(detail.backgroundColor, dark ? "#141414" : "#ffffff"),
    panel: color(detail.panelColor, dark ? "#1d1e1f" : "#ffffff"),
    text: color(detail.textColor, dark ? "#e5eaf3" : "#303133"),
    regular: color(detail.regularColor, dark ? "#cfd3dc" : "#606266"),
    border: color(detail.borderColor, dark ? "#4c4d4f" : "#dcdfe6"),
    primary: color(detail.primaryColor, "#409eff"),
    radius: typeof detail.radius === "number" && detail.radius >= 0 && detail.radius <= 30 ? detail.radius : 8,
  };
}

export type WindowAppearance = ReturnType<typeof readAppearance>;

export default function registerWindowAppearance(window: BrowserWindow, hostHandle?: number) {
  const updateFrame = registerWindowsFrame(window, hostHandle);
  let current = readAppearance({ dark: true });
  const listeners = new Set<(appearance: WindowAppearance) => void>();
  function updateAppearance(event: { data: { detail: unknown } }) {
    const detail = event.data.detail;
    if (!detail || typeof detail !== "object" || !("type" in detail) || detail.type !== "appearance"
      || !("dark" in detail) || typeof detail.dark !== "boolean") return;
    current = readAppearance(detail);
    updateFrame?.(current);
    for (const listener of listeners) listener(current);
  }
  const eventName = `host-message-${window.webview.id}`;
  Electrobun.events.on(eventName, updateAppearance);
  window.on("close", () => {
    Electrobun.events.off(eventName, updateAppearance);
    listeners.clear();
  });
  return {
    get current() { return current; },
    subscribe(listener: (appearance: WindowAppearance) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function registerWindowsFrame(window: BrowserWindow, hostHandle?: number) {
  if (process.platform !== "win32") return;
  const handle = hostHandle ?? Number(window.ptr);
  if (!handle) return;
  const dwm = dlopen("dwmapi.dll", {
    DwmSetWindowAttribute: { args: ["u64", "u32", "ptr", "u32"], returns: "i32" },
  });
  // 原生启动器的顶边已是客户区。模拟失焦再激活会让 Windows 10 在动画上重画一条系统边框。
  const user32 = hostHandle === undefined ? dlopen("user32.dll", {
    GetForegroundWindow: { args: [], returns: "u64" },
    SendMessageW: { args: ["u64", "u32", "u64", "i64"], returns: "i64" },
  }) : undefined;
  window.on("close", () => {
    user32?.close();
    dwm.close();
  });
  return (detail: WindowAppearance) => {
    const background = Bun.color(detail.background, "[rgb]");
    const text = Bun.color(detail.text, "[rgb]");
    if (!background || !text) return;
    const dark = new Int32Array([detail.dark ? 1 : 0]);
    // ACT: 先探测属性 20，失败再回退旧版 Windows 10 的 19；更旧系统保留原生标题栏。
    if (dwm.symbols.DwmSetWindowAttribute(handle, 20, ptr(dark), dark.byteLength) < 0) {
      dwm.symbols.DwmSetWindowAttribute(handle, 19, ptr(dark), dark.byteLength);
    }
    // ACT: 精确颜色仅 Windows 11 支持；Windows 10 保留上面的系统深浅色，亮色恢复系统默认。
    for (const [index, color] of [background, text].entries()) {
      const value = new Uint32Array([detail.dark ? color[0] | color[1] << 8 | color[2] << 16 : 0xffffffff]);
      dwm.symbols.DwmSetWindowAttribute(handle, 35 + index, ptr(value), value.byteLength);
    }
    if (!user32) return;
    // ACT: 独立 SDK 窗口在 Windows 10 上仍需刷新 DWM 缓存的标题栏样式。
    const active = Number(user32.symbols.GetForegroundWindow()) === handle;
    user32.symbols.SendMessageW(handle, 0x86, active ? 0 : 1, 0);
    user32.symbols.SendMessageW(handle, 0x86, active ? 1 : 0, 0);
  };
}
