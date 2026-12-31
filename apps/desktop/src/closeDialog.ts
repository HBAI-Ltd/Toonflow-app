import { getLocale, t } from "@toonflow/server/i18n";
import Electrobun, { BrowserWindow, Screen, Utils } from "electrobun/main";
import type registerWindowAppearance from "./windowAppearance";
import type { WindowAppearance } from "./windowAppearance";

type CloseChoice = { action: "tray" | "quit"; remember: boolean } | null;
type Appearance = ReturnType<typeof registerWindowAppearance>;

function dialogStyle(theme: WindowAppearance) {
  return `color-scheme:${theme.dark ? "dark" : "light"};--background:${theme.background};--panel:${theme.panel};
    --text:${theme.text};--regular:${theme.regular};--border:${theme.border};--primary:${theme.primary};--radius:${theme.radius}px`;
}

// 确认框是独立窗口。主页面只绘制遮罩，使用原生模态层挡住自绘标题栏和已有弹层。
function showCloseOverlay(parent: BrowserWindow, title: string) {
  const view = parent.webview;
  function mount() {
    view.executeJavascript(`(() => {
      if (!document.body || document.getElementById("toonflowCloseOverlay")) return;
      const overlay = document.createElement("dialog");
      if (!overlay.showModal) return;
      overlay.id = "toonflowCloseOverlay";
      overlay.setAttribute("aria-label", ${JSON.stringify(title)});
      const style = document.createElement("style");
      style.textContent = "#toonflowCloseOverlay { width: 0; height: 0; padding: 0; border: 0; outline: none; }"
        + "#toonflowCloseOverlay::backdrop { background: var(--el-overlay-color-lighter, rgb(0 0 0 / 50%)); touch-action: none; }";
      overlay.append(style);
      overlay.addEventListener("cancel", event => event.preventDefault());
      overlay.addEventListener("keydown", event => event.stopPropagation());
      overlay.addEventListener("wheel", event => event.preventDefault(), { passive: false });
      document.body.append(overlay);
      overlay.showModal();
    })()`);
  }
  mount();
  view.on("dom-ready", mount);
  return () => {
    Electrobun.events.off(`dom-ready-${view.id}`, mount);
    view.executeJavascript(`(() => {
      const overlay = document.querySelector("dialog#toonflowCloseOverlay");
      overlay?.close();
      overlay?.remove();
    })()`);
  };
}

// SDK 的系统提示框没有复选框。只接收本地对话框自己的消息，主窗口可能正在显示远端或多租户页面。
async function showDialog(parent: BrowserWindow, title: string, html: string, appearance: Appearance) {
  const dialog = new BrowserWindow({
    title, html, hidden: true, sandbox: true, titleBarStyle: "hidden", transparent: true,
    frame: { width: 420, height: 152 },
    styleMask: { Miniaturizable: false, Resizable: false },
  });
  const result = Promise.withResolvers<CloseChoice>();
  const eventName = `host-message-${dialog.webview.id}`;
  const timer = setTimeout(() => result.reject(new Error("关闭选择框加载超时")), 5000);
  let ready = false;
  function updateTheme(theme: WindowAppearance) {
    if (ready) dialog.webview.executeJavascript(`document.documentElement.style.cssText = ${JSON.stringify(dialogStyle(theme))}`);
  }
  function fitHeight(ratio: unknown) {
    if (typeof ratio !== "number" || !Number.isFinite(ratio) || ratio <= 1) return;
    // 按实际视口换算原生窗口高度，避免高分屏重复缩放。极小屏幕保留滚动能力。
    const { width, height } = dialog.getSize();
    const target = Math.min(Math.ceil(height * ratio), Screen.getPrimaryDisplay().workArea.height - 32);
    if (target <= height) return;
    dialog.setSize(width, target);
    dialog.center();
  }
  function show() {
    if (!ready) return;
    try {
      if (dialog.isMinimized()) dialog.unminimize();
      dialog.show();
    } catch (error) { result.reject(error); }
  }
  function cancel() { result.resolve(null); }
  function receive(event: { data: { detail: unknown } }) {
    const value = event.data.detail;
    if (!value || typeof value !== "object" || !("action" in value)) return;
    if (value.action === "ready" && !ready) {
      clearTimeout(timer);
      try {
        if ("heightRatio" in value) fitHeight(value.heightRatio);
        ready = true;
        updateTheme(appearance.current);
        show();
      } catch (error) { result.reject(error); }
    } else if (value.action === "cancel") cancel();
    else if (ready && (value.action === "tray" || value.action === "quit") && "remember" in value && typeof value.remember === "boolean") {
      result.resolve({ action: value.action, remember: value.remember });
    }
  }
  Electrobun.events.on(eventName, receive);
  dialog.on("close", cancel);
  parent.on("close", cancel);
  parent.on("will-close", show);
  parent.on("focus", show);
  const unsubscribe = appearance.subscribe(updateTheme);
  try {
    return await result.promise;
  } finally {
    unsubscribe();
    clearTimeout(timer);
    Electrobun.events.off(eventName, receive);
    Electrobun.events.off(`close-${dialog.id}`, cancel);
    Electrobun.events.off(`close-${parent.id}`, cancel);
    Electrobun.events.off(`will-close-${parent.id}`, show);
    Electrobun.events.off(`focus-${parent.id}`, show);
    if (BrowserWindow.getById(dialog.id)) dialog.close();
  }
}

