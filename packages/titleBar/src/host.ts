// 宿主端只依赖窗口的结构类型，不导入 electrobun，桌面端传入自己的 BrowserWindow。
type titleBarWindow = {
  minimize(): void;
  maximize(): void;
  unmaximize(): void;
  isMaximized(): boolean;
  isFullScreen(): boolean;
  requestClose(): void;
  on(name: string, handler: () => void): void;
  webview: { executeJavascript(code: string): void };
};

export type windowState = { maximized: boolean; fullScreen: boolean };
export type titleBarMessage = { type: "windowState" } | { type: "frameDrag"; resizeTop: boolean }
  | { type: "windowControl"; action: "minimize" | "toggleMaximize" | "close" };

/** 注册窗口状态推送，返回处理页面消息的函数；消息不属于标题栏时返回 false。 */
export default function registerTitleBar(window: titleBarWindow) {
  function sendState() {
    const state: windowState = { maximized: window.isMaximized(), fullScreen: window.isFullScreen() };
    window.webview.executeJavascript(`window.dispatchEvent(new CustomEvent("toonflow:window-state", { detail: ${JSON.stringify(state)} }));`);
  }
  window.on("resize", sendState);
  return (detail: unknown) => {
    if (!detail || typeof detail !== "object" || !("type" in detail)) return false;
    if (detail.type === "windowState") {
      sendState();
      return true;
    }
    if (detail.type !== "windowControl" || !("action" in detail)) return false;
    if (detail.action === "minimize") window.minimize();
    else if (detail.action === "toggleMaximize") {
      if (window.isMaximized()) window.unmaximize();
      else window.maximize();
      sendState();
    }
    // 走系统关闭请求，沿用主窗口的退出确认。
    else if (detail.action === "close") window.requestClose();
    else return false;
    return true;
  };
}
