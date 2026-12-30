import { t } from "@toonflow/server/i18n";
import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { PATHS, Tray, Utils, type MenuItemConfig } from "electrobun/main";

type CloseBehavior = "tray" | "quit" | "ask";

export async function hasLinuxTrayHost() {
  // AppIndicator 创建成功不代表桌面有显示图标的面板。关窗前检查，避免没有托盘的会话丢失窗口。
  try {
    const { stdout } = await promisify(execFile)("/usr/bin/gdbus", [
      "call", "--session", "--dest", "org.kde.StatusNotifierWatcher", "--object-path", "/StatusNotifierWatcher",
      "--method", "org.freedesktop.DBus.Properties.Get", "org.kde.StatusNotifierWatcher", "IsStatusNotifierHostRegistered",
    ], { timeout: 1500 });
    return stdout.trim() === "(<true>,)";
  } catch {
    return false;
  }
}

export default function createTray(options: {
  show: () => void;
  hide: () => void;
  quit: () => void;
  getCloseBehavior: () => CloseBehavior;
  setCloseBehavior?: (value: CloseBehavior) => void;
}) {
  const tray = new Tray({
    title: process.platform === "darwin" ? "" : "Toonflow",
    image: process.platform === "win32" ? resolve(PATHS.RESOURCES_FOLDER, "app.ico") : "views://tray.png",
    template: false,
  });
  // SDK 捕获了原生创建失败的异常，此时不会分配有效的托盘 ID。
  if (!tray.id || !tray.visible) return;

  function setMenu() {
    const menu: MenuItemConfig[] = [
      { type: "normal", label: t`显示主窗口`, action: "show" },
      { type: "normal", label: t`隐藏主窗口`, action: "hide" },
    ];
    if (options.setCloseBehavior) {
      const behavior = options.getCloseBehavior();
      menu.push({ type: "normal", label: t`关闭主窗口时`, submenu: [
        { type: "normal", label: t`最小化到托盘`, action: "tray", checked: behavior === "tray" },
        { type: "normal", label: t`退出程序`, action: "quit", checked: behavior === "quit" },
        { type: "normal", label: t`每次询问`, action: "ask", checked: behavior === "ask" },
      ] });
    }
    menu.push({ type: "separator" }, { type: "normal", label: t`退出 Toonflow`, action: "exit" });
    tray.setMenu(menu);
  }

  try {
    setMenu();
    tray.on("tray-clicked", event => {
      const { action } = (event as { data: { action: string } }).data;
      if (action === "show") options.show();
      else if (action === "hide") options.hide();
      else if (action === "exit") options.quit();
      else if (options.setCloseBehavior && (action === "tray" || action === "quit" || action === "ask")) {
        try {
          options.setCloseBehavior(action);
          setMenu();
        } catch (error) {
          console.error("修改关闭行为失败：", error);
          void Utils.showMessageBox({ type: "error", title: t`关闭主窗口时`, message: t`关闭行为保存失败，请稍后重试` });
        }
      }
    });
    return tray;
  } catch (error) {
    tray.remove();
    throw error;
  }
}
