import { setLocaleFallback, t, translateMessage } from "@toonflow/server/i18n";
import { readStartup } from "@toonflow/server/startup";
import { setRuntimeHost } from "@toonflow/server/platform";
import { selectMacDirectory, selectMacProviderFile } from "@toonflow/server/desktop/macFileDialog";
import { detectLocale, normalizeLocale } from "@toonflow/i18n";
import { useFileCatalogs } from "@toonflow/i18n/node";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { homedir } from "node:os";
import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, writeAtomicSync } from "@toonflow/file";
import { file } from "@toonflow/file/bun";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { dlopen, ptr } from "bun:ffi";
import type { DesktopRuntime, PluginInstallRequest } from "@toonflow/server/desktop";
import { showNativeSplash } from "@toonflow/startup";
import Electrobun, { ApplicationMenu, BrowserWindow, PATHS, Screen, Utils, Updater } from "electrobun/main";
import { parseInstallUrl } from "./protocol";
import saveFile, { selectSaveFile } from "./saveFile";
import createLinuxDebUpdater from "./update/linuxDebUpdater";
import createMacPkgUpdater from "./update/macPkgUpdater";
import createWindowsUpdater, { confirmWindowsUpdateStartup } from "./update/windowsUpdater";
import showWindowsNotification from "./windowsNotification";
import confirmWindowsTrayQuit from "./windowsTrayQuit";
import chooseCloseBehavior from "./closeDialog";
import registerWindowAppearance from "./windowAppearance";
import connectLauncherSplash from "./launcherSplash";
import registerTitleBar from "@toonflow/title-bar/host";
import { getStartupLogPath, startupLog } from "./startupLog";
import { logStartupPage, startupPreload } from "./startupPage";
import createTray, { hasLinuxTrayHost, type CloseBehavior } from "./tray";
import { listenLinuxReopen } from "./linuxReopen";

const execFileAsync = promisify(execFile);
const pendingInstalls: PluginInstallRequest[] = [];
let deliverInstall: ((request: PluginInstallRequest) => void) | undefined;
function openUrl(url: string) {
  const request = parseInstallUrl(url);
  if (deliverInstall) deliverInstall(request);
  else if (!pendingInstalls.some(item => item.type === request.type && item.url === request.url)) {
    if (pendingInstalls.length >= 20) throw new Error(t`待确认的安装请求过多，请稍后重试`);
    pendingInstalls.push(request);
  }
}
// 冷启动的 macOS URL 可能先于窗口就绪到达，先接收再等待页面挂载。
Electrobun.events.on("open-url", event => {
  try { openUrl(event.data.url); }
  catch (error) {
    void Utils.showMessageBox({ type: "error", title: t`安装链接无效`, message: translateMessage(error instanceof Error ? error.message : "无法打开安装链接") });
  }
});

// ACT: 原生运行时准备窗口收到的安装链接，在主进程接管后交回同一安装队列。
const pendingUrlData = process.env.TOONFLOW_PENDING_URLS;
delete process.env.TOONFLOW_PENDING_URLS;
if (process.platform === "darwin" && pendingUrlData) {
  try {
    if (pendingUrlData.length > 65536) throw new Error("待处理安装链接过长");
    const urls: unknown = JSON.parse(pendingUrlData);
    if (!Array.isArray(urls) || urls.length > 20 || urls.some(url => typeof url !== "string")) throw new Error("待处理安装链接格式无效");
    for (const url of urls) openUrl(url);
  } catch (error) {
    console.error("接收首次启动安装链接失败：", error);
  }
}

