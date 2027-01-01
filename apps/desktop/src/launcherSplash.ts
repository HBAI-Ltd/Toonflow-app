import { dlopen, ptr } from "bun:ffi";
import type { BrowserWindow } from "electrobun/main";
import { startupLog } from "./startupLog";

export default function connectLauncherSplash(onCancel: () => void) {
  const handle = Number(process.env.TOONFLOW_STARTUP_WINDOW);
  const pid = Number(process.env.TOONFLOW_STARTUP_PID);
  delete process.env.TOONFLOW_STARTUP_WINDOW;
  if (!Number.isSafeInteger(handle) || handle <= 0 || !Number.isSafeInteger(pid) || pid <= 0) return;
  const library = dlopen("user32.dll", {
    GetWindowThreadProcessId: { args: ["u64", "ptr"], returns: "u32" },
    IsWindowVisible: { args: ["u64"], returns: "i32" },
    IsIconic: { args: ["u64"], returns: "i32" },
    IsZoomed: { args: ["u64"], returns: "i32" },
    GetParent: { args: ["u64"], returns: "u64" },
    SetParent: { args: ["u64", "u64"], returns: "u64" },
    GetWindowLongW: { args: ["u64", "i32"], returns: "i32" },
    SetWindowLongW: { args: ["u64", "i32", "i32"], returns: "i32" },
    GetClientRect: { args: ["u64", "ptr"], returns: "i32" },
    SetWindowPos: { args: ["u64", "u64", "i32", "i32", "i32", "i32", "u32"], returns: "i32" },
    ShowWindowAsync: { args: ["u64", "i32"], returns: "i32" },
    SetForegroundWindow: { args: ["u64"], returns: "i32" },
    PostMessageW: { args: ["u64", "u32", "u64", "i64"], returns: "i32" },
  });
  const native = library.symbols;
  const owner = new Uint32Array(1);
  let closed = false;
  let presented = false;
  function attached() {
    return !closed && native.GetWindowThreadProcessId(handle, ptr(owner)) !== 0 && owner[0] === pid;
  }
  if (!attached()) {
    library.close();
    return;
  }
  function dispose() {
    if (closed) return;
    clearInterval(timer);
    closed = true;
    library.close();
  }
  function close() {
    if (presented || closed) return;
    if (attached()) native.PostMessageW(handle, 0x8002, 0, 0);
    dispose();
  }
  function cancelled() {
    if (!attached() || presented || native.IsWindowVisible(handle)) return false;
    close();
    onCancel();
    return true;
  }
  const timer = setInterval(cancelled, 50);
  if (cancelled()) return;
  startupLog("已连接原生启动器窗口");

  function embed(window: BrowserWindow) {
    if (cancelled() || !attached()) return;
    const child = Number(window.ptr);
    const bounds = new Int32Array(4);
    if (!child || !native.GetClientRect(handle, ptr(bounds))) return;
    const style = native.GetWindowLongW(child, -16);
    if (!style) return;
    // 只改变尚未显示的 SDK 容器，不移动 WebView2 自己的内部控件。
    // 去掉 WS_POPUP、标题和边框，添加 WS_CHILD，原生窗口始终是唯一顶层。
    if (!native.SetWindowLongW(child, -16, (style & ~0x80cf0000) | 0x40000000)) return;
    native.SetParent(child, handle);
    const parented = Number(native.GetParent(child)) === handle;
    // 最小化时 GetClientRect 为零，沿用 SDK 的原始大小直到恢复。
    const flags = native.IsIconic(handle) ? 0x37 : 0x34;
    if (!parented || !native.SetWindowPos(child, 0, 0, 0, bounds[2], bounds[3], flags)) {
      if (parented) native.SetParent(child, 0);
      native.SetWindowLongW(child, -16, style);
      native.SetWindowPos(child, 0, 0, 0, 0, 0, 0x37);
      return;
    }
    window.on("close", dispose);
    const command = (action: number) => {
      if (attached()) native.PostMessageW(handle, 0x112, action, 0);
    };
    startupLog("主视图已嵌入原生窗口");
    return {
      handle,
      webview: window.webview,
      on: window.on.bind(window),
      requestClose: () => window.requestClose(),
      isFullScreen: () => window.isFullScreen(),
      isMaximized: () => attached() && Boolean(native.IsZoomed(handle)),
      minimize: () => command(0xf020),
      maximize: () => command(0xf030),
      unmaximize: () => command(0xf120),
      drag(resizeTop: boolean) {
        if (attached()) native.PostMessageW(handle, 0x8003, resizeTop ? 1 : 0, 0);
      },
      show() {
        if (!attached()) return;
        native.ShowWindowAsync(handle, native.IsIconic(handle) ? 9 : 5);
        native.SetForegroundWindow(handle);
      },
      hide() {
        // SWP_HIDEWINDOW | NOACTIVATE | NOZORDER | NOMOVE | NOSIZE，同步完成后才可销毁子视图。
        if (attached() && !native.SetWindowPos(handle, 0, 0, 0, 0, 0, 0x97)) native.ShowWindowAsync(handle, 0);
      },
      present() {
        if (cancelled()) return false;
        if (!attached() || Number(native.GetParent(child)) !== handle || !native.GetClientRect(handle, ptr(bounds))
          || !native.SetWindowPos(child, 0, 0, 0, bounds[2], bounds[3], native.IsIconic(handle) ? 0x57 : 0x54)
          || !native.PostMessageW(handle, 0x8001, child, 0)) throw new Error("无法显示内嵌主视图");
        presented = true;
        clearInterval(timer);
        return true;
      },
    };
  }
  return { close, embed };
}