export default async function chooseCloseBehavior(parent: BrowserWindow, appearance: Appearance): Promise<CloseChoice> {
  const title = t`关闭主窗口`;
  const message = t`最小化到托盘后，任务会继续运行。退出将中断正在运行的任务。`;
  const cancel = t`取消`;
  const tray = t`最小化到托盘`;
  const quit = t`退出程序`;
  const html = `<!doctype html>
    <html lang="${getLocale()}" dir="auto" style="${dialogStyle(appearance.current)}">
    <meta charset="utf-8">
    <style>
      * { box-sizing: border-box; }
      body { margin: 0; font: 14px/24px system-ui, sans-serif; color: var(--regular); }
      .closeDialog { display: flex; flex-direction: column; min-height: 100vh; padding: 12px; outline: none; background: var(--panel);
        border-radius: calc(var(--radius) * 1.5); box-shadow: inset 0 0 0 1px var(--border); }
      header, footer, label, .actions { display: flex; align-items: center; }
      header { gap: 8px; color: var(--text); -webkit-app-region: drag; user-select: none; }
      h1 { margin: 0; font-size: 18px; line-height: 24px; font-weight: 600; }
      p { margin: auto 0; padding: 12px 0; text-wrap: balance; }
      p:lang(zh) { max-inline-size: 24em; word-break: keep-all; overflow-wrap: anywhere; }
      footer, .actions { flex-wrap: wrap; gap: 12px; }
      button, label { font: inherit; font-weight: 500; line-height: 1; min-height: 32px; cursor: pointer; user-select: none; }
      label { gap: 8px; }
      input { margin: 0; width: 14px; height: 14px; cursor: pointer; accent-color: var(--primary); }
      label:has(:checked) { color: var(--primary); }
      .actions { margin-inline-start: auto; justify-content: flex-end; }
      button { padding: 8px 15px; color: inherit;
        border: 1px solid var(--border); border-radius: var(--radius); background: var(--background); }
      button:hover { color: var(--primary); border-color: var(--primary); background: color-mix(in srgb, var(--primary) 10%, var(--background)); }
      button[value="tray"] { background: var(--primary); border-color: var(--primary); color: white; }
      button[value="tray"]:hover { background: color-mix(in srgb, var(--primary) 70%, var(--background)); border-color: transparent; }
      .close { display: grid; place-items: center; margin: -4px; margin-inline-start: auto; width: 32px; padding: 0;
        background: transparent; border: none; color: var(--regular); -webkit-app-region: no-drag; }
      .close:hover { background: transparent; }
      :is(button, input):focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
      @media (any-pointer: coarse) {
        button, label { position: relative; }
        button::after, label::after { content: ""; position: absolute; inset: calc(50% - 22px) 0; }
      }
    </style>
    <div class="closeDialog" role="alertdialog" tabindex="-1" aria-labelledby="closeTitle" aria-describedby="closeMessage">
      <header>
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="#e6a23c">
          <path fill-rule="evenodd" d="M10.27 3.5a2 2 0 0 1 3.46 0l9 15.5A2 2 0 0 1 21 22H3a2 2 0 0 1-1.73-3zM11 9v5h2V9zm0 7v2h2v-2z"/>
        </svg>
        <h1 id="closeTitle">${Bun.escapeHTML(title)}</h1>
        <button class="close" value="cancel" aria-label="${Bun.escapeHTML(t`关闭`)}">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-linecap="round">
            <path d="M3 3l10 10M13 3L3 13"/>
          </svg>
        </button>
      </header>
      <p id="closeMessage">${Bun.escapeHTML(message)}</p>
      <footer>
        <label><input type="checkbox">${Bun.escapeHTML(t`记住选择`)}</label>
        <div class="actions">
          <button value="cancel">${Bun.escapeHTML(cancel)}</button>
          <button value="quit">${Bun.escapeHTML(quit)}</button>
          <button value="tray">${Bun.escapeHTML(tray)}</button>
        </div>
      </footer>
    </div>
    <script>
      const send = action => window.__electrobunSendToHost({ action, remember: document.querySelector("input").checked });
      for (const button of document.querySelectorAll("button")) button.onclick = () => send(button.value);
      window.addEventListener("keydown", event => { if (event.key === "Escape") send("cancel"); });
      const panel = document.querySelector(".closeDialog");
      panel.focus({ preventScroll: true });
      // 用窗口完整宽度测量，避免初始滚动条挤压页脚导致误判换行。
      document.documentElement.style.overflow = "hidden";
      const height = Math.ceil(panel.getBoundingClientRect().height);
      document.documentElement.style.removeProperty("overflow");
      const heightRatio = innerHeight > 0 && height > innerHeight ? (height + 1) / innerHeight : 1;
      window.__electrobunSendToHost({ action: "ready", heightRatio });
    </script>
    </html>`;
  let removeOverlay: (() => void) | undefined;
  try {
    // 首次创建确认窗的 WebView 较慢，先让主窗口显示遮罩。
    removeOverlay = showCloseOverlay(parent, title);
    return await showDialog(parent, title, html, appearance);
  } catch (error) {
    console.error("关闭选择框不可用，改用系统提示：", error);
  } finally {
    try {
      removeOverlay?.();
    } catch (error) {
      console.error("移除关闭提示蒙层失败：", error);
    }
  }
  const { response } = await Utils.showMessageBox({
    type: "warning", title, message, buttons: [cancel, tray, quit], defaultId: 0, cancelId: 0,
  });
  if (response !== 1 && response !== 2) return null;
  return { action: response === 1 ? "tray" : "quit", remember: false };
}