async function restoreInstallRegistration(installDirectory: string) {
  const uninstaller = resolve(installDirectory, "UninstallNSIS.exe");
  if (process.platform === "win32" && existsSync(uninstaller)) {
    try {
      // SDK 启动和更新会重写卸载入口；安装了 NSIS 时统一交给它处理数据保留选项。
      const { identifier, channel } = await file(resolve(PATHS.RESOURCES_FOLDER, "version.json")).json();
      const registryKey = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${identifier}.${channel}`;
      for (const [name, command] of [["UninstallString", `"${uninstaller}"`], ["QuietUninstallString", `"${uninstaller}" /S`]]) {
        await execFileAsync("reg.exe", ["add", registryKey, "/v", name, "/t", "REG_SZ", "/d", command, "/f"], { windowsHide: true });
      }
      const protocolLauncher = resolve(PATHS.RESOURCES_FOLDER, "app/protocolLauncher.exe");
      if (existsSync(protocolLauncher)) {
        const protocolKey = "HKCU\\Software\\Classes\\toonflow";
        const commandKey = `${protocolKey}\\shell\\open\\command`;
        const command = `"${protocolLauncher}" "%1"`;
        let protocolExists = true;
        try {
          await execFileAsync("reg.exe", ["query", protocolKey], { windowsHide: true });
        } catch (error) {
          if ((error as { code?: number }).code !== 1) throw error;
          protocolExists = false;
        }
        // ACT: 自动更新不经过 NSIS；仅补全缺失协议，已有注册（包括其他安装）保持不动。
        if (!protocolExists) {
          for (const [key, value] of [[protocolKey, "URL:Toonflow Protocol"], [`${protocolKey}\\DefaultIcon`, `"${resolve(PATHS.RESOURCES_FOLDER, "app.ico")}",0`], [commandKey, command]]) {
            await execFileAsync("reg.exe", ["add", key, "/ve", "/t", "REG_SZ", "/d", value, "/f"], { windowsHide: true });
          }
          await execFileAsync("reg.exe", ["add", protocolKey, "/v", "URL Protocol", "/t", "REG_SZ", "/d", "", "/f"], { windowsHide: true });
        }
      }
    } catch (error) {
      console.error("恢复桌面安装注册信息失败：", error);
    }
  }
}

async function showStartupProblem(message: string, allowReload = false) {
  // 更新助手有独立的启动期限，不能用同步原生对话框阻塞它等待的就绪通知。
  if (process.platform === "win32" && process.env.TOONFLOW_UPDATE_TRANSACTION) {
    startupLog("更新验证期间跳过启动提示");
    return;
  }
  const path = getStartupLogPath();
  const buttons = [t`关闭提示`];
  if (allowReload) buttons.push(t`重新加载`);
  if (path) buttons.push(t`显示日志文件`);
  try {
    startupLog("打开启动提示");
    const { response } = await Utils.showMessageBox({
      type: "warning", title: t`Toonflow 启动提示`, message, buttons, defaultId: 0, cancelId: 0,
      detail: path ? t`启动日志保存在 ${path}` : t`无法写入启动日志，请检查本机目录权限和剩余空间。`,
    });
    if (path && response === buttons.length - 1) {
      startupLog("用户选择显示日志文件");
      Utils.showItemInFolder(path);
    } else if (response !== 1) startupLog("用户关闭启动提示");
    return allowReload && response === 1;
  } catch (error) {
    startupLog("显示启动提示失败", error);
  }
}

function getNavigationRules(port?: number) {
  const rules = ["^http://*", "^https://*"];
  if (port !== undefined) rules.push(`http://127.0.0.1:${port}/*`);
  return rules;
}

function createMainWindow(url: string, multiTenant: boolean, hidden: boolean, port?: number) {
  const { workArea } = Screen.getPrimaryDisplay();
  // ACT: 宽高分别限制在屏幕可用区域内，预留标题栏和边距，不固定比例。
  const width = Math.min(1280, workArea.width - 64);
  const height = Math.min(960, workArea.height - 64);
  startupLog(`创建主窗口 ${width}×${height} ${hidden ? "隐藏" : "可见"}`);
  return new BrowserWindow({
    title: "Toonflow",
    url,
    navigationRules: JSON.stringify(getNavigationRules(port)),
    // ACT: Windows SDK 未接管普通新窗口请求，在创建 WebView 弹窗前交给宿主。
    preload: `
      (() => {
        ${multiTenant ? "" : startupPreload}
        // 开发者工具仅通过设置调用宿主 API 打开，屏蔽 WebView 的默认入口。
        window.addEventListener("keydown", event => {
          if (event.key === "F12" || ["KeyI", "KeyJ", "KeyC"].includes(event.code)
            && (event.ctrlKey && event.shiftKey || event.metaKey && event.altKey)) {
            event.preventDefault();
          }
        }, true);
        window.addEventListener("contextmenu", event => event.preventDefault(), true);
        if (${process.platform === "win32" && !multiTenant} && window === window.top) {
          // 当前屏幕的工作区或缩放变化时只通知宿主，实际边界由 Windows 提供。
          const notifyScreenChange = () => window.__electrobunSendToHost({ type: "screenChanged" });
          window.screen.addEventListener("change", notifyScreenChange);
          document.addEventListener("visibilitychange", () => {
            if (!document.hidden) notifyScreenChange();
          });
        }
        function openExternal(url) {
          const target = new URL(url, document.baseURI);
          if (!["http:", "https:"].includes(target.protocol)) return false;
          if (window === window.top && target.origin === window.location.origin) return false;
          window.__electrobunSendToHost({ type: "openExternal", url: target.href });
          return true;
        }
        const openWindow = window.open.bind(window);
        window.open = (url, ...options) => url && openExternal(url) ? null : openWindow(url, ...options);
        function openLink(event) {
          if (event.button !== 0 && event.button !== 1) return;
          const link = event.composedPath().find(element => element instanceof HTMLAnchorElement);
          if (!link?.href || !openExternal(link.href)) return;
          event.preventDefault();
        }
        window.addEventListener("click", openLink, true);
        window.addEventListener("auxclick", openLink, true);
      })();
    `,
    hidden,
    // 页面绘制标题栏：mac 保留内嵌红绿灯，Windows 与 Linux 去掉系统标题栏但保留缩放边框。
    // 多租户主机的页面不带桌面标记、不绘制标题栏，保留系统标题栏。
    titleBarStyle: multiTenant ? "default" : "hiddenInset",
    // ACT: 偏移按 40px 标题栏让红绿灯垂直居中估算，未在真机校准；位置不对时调这里与标题栏左侧留白。
    trafficLightOffset: { x: 6, y: 6 },
    frame: {
      width,
      height,
      x: workArea.x + Math.round((workArea.width - width) / 2),
      y: workArea.y + Math.round((workArea.height - height) / 2),
    },
  });
}

async function start() {
  let splash: Awaited<ReturnType<typeof showNativeSplash>> | undefined;
  let launcher: ReturnType<typeof connectLauncherSplash>;
  let desktopConnection: Awaited<ReturnType<typeof import("./connection").default>> | undefined;
  let isClosing = false;
  let startupTimer: ReturnType<typeof setTimeout> | undefined;
  function closeSplash() {
    const current = splash;
    if (!current) return;
    splash = undefined;
    try {
      current.close();
      startupLog("已关闭启动动画");
    } catch (error) { startupLog("关闭启动动画失败", error); }
  }

  try {
    // Linux 安装目录由包管理器管理，数据使用 XDG 用户目录；Windows/macOS 保留原位置。
    const webRoot = resolve(PATHS.VIEWS_FOLDER, "mainview");
    useFileCatalogs(resolve(webRoot, "locales"));
    const installDirectory = resolve(PATHS.RESOURCES_FOLDER, process.platform === "darwin" ? "../../.." : "../..");
    const dataDirectory = process.env.TOONFLOW_DATA_DIR ?? (process.platform === "linux"
      ? resolve(Utils.paths.appData, "toonflow/data") : resolve(installDirectory, "data"));
    // ACT: 先显示原生动画，再加载服务，避免初始化期间没有反馈。
    // 与服务端共用本次启动快照，多租户启动只使用系统语言与默认动画。
    startupLog("读取启动配置");
    const startup = await readStartup(dataDirectory);
    startupLog(`运行模式 ${startup.mode}`);
    const startupSettings = startup.mode === "multiTenant" ? null : await file(resolve(dataDirectory, "settings.json")).json().catch((error) => {
      if (error.code !== "ENOENT") startupLog("读取启动设置失败，使用默认启动动画", error);
      return null;
    });
    setLocaleFallback(() => normalizeLocale(startupSettings?.settings?.ui?.language)
      ?? detectLocale([Intl.DateTimeFormat().resolvedOptions().locale]));
    if (process.platform === "darwin") {
      // ACT: WKWebView 的 Command 编辑快捷键由原生菜单角色交给当前响应者处理。
      ApplicationMenu.setApplicationMenu([
        { label: "Toonflow", submenu: [
          { role: "about" },
          { type: "separator" },
          { role: "hide" },
          { role: "hideOthers" },
          { role: "showAll" },
          { type: "separator" },
          { role: "quit" },
        ] },
        { label: t`编辑`, submenu: [
          { role: "undo", label: t`撤销` },
          { role: "redo", label: t`重做` },
          { type: "separator" },
          { role: "cut", label: t`剪切` },
          { role: "copy", label: t`复制` },
          { role: "paste", label: t`粘贴` },
          { role: "selectAll", label: t`全选` },
        ] },
      ]);
    }
    try {
      if (process.platform === "darwin" || process.platform === "win32" && process.arch === "x64") {
        const cancel = () => {
          isClosing = true;
          clearTimeout(startupTimer);
          startupLog("用户关闭启动动画");
          splash = undefined;
          Utils.quit();
        };
        if (process.platform === "win32") launcher = connectLauncherSplash(cancel);
        // 启动器与桌面入口之间配置可能被另一个实例更新，以本次正式读取的快照为准。
        if (startupSettings?.settings?.ui?.startupAnimation === false || startup.mode === "multiTenant" && launcher) {
          launcher?.close();
          launcher = undefined;
        }
        if (!isClosing && startupSettings?.settings?.ui?.startupAnimation !== false) {
          if (!launcher) startupLog("创建原生启动动画");
          splash = launcher ?? await showNativeSplash(resolve(PATHS.VIEWS_FOLDER, "../startup"),
            resolve(PATHS.RESOURCES_FOLDER, "app.ico"), cancel, error => startupLog("原生启动动画失败", error));
        }
      }
    } catch (error) {
      startupLog("原生启动画面创建失败", error);
    }
    if (isClosing) {
      closeSplash();
      return;
    }
    // 服务初始化与页面握手分别限时。超时只解除遮挡，不能取消迁移、伪造就绪或投递安装请求。
    const timeoutMs = 30000;
    startupTimer = setTimeout(() => {
      if (isClosing) return;
      startupLog("桌面服务启动超过 30 秒，继续等待");
      closeSplash();
      if (startup.mode !== "multiTenant") void showStartupProblem(t`桌面服务仍在启动。关闭提示后将继续等待，请勿重复启动。`);
    }, timeoutMs);
    startupLog("加载桌面服务");
    setRuntimeHost("desktop");
    const { createApp } = await import("@toonflow/server/app");
    const { closeBrowsers } = await import("@toonflow/server/browser");
    const { hash, version, identifier, channel } = await file(resolve(PATHS.RESOURCES_FOLDER, "version.json")).json();
    if (typeof hash !== "string" || !hash) throw new Error(t`应用构建标识缺失，无法同步内置插件`);
    if (isClosing) return;
    const customWindowsFrame = process.platform === "win32" && startup.mode === "standalone";
    let earlyWindow: ReturnType<typeof createMainWindow> | undefined;
    const viewReady = Promise.withResolvers<void>();
    function onViewReady() {
      viewReady.resolve();
    }
    let needsReveal = false;
    function cancelStartup() {
      isClosing = true;
      clearTimeout(startupTimer);
      closeSplash();
      viewReady.resolve();
      Utils.quit();
    }
    function prepareWindow() {
      if (isClosing) return;
      // WebView2 与内置工具同时初始化时偶发数秒停顿。等工具就绪后再与其余插件和路由并行。
      needsReveal = Boolean(splash);
      earlyWindow = createMainWindow("about:blank", false, needsReveal);
      earlyWindow.webview.on("did-navigate", onViewReady);
      earlyWindow.webview.on("dom-ready", onViewReady);
      earlyWindow.on("close", cancelStartup);
      if (!needsReveal) startupLog("已显示主窗口");
    }
    startupLog(`初始化应用 ${version} ${channel} 构建 ${hash}`);
    const app = await createApp({
      webRoot,
      appVersion: typeof version === "string" ? version : "",
      dataDirectory,
      startup,
      toolsRoot: resolve(PATHS.VIEWS_FOLDER, "../tools"),
      nodesRoot: resolve(PATHS.VIEWS_FOLDER, "../nodes"),
      extRoot: resolve(PATHS.VIEWS_FOLDER, "../ext"),
      panelRoot: resolve(PATHS.VIEWS_FOLDER, "../panel"),
      skillsRoot: resolve(PATHS.VIEWS_FOLDER, "../skills"),
      // ACT: 暂不安装内置团队，随团队打包一同恢复。
      // agentsRoot: resolve(PATHS.VIEWS_FOLDER, "../agents"),
      pluginRevision: hash,
      onToolsReady: customWindowsFrame ? prepareWindow : undefined,
    });
    if (isClosing) return;
    startupLog("准备桌面连接");
    const { default: createDesktopConnection } = await import("./connection");
    const connection = desktopConnection = await createDesktopConnection(app, dataDirectory, resolve(PATHS.VIEWS_FOLDER, "../mcp/stdio.js"), (port, remote) => {
      deliverInstall = undefined;
      saveRuntime(port);
      mainWindow.webview.setNavigationRules(getNavigationRules(port));
      mainWindow.webview.loadURL(getMainWindowUrl(port, remote));
    }, error => {
      console.error("设备连接切换失败：", error);
      void Utils.showMessageBox({ type: "error", title: t`设备连接失败`, message: error instanceof Error ? error.message : String(error) });
    });
    clearTimeout(startupTimer);
    if (isClosing) { await connection.close(); return; }
    startupLog(`桌面服务：http://127.0.0.1:${connection.port} ${connection.remote ? "远程连接" : "本机服务"}`);

    let frame: ReturnType<NonNullable<typeof launcher>["embed"]>;
    const mainWindow = earlyWindow ?? createMainWindow(getMainWindowUrl(connection.port, connection.remote), connection.multiTenant, Boolean(splash), connection.port);
    if (earlyWindow) {
      // 原生外框已就绪时，WebView2 可先接收待导航地址，无需等待空白页回报。
      if (!launcher) {
        const timer = setTimeout(() => {
          startupLog("WebView 预热未回报，继续加载首页");
          viewReady.resolve();
        }, 1500);
        await viewReady.promise;
        clearTimeout(timer);
        startupLog("WebView 预热结束");
      }
      if (isClosing) { await connection.close(); return; }
      Electrobun.events.off(`close-${mainWindow.id}`, cancelStartup);
      Electrobun.events.off(`did-navigate-${mainWindow.webview.id}`, onViewReady);
      Electrobun.events.off(`dom-ready-${mainWindow.webview.id}`, onViewReady);
    } else needsReveal = Boolean(splash);
    frame = launcher && splash ? launcher.embed(mainWindow) : undefined;
    if (isClosing) { await connection.close(); return; }
    if (launcher && splash && !frame) {
      startupLog("原生窗口无法嵌入主视图，使用 SDK 窗口");
      closeSplash();
    }
    let firstDisplay: boolean | undefined;
    let waitingForPage = false;
    let errorPage = false;
    let acceptLogsUntil = 0;
    let pageMessages = 0;
    let entryStarted = false;
    let fallbackShown = false;
    function revealWindow() {
      if (isClosing) return false;
      if (!needsReveal) return true;
      try {
        if (frame) {
          if (!frame.present()) return false;
        } else mainWindow.show();
        needsReveal = false;
        startupLog("已显示主窗口");
      } catch (error) {
        closeSplash();
        firstDisplay = false;
        startupLog("显示主窗口失败", error);
        void showStartupProblem(t`主窗口无法显示，请查看启动日志后重新打开 Toonflow。`);
        return false;
      }
      closeSplash();
      return true;
    }
    function waitForPage() {
      clearTimeout(startupTimer);
      waitingForPage = true;
      errorPage = false;
      pageMessages = 0;
      entryStarted = false;
      fallbackShown = false;
      startupLog("等待页面就绪");
      startupTimer = setTimeout(() => showFallback(false), timeoutMs);
    }
    function showFallback(failed: boolean) {
      if (isClosing || !waitingForPage || fallbackShown) return;
      fallbackShown = true;
      clearTimeout(startupTimer);
      startupLog(failed ? "页面入口异常，提前显示主窗口" : "等待页面就绪超过 30 秒");
      if (!revealWindow()) return;
      // 隐藏的 WebView 可能在显示后恢复。留出恢复时间，再决定是否需要原生提示。
      startupTimer = setTimeout(async () => {
        if (isClosing || !waitingForPage) return;
        const reload = await showStartupProblem(failed
          ? t`页面启动失败。请查看启动日志，或重新加载页面。`
          : t`页面尚未就绪。可以关闭提示继续等待，也可以重新加载页面。`, true);
        if (!reload || isClosing || !waitingForPage) return;
        startupLog("用户重新加载启动页面");
        waitForPage();
        try { mainWindow.webview.loadURL(getMainWindowUrl(connection.port, connection.remote)); }
        catch (error) {
          startupLog("重新加载启动页面失败", error);
          showFallback(true);
        }
      }, 3000);
    }
    if (!connection.multiTenant && !earlyWindow) waitForPage();
    mainWindow.webview.on("dom-ready", () => {
      if (waitingForPage && !isClosing) startupLog("WebView 已触发 load 事件");
    });
    const appearance = registerWindowAppearance(mainWindow, frame?.handle);
    const handleTitleBarMessage = registerTitleBar(frame ?? mainWindow);
    let tray: ReturnType<typeof createTray>;
    let linuxReopen: Awaited<ReturnType<typeof listenLinuxReopen>> | undefined;
    function showMainWindow() {
      if (isClosing || splash) return;
      if (frame) return frame.show();
      if (mainWindow.isMinimized()) mainWindow.unminimize();
      mainWindow.show();
      mainWindow.activate();
    }
    function hideMainWindow() {
      if (!isClosing && !splash && tray?.visible) (frame ?? mainWindow).hide();
    }
    function getCloseBehavior() {
      const value: unknown = app.locals.getDesktopCloseBehavior();
      return value === "quit" || value === "tray" ? value : "ask";
    }
    function setCloseBehavior(value: CloseBehavior) {
      try {
        app.locals.setDesktopCloseBehavior(value);
        return true;
      } catch (error) {
        console.error("修改关闭行为失败：", error);
        void Utils.showMessageBox({ type: "error", title: t`关闭主窗口时`, message: t`关闭行为保存失败，请稍后重试` });
        return false;
      }
    }
    async function canHideToTray() {
      return tray?.visible && (process.platform !== "linux" || await hasLinuxTrayHost());
    }
    function releaseTray() {
      if (process.platform === "darwin") Electrobun.events.off("reopen", showMainWindow);
      linuxReopen?.close();
      linuxReopen = undefined;
      const current = tray;
      tray = undefined;
      try { current?.remove(); }
      catch (error) { console.error("移除系统托盘失败：", error); }
    }
    if (process.platform === "darwin") Electrobun.events.on("reopen", showMainWindow);
    const quitApproval = new AsyncLocalStorage<boolean>();
    // 原生退出不一定派发窗口 close。更新助手也会先申请退出许可，等交接成功才真正退出。
    function quitAfterApproval(approval: Utils.QuitApproval, code = 0) {
      // 先隐藏承载主视图的原生窗口，避免 SDK 销毁子窗口时露出最后一帧启动画面。
      frame?.hide();
      releaseTray();
      try { Utils.quitAfterApproval(approval, code); }
      catch (error) {
        showMainWindow();
        throw error;
      }
    }
    function quitConfirmed(code = 0) {
      const approval = quitApproval.run(true, Utils.requestQuitApproval);
      if (approval) quitAfterApproval(approval, code);
    }
    let isConfirmingQuit = false;
    type QuitSource = "window" | "tray" | "app";
    async function confirmExit(source: QuitSource, message = t`退出后，正在运行的任务将被中断。确定要退出吗？`) {
      const title = t`退出 Toonflow`;
      const cancel = t`取消`;
      const quit = t`退出`;
      if (source === "tray" && process.platform === "win32") {
        try { return confirmWindowsTrayQuit(title, message, cancel, quit); }
        catch (error) { console.error("托盘退出确认框无法居中，改用系统提示：", error); }
      }
      const { response } = await Utils.showMessageBox({
        type: "warning", title, message, buttons: [cancel, quit], defaultId: 0, cancelId: 0,
      });
      return response === 1;
    }
    async function confirmQuit(source: QuitSource = "app") {
      if (isClosing) return true;
      if (isConfirmingQuit) return false;
      isConfirmingQuit = true;
      try {
        if (source !== "window" || splash) return await confirmExit(source);
        const behavior = getCloseBehavior();
        if (behavior === "quit") return true;
        const unavailable = t`系统托盘不可用，无法隐藏主窗口。退出将中断正在运行的任务，确定要退出吗？`;
        if (!await canHideToTray()) return await confirmExit(source, unavailable);
        if (behavior === "ask") {
          const choice = await chooseCloseBehavior(mainWindow, appearance);
          if (!choice || isClosing) return false;
          // 选择期间 Linux 的托盘面板可能已退出，不能隐藏一个无法再唤回的窗口。
          if (choice.action === "tray" && !await canHideToTray()) return await confirmExit(source, unavailable);
          if (choice.remember && !setCloseBehavior(choice.action)) return false;
          if (choice.action === "quit") return true;
        }
        hideMainWindow();
        return false;
      } finally {
        isConfirmingQuit = false;
      }
    }
    function requestQuit(source: QuitSource, event?: { response?: { allow: boolean } }) {
      if (isClosing || quitApproval.getStore()) return;
      if (event) event.response = { allow: false };
      void confirmQuit(source).then(confirmed => {
        if (confirmed) quitConfirmed();
      }).catch(error => console.error("退出确认失败：", error));
    }
    Electrobun.events.on(`will-close-${mainWindow.id}`, event => requestQuit("window", event));
    Electrobun.events.on("before-quit", event => requestQuit("app", event));
    let isControlHeld = () => false;
    let scheduleWindowAlignment: (() => void) | undefined;
    let navigationTimer: ReturnType<typeof setTimeout> | undefined;
    function openLink(detail: unknown) {
      if (isClosing) return;
      const url = typeof detail === "string" ? detail : detail && typeof detail === "object" && "url" in detail ? detail.url : undefined;
      if (typeof url !== "string" || !URL.canParse(url)) return;
      const target = new URL(url);
      if (target.protocol !== "http:" && target.protocol !== "https:") return;
      const current = new URL(mainWindow.webview.url!);
      if (process.platform === "win32" && target.origin === current.origin && target.pathname === current.pathname && target.search === current.search) {
        // ACT: SDK 把 Ctrl 刷新误判为新窗口；松开后恢复内部导航，避免再次触发误判。
        clearTimeout(navigationTimer);
        const navigate = () => {
          if (isClosing) return;
          if (isControlHeld()) { navigationTimer = setTimeout(navigate, 50); return; }
          navigationTimer = undefined;
          mainWindow.webview.loadURL(target.href);
        };
        navigate();
        return;
      }
      if (!Utils.openExternal(target.href)) {
        void Utils.showMessageBox({ type: "error", title: t`打开链接失败`, message: t`请检查默认浏览器设置后重试。` });
      }
    }
    // SDK 的全局事件不带 WebView ID，使用事件名后缀限定主窗口。
    Electrobun.events.on(`new-window-open-${mainWindow.webview.id}`, (event: { data: { detail: unknown } }) => openLink(event.data.detail));
    Electrobun.events.on(`host-message-${mainWindow.webview.id}`, (event: { data: { detail: unknown } }) => {
      const detail = event.data.detail;
      if (!detail || typeof detail !== "object" || !("type" in detail)) return;
      if (detail.type === "startup") {
        // SDK 异步转发消息，失败原因可能稍晚于 HTTP 就绪通知到达。
        if (isClosing || connection.multiTenant || (!waitingForPage && performance.now() > acceptLogsUntil) || pageMessages++ >= 32) return;
        const stage = logStartupPage(detail, connection.remote);
        if (stage === "entry") entryStarted = true;
        const entryFailed = !entryStarted && (stage === "script" || stage === "exception" || stage === "rejection");
        if (entryFailed || stage === "failed" || stage === "errorPageFailed") showFallback(true);
        return;
      }
      if (detail.type === "frameDrag" && frame && !splash && "resizeTop" in detail && typeof detail.resizeTop === "boolean") {
        frame.drag(detail.resizeTop);
      }
      if (!connection.multiTenant && handleTitleBarMessage(detail)) return;
      if (detail.type === "screenChanged") scheduleWindowAlignment?.();
      if (detail.type === "openExternal") openLink(detail);
    });
    // 页面重载时监听器随旧页面销毁，安装请求等新页面 ready 后再投递。
    Electrobun.events.on(`will-navigate-${mainWindow.webview.id}`, (event: { data: { detail: unknown } }) => {
      let detail = event.data.detail;
      if (typeof detail === "string") {
        try { detail = JSON.parse(detail); }
        catch { /* 兼容直接携带 URL 的导航通知。 */ }
      }
      if (detail && typeof detail === "object" && "allowed" in detail && detail.allowed === false) {
        openLink(detail);
        return;
      }
      deliverInstall = undefined;
      if (errorPage && !isClosing) waitForPage();
    });
    function finishStartup() {
      if (!revealWindow()) return false;
      // ACT: 安装器已完成注册；更新后的修复仅首次展示时执行，不阻塞主窗口。
      void restoreInstallRegistration(installDirectory);
      return true;
    }
    const lifecycle = {
      requestQuitApproval: Utils.requestQuitApproval,
      cancelQuitApproval: Utils.cancelQuitApproval,
      quitAfterApproval,
    };
    const usesSystemInstaller = process.platform === "darwin";
    const updater = usesSystemInstaller ? createMacPkgUpdater(PATHS.RESOURCES_FOLDER)
      : process.platform === "win32" ? createWindowsUpdater(PATHS.RESOURCES_FOLDER, lifecycle, connection.multiTenant)
      : process.platform === "linux" && process.env.TOONFLOW_INSTALL_METHOD === "deb"
        ? createLinuxDebUpdater(PATHS.RESOURCES_FOLDER, dataDirectory, lifecycle) : Updater;
    app.locals.desktop = {
      openUrl,
      async showNotification(options) {
        if (process.platform === "win32") {
          await showWindowsNotification(`${identifier}.${channel}`, resolve(PATHS.RESOURCES_FOLDER, "app.ico"), options);
        } else if (process.platform === "darwin") {
          // ACT: 运行时 bun 在 .app 外，SDK 原生通知会因 UNUserNotificationCenter 断言导致进程崩溃；改用 osascript，通知来源显示为脚本编辑器。
          const sound = options.silent ? "" : " sound name \"default\"";
          await execFileAsync("/usr/bin/osascript", [
            "-e", "on run argv",
            "-e", `display notification (item 2 of argv) with title (item 1 of argv)${sound}`,
            "-e", "end run",
            options.title,
            options.body ?? "",
          ], { timeout: 15000 });
        } else {
          Utils.showNotification(options);
        }
      },
      showItemInFolder: Utils.showItemInFolder,
      openPath: Utils.openPath,
      readClipboardText: Utils.clipboardReadText,
      readClipboardImage: Utils.clipboardReadImage,
      writeClipboardImage: Utils.clipboardWriteImage,
      writeClipboardText: Utils.clipboardWriteText,
      selectSaveFile,
      saveFile,
      async selectProviderFile() {
        if (process.platform === "darwin") return selectMacProviderFile();
        const [path] = await Utils.openFileDialog({ startingFolder: homedir(), allowedFileTypes: "ts", canChooseFiles: true, canChooseDirectory: false, allowsMultipleSelection: false });
        return path ?? null;
      },
      async selectDirectory() {
        if (process.platform === "darwin") return selectMacDirectory("home");
        const [path] = await Utils.openFileDialog({ startingFolder: homedir(), canChooseFiles: false, canChooseDirectory: true, allowsMultipleSelection: false });
        return path ?? null;
      },
      async ready(failed = false) {
        if (isClosing) return;
        if (waitingForPage || !firstDisplay) {
          waitingForPage = false;
          acceptLogsUntil = performance.now() + 3000;
          clearTimeout(startupTimer);
          startupLog(connection.multiTenant ? "多租户服务已就绪" : failed ? "收到页面启动失败通知" : "收到页面就绪通知");
        }
        firstDisplay ??= finishStartup();
        if (!firstDisplay || isClosing) return;
        errorPage = failed;
        if (failed && !connection.remote) {
          if (process.platform === "win32") confirmWindowsUpdateStartup(PATHS.RESOURCES_FOLDER, true);
          deliverInstall = undefined;
          return;
        }
        if (connection.remote || connection.multiTenant) {
          // 远端离线不代表本机更新启动失败；安装协议等回到独立运行后再投递。多租户主机的窗口只是网址页面，同样不接收安装协议。
          deliverInstall = undefined;
          if (process.platform === "win32") confirmWindowsUpdateStartup(PATHS.RESOURCES_FOLDER);
          return;
        }
        deliverInstall = request => {
          showMainWindow();
          mainWindow.webview.executeJavascript(`window.dispatchEvent(new CustomEvent("toonflow:install-plugin", { detail: ${JSON.stringify(request)} }));`);
        };
        while (pendingInstalls.length) {
          deliverInstall(pendingInstalls[0]!);
          pendingInstalls.shift();
        }
        if (process.platform === "win32") confirmWindowsUpdateStartup(PATHS.RESOURCES_FOLDER);
      },
      openDevTools() { mainWindow.webview.openDevTools(); },
      async relaunch() {
        // Windows 由外层 startupLauncher 见到这个退出码后重新启动（两边的值须一致）；macOS、Linux 先留一个后台进程，等本次退出后再打开应用。
        const relaunchExitCode = 99;
        if (process.platform !== "win32") {
          const child = process.platform === "darwin"
            // 等 .app 的主进程（SDK launcher）退出后再 open，否则系统只会激活还没退出的旧窗口；两分钟还没退出就放弃。
            ? spawn("/bin/sh", ["-c", 'i=0; while kill -0 "$1" 2>/dev/null; do [ $i -ge 600 ] && exit 1; i=$((i+1)); sleep 0.2; done; exec /usr/bin/open "$2"',
              "toonflow", String(process.ppid), resolve(PATHS.RESOURCES_FOLDER, "../..")], { detached: true, stdio: "ignore" })
            // 等单实例锁释放后经启动器重新打开，与 DEB 更新后的重启相同。
            : spawn("/bin/sh", ["-c", 'flock -w 90 "$1" true && exec "$2" "$3"',
              "toonflow", resolve(dataDirectory, "desktopInstance.lock"), process.execPath, resolve(PATHS.RESOURCES_FOLDER, "app/linuxLauncher.js")], { detached: true, stdio: "ignore" });
          await once(child, "spawn");
          child.unref();
        }
        // 页面已确认过，不再弹退出确认；稍后退出，先把响应发回页面。
        setTimeout(() => quitConfirmed(process.platform === "win32" ? relaunchExitCode : 0), 100);
      },
      updater: {
        ...updater,
        usesSystemInstaller,
        applyUpdate: async () => {
          if (usesSystemInstaller) return updater.applyUpdate();
          // 多租户由管理员在后台确认全站重启，主机前可能无人值守。
          if (!connection.multiTenant && !await confirmQuit()) throw new Error(t`更新重启已取消`);
          // ACT: 只批准这次更新调用链中的退出；普通关闭仍需确认，更新失败后不会留下全局放行状态。
          await quitApproval.run(true, () => updater.applyUpdate());
        },
      },
    } satisfies DesktopRuntime;
    // 多租户主机的页面不带桌面标记，不会回报就绪；服务已监听即结束启动动画并显示窗口。
    if (connection.multiTenant) void app.locals.desktop.ready();
    if (process.platform === "win32") {
      // ACT: Electrobun 2.0.5 的主窗口未加载应用图标，复用构建产物中的应用 ICO。
      const user32 = dlopen("user32.dll", {
        LoadImageW: { args: ["ptr", "ptr", "u32", "i32", "i32", "u32"], returns: "ptr" },
        SendMessageW: { args: ["ptr", "u32", "u64", "ptr"], returns: "ptr" },
        GetDpiForWindow: { args: ["ptr"], returns: "u32" },
        GetSystemMetricsForDpi: { args: ["i32", "u32"], returns: "i32" },
        DestroyIcon: { args: ["ptr"], returns: "i32" },
        GetAsyncKeyState: { args: ["i32"], returns: "i16" },
        GetWindowLongW: { args: ["ptr", "i32"], returns: "i32" },
        SetWindowLongW: { args: ["ptr", "i32", "i32"], returns: "i32" },
        SetWindowPos: { args: ["ptr", "ptr", "i32", "i32", "i32", "i32", "u32"], returns: "i32" },
        GetWindowInfo: { args: ["ptr", "ptr"], returns: "i32" },
        MonitorFromRect: { args: ["ptr", "u32"], returns: "ptr" },
        GetMonitorInfoW: { args: ["ptr", "ptr"], returns: "i32" },
      });
      const native = user32.symbols;
      isControlHeld = () => Boolean(native.GetAsyncKeyState(0x11) & 0x8000);
      const window = mainWindow.ptr;
      let alignmentTimer: ReturnType<typeof setTimeout> | undefined;
      if (customWindowsFrame && !frame) {
        // SWP_FRAMECHANGED 让 SDK 重新计算自绘标题栏的客户区，保留位置、大小、层级和焦点。
        function refreshFrame() {
          const refreshed = native.SetWindowPos(window, null, 0, 0, 0, 0, 0x37);
          if (!refreshed) console.warn("刷新窗口边框失败");
          return refreshed;
        }
        // ACT: 补齐 Electrobun 2.0.7 缺少的 WS_SYSMENU、WS_MINIMIZEBOX、WS_MAXIMIZEBOX，升级到 2.0.8 后移除样式补丁。
        const style = native.GetWindowLongW(window, -16);
        const frameStyle = style | 0xb0000;
        if (style && style !== frameStyle) {
          if (native.SetWindowLongW(window, -16, frameStyle)) refreshFrame();
          else console.warn("设置窗口边框样式失败");
        }

        const alignmentDelay = 80;
        const frameCheckInterval = 1000;
        const autoHideInset = 2;
        let refreshedBounds = "";
        // WINDOWINFO 的 rcWindow、rcClient 和 MONITORINFO 的 rcWork 均为虚拟桌面坐标。
        const windowInfo = new Int32Array(15);
        windowInfo[0] = windowInfo.byteLength;
        const outerFrame = windowInfo.subarray(1, 5);
        const monitorInfo = new Int32Array(10);
        monitorInfo[0] = monitorInfo.byteLength;
        const currentBounds = () => `${windowInfo.subarray(1, 9)}/${monitorInfo.subarray(5, 9)}`;
        function alignMaximizedWindow(settled = true) {
          if (isClosing || !mainWindow.isMaximized() || mainWindow.isMinimized() || !mainWindow.isVisible() || mainWindow.isFullScreen()) {
            refreshedBounds = "";
            return;
          }
          // 只改外框而客户区不变时 Windows 不发 move/resize。仅在可见的最大化窗口低频复核。
          if (settled) alignmentTimer = setTimeout(alignMaximizedWindow, frameCheckInterval);
          if (!native.GetWindowInfo(window, ptr(windowInfo))) return;
          const [, left, top, right, bottom, clientLeft, clientTop, clientRight, clientBottom] = windowInfo;
          // 恢复动画开始时最大化标记可能已生效，但窗口仍停在最小化位置。
          if (clientRight <= clientLeft) return;
          // 上下排列时顶部可能越过一整屏。优先相信贴底的最后一行，底边也错位时再用外框选屏。
          const lastRow = new Int32Array([clientLeft, clientBottom - 1, clientRight, clientBottom]);
          const bottomMonitor = native.MonitorFromRect(ptr(lastRow), 0);
          if (!bottomMonitor || !native.GetMonitorInfoW(bottomMonitor, ptr(monitorInfo)) || clientBottom !== monitorInfo[8]) {
            const nearest = native.MonitorFromRect(ptr(outerFrame), 2);
            if (!nearest || !native.GetMonitorInfoW(nearest, ptr(monitorInfo))) return;
          }
          const [, , , , , workLeft, workTop, workRight, workBottom] = monitorInfo;
          // 跨 DPI 后 WINDOWINFO 的边框字段可能仍是旧屏的值，从当前外框与客户区量取。
          const borderX = clientLeft - left;
          const borderY = clientBottom > clientTop ? bottom - clientBottom : borderX;
          const frameTop = workTop - borderY;
          // 保留系统给自动隐藏任务栏的微小间隙。动画期间先处理黑边，位置稳定后才调整外框。
          const adjustFrame = settled && Math.max(
            Math.abs(clientLeft - workLeft), Math.abs(top - frameTop),
            Math.abs(clientRight - workRight), Math.abs(clientBottom - workBottom),
          ) > autoHideInset;
          if (!adjustFrame && clientTop === workTop) {
            refreshedBounds = "";
            return;
          }
          if (refreshedBounds && currentBounds() === refreshedBounds) return;
          if (adjustFrame) {
            const width = workRight - workLeft + borderX + (right - clientRight);
            const height = workBottom - workTop + 2 * borderY;
            if (!native.SetWindowPos(window, null, workLeft - borderX, frameTop, width, height, 0x14)) {
              console.warn("恢复最大化窗口边界失败");
              return;
            }
          }
          // 窗口就位后让 SDK 按当前屏重算客户区，不切换窗口状态。
          if (!refreshFrame()) return;
          // 仅忽略刷新后边界未变的移动和尺寸事件，不能用冷却时间跳过下一次跨屏或恢复。
          if (settled && native.GetWindowInfo(window, ptr(windowInfo))) refreshedBounds = currentBounds();
        }
        // 跨屏时位置、尺寸和显示器事件会接连到达，等最后一次变化稳定后再检查。
        function queueAlignment() {
          if (isClosing) return;
          clearTimeout(alignmentTimer);
          alignmentTimer = setTimeout(alignMaximizedWindow, alignmentDelay);
        }
        scheduleWindowAlignment = () => {
          // 从任务栏恢复时尽早纠正，动画和 DPI 切换结束后再按最终位置复核。
          refreshedBounds = "";
          alignMaximizedWindow(false);
          queueAlignment();
        };
        mainWindow.on("move", queueAlignment);
        mainWindow.on("resize", queueAlignment);
        mainWindow.on("focus", scheduleWindowAlignment);
        alignMaximizedWindow();
      }
      const dpi = native.GetDpiForWindow(window);
      const iconPath = Buffer.from(`${resolve(PATHS.RESOURCES_FOLDER, "app.ico")}\0`, "utf16le");
      // ICON_SMALL / ICON_BIG，各自使用当前窗口 DPI 对应的系统尺寸。
      const icons = [49, 11].map((metric) => native.LoadImageW(
        null, ptr(iconPath), 1, native.GetSystemMetricsForDpi(metric, dpi), native.GetSystemMetricsForDpi(metric + 1, dpi), 0x10,
      ));
      const closeIcons = () => {
        clearTimeout(navigationTimer);
        clearTimeout(alignmentTimer);
        for (const icon of icons) if (icon) native.DestroyIcon(icon);
        user32.close();
      };
      if (icons.some((icon) => !icon)) {
        closeIcons();
        throw new Error(t`无法加载主窗口图标`);
      }
      icons.forEach((icon, type) => native.SendMessageW(window, 0x80, type, icon));
      mainWindow.on("close", closeIcons);
    }
    mainWindow.on("close", () => {
      isClosing = true;
      clearTimeout(startupTimer);
      releaseTray();
      void connection.close().catch(error => console.error("设备连接关闭失败：", error));
      void closeBrowsers().catch(error => console.error("浏览器关闭失败：", error));
      deliverInstall = undefined;
      pendingInstalls.length = 0;
      closeSplash();
    });
    function saveRuntime(port: number) {
      if (process.platform === "win32" || process.platform === "linux") {
        // ACT: 切换连接也更新端口；启动器通过 PID 忽略已退出进程留下的记录。
        writeAtomicSync(resolve(process.platform === "linux" ? dataDirectory : PATHS.RESOURCES_FOLDER, "desktopRuntime.json"), JSON.stringify({ pid: process.pid, port }));
      }
    }
    try {
      if (process.platform === "linux") {
        linuxReopen = await listenLinuxReopen(dataDirectory, showMainWindow);
        if (isClosing) { releaseTray(); return; }
        linuxReopen.on("error", error => {
          console.error("窗口唤醒通道异常：", error);
          showMainWindow();
          releaseTray();
        });
      }
      tray = createTray({
        show: showMainWindow, hide: hideMainWindow,
        quit: process.platform === "win32" ? () => requestQuit("tray") : Utils.quit,
        getCloseBehavior, setCloseBehavior, watchTraySettings: app.locals.watchDesktopTraySettings,
      });
    } catch (error) {
      console.error("系统托盘不可用，保留退出确认：", error);
    }
    saveRuntime(connection.port);
    if (earlyWindow) {
      // 只在本地服务及桌面接口均已注册后导航，远程连接也必须经过真实网关。
      mainWindow.webview.setNavigationRules(getNavigationRules(connection.port));
      waitForPage();
      mainWindow.webview.loadURL(getMainWindowUrl(connection.port, connection.remote));
      if (!splash && needsReveal) revealWindow();
    }
    function getMainWindowUrl(port: number, remote: boolean) {
      // 主机直接打开后台登录地址，仍需管理员登录，不带桌面标记或原生特权。
      if (connection.multiTenant) return `http://127.0.0.1:${port}${app.locals.multiTenant.adminPath}`;
      return `http://127.0.0.1:${port}/?desktop=1${frame ? "&nativeFrame=1" : ""}${remote ? "&remote=1" : ""}`;
    }
  } catch (error) {
    isClosing = true;
    clearTimeout(startupTimer);
    closeSplash();
    startupLog("桌面启动失败", error);
    // Windows 安装版有启动器负责提示或更新回滚。
    if (!process.env.TOONFLOW_STARTUP_PID) await showStartupProblem(t`桌面启动失败，请查看启动日志后重新打开 Toonflow。`);
    if (process.platform === "win32") {
      try { confirmWindowsUpdateStartup(PATHS.RESOURCES_FOLDER, true); }
      catch (resultError) { console.error("更新启动结果写入失败：", resultError); }
    }
    await desktopConnection?.close().catch(error => startupLog("设备连接关闭失败", error));
    Utils.quit(1);
  }
}

void start();
