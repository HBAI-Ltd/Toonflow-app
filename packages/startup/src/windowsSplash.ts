import { dlopen, ptr, toArrayBuffer, type Pointer } from "bun:ffi";
import { createSplashPlayer } from "./splashPlayer";

// 屏幕像素为 BGRA。平均相对亮度高于 0.18 时黑色对比度更高（按 WCAG 对比度公式，黑白两色对比度在此相等）。
function isLightBackground(pixels: Uint8Array) {
  const linear = Array.from({ length: 256 }, (_, value) => value <= 10 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4);
  let total = 0;
  for (let index = 0; index < pixels.length; index += 4) total += 0.0722 * linear[pixels[index]!]! + 0.7152 * linear[pixels[index + 1]!]! + 0.2126 * linear[pixels[index + 2]!]!;
  return total / (pixels.length / 4) > 0.18;
}

export function showWindowsSplash(assetDir: string, iconPath: string, onClose: () => void) {
  const user32 = dlopen("user32.dll", {
    CreateWindowExW: { args: ["u32", "ptr", "ptr", "u32", "i32", "i32", "i32", "i32", "u64", "u64", "u64", "ptr"], returns: "u64" },
    GetDpiForWindow: { args: ["u64"], returns: "u32" },
    GetSystemMetrics: { args: ["i32"], returns: "i32" },
    SetWindowPos: { args: ["u64", "u64", "i32", "i32", "i32", "i32", "u32"], returns: "i32" },
    UpdateLayeredWindow: { args: ["u64", "u64", "ptr", "ptr", "u64", "ptr", "u32", "ptr", "u32"], returns: "i32" },
    PeekMessageW: { args: ["ptr", "u64", "u32", "u32", "u32"], returns: "i32" },
    TranslateMessage: { args: ["ptr"], returns: "i32" },
    DispatchMessageW: { args: ["ptr"], returns: "i64" },
    SetWindowLongPtrW: { args: ["u64", "i32", "ptr"], returns: "ptr" },
    SetCapture: { args: ["u64"], returns: "u64" },
    GetCapture: { args: [], returns: "u64" },
    ReleaseCapture: { args: [], returns: "i32" },
    GetDC: { args: ["u64"], returns: "u64" },
    ReleaseDC: { args: ["u64", "u64"], returns: "i32" },
    LoadImageW: { args: ["ptr", "ptr", "u32", "i32", "i32", "u32"], returns: "ptr" },
    GetSystemMetricsForDpi: { args: ["i32", "u32"], returns: "i32" },
    SendMessageW: { args: ["u64", "u32", "u64", "ptr"], returns: "i64" },
    DestroyIcon: { args: ["ptr"], returns: "i32" },
    IsWindow: { args: ["u64"], returns: "i32" },
    DestroyWindow: { args: ["u64"], returns: "i32" },
  });
  const gdi32 = dlopen("gdi32.dll", {
    CreateCompatibleDC: { args: ["u64"], returns: "u64" },
    CreateDIBSection: { args: ["u64", "ptr", "u32", "ptr", "u64", "u32"], returns: "u64" },
    SelectObject: { args: ["u64", "u64"], returns: "u64" },
    DeleteObject: { args: ["u64"], returns: "i32" },
    DeleteDC: { args: ["u64"], returns: "i32" },
    BitBlt: { args: ["u64", "i32", "i32", "i32", "i32", "u64", "i32", "i32", "u32"], returns: "i32" },
  });
  const native = user32.symbols;
  const dialogClass = Buffer.from("#32770\0", "utf16le");
  const windowTitle = Buffer.from("Toonflow 启动中\0", "utf16le");
  // ACT: 固定主显示器上的 Windows x64 原生动画窗口；不创建第二个 WebView。
  // WS_EX_LAYERED | WS_EX_APPWINDOW | WS_EX_TOPMOST + WS_POPUP | WS_SYSMENU：透明无边框并置顶，任务栏保留关闭入口。
  // 置顶须在创建时指定：窗口不抢焦点，系统会忽略后台线程事后用 SetWindowPos 提出的 HWND_TOPMOST，却仍返回成功。
  const window = native.CreateWindowExW(0xc0008, ptr(dialogClass), ptr(windowTitle), 0x80080000, 0, 0, 400, 160, 0, 0, 0, null);
  let player: ReturnType<typeof createSplashPlayer> | undefined;
  let messageTimer: ReturnType<typeof setInterval> | undefined;
  const icons: NonNullable<ReturnType<typeof native.LoadImageW>>[] = [];
  let dc = 0n;
  let bitmap = 0n;
  let previousBitmap = 0n;
  let isClosed = false;
  let isEnded = false;
  const { promise: finished, resolve: finishAnimation } = Promise.withResolvers<void>();

  function close() {
    if (isClosed) return;
    isClosed = true;
    clearInterval(messageTimer);
    player?.close();
    if (previousBitmap) gdi32.symbols.SelectObject(dc, previousBitmap);
    if (bitmap) gdi32.symbols.DeleteObject(bitmap);
    if (dc) gdi32.symbols.DeleteDC(dc);
    if (window && native.IsWindow(window)) native.DestroyWindow(window);
    for (const icon of icons) native.DestroyIcon(icon);
    user32.close();
    gdi32.close();
    finishAnimation();
  }

  try {
    if (!window) throw new Error("无法创建原生启动窗口");
    // 普通创建的 #32770 不自动响应关闭；交给系统默认窗口过程处理任务栏关闭和 Alt+F4。
    const kernel32 = dlopen("kernel32.dll", {
      GetModuleHandleW: { args: ["ptr"], returns: "u64" },
      GetProcAddress: { args: ["u64", "ptr"], returns: "ptr" },
    });
    try {
      const module = kernel32.symbols.GetModuleHandleW(ptr(Buffer.from("user32.dll\0", "utf16le")));
      const windowProc = kernel32.symbols.GetProcAddress(module, ptr(Buffer.from("DefWindowProcW\0")));
      if (!windowProc || !native.SetWindowLongPtrW(window, -4, windowProc)) throw new Error("无法设置启动窗口关闭处理");
    } finally {
      kernel32.close();
    }
    const dpi = native.GetDpiForWindow(window);
    // 窗口属于 bun.exe 进程，不设图标时任务栏显示 bun.exe 自带的图标。运行时换成应用图标，不改 exe：
    // 改 exe 会与官方运行时的 SHA-256 校验不符。图标加载失败时保留默认图标，不影响动画。
    const iconFile = Buffer.from(`${iconPath}\0`, "utf16le");
    // ICON_SMALL / ICON_BIG，各自使用当前窗口 DPI 对应的系统尺寸（SM_CXSMICON 49、SM_CXICON 11）。
    for (const [type, metric] of [[0, 49], [1, 11]] as const) {
      const icon = native.LoadImageW(null, ptr(iconFile), 1, native.GetSystemMetricsForDpi(metric, dpi), native.GetSystemMetricsForDpi(metric + 1, dpi), 0x10);
      if (!icon) continue;
      icons.push(icon);
      native.SendMessageW(window, 0x80, type, icon);
    }
    const scale = dpi / 96;
    const width = Math.round(400 * scale), height = Math.round(160 * scale);
    // 位置和尺寸随每帧绘制提交，拖动时只改这里。
    // ACT: 尺寸按创建时的 DPI 固定，拖到缩放比例不同的显示器不重新渲染；需要时在 WM_DPICHANGED 里重建画布。
    const position = new Int32Array([Math.round((native.GetSystemMetrics(0) - width) / 2), Math.round((native.GetSystemMetrics(1) - height) / 2)]);
    dc = gdi32.symbols.CreateCompatibleDC(0);
    if (!dc) throw new Error("无法取得启动窗口画布");
    const bitmapInfo = new DataView(new ArrayBuffer(40));
    bitmapInfo.setUint32(0, 40, true);
    bitmapInfo.setInt32(4, width, true);
    bitmapInfo.setInt32(8, -height, true);
    bitmapInfo.setUint16(12, 1, true);
    bitmapInfo.setUint16(14, 32, true);
    const bits = new BigUint64Array(1);
    bitmap = gdi32.symbols.CreateDIBSection(dc, ptr(bitmapInfo.buffer), 0, ptr(bits), 0, 0);
    if (!bitmap || !bits[0]) throw new Error("无法创建透明启动画布");
    previousBitmap = gdi32.symbols.SelectObject(dc, bitmap);
    if (!previousBitmap) throw new Error("无法绑定透明启动画布");
    const pixels = new Uint8Array(toArrayBuffer(Number(bits[0]) as Pointer, 0, width * height * 4));
    // 显示前把窗口将要盖住的屏幕拷进画布，背景偏亮时播放黑色主体那一套；拷贝失败按深色背景处理。播放器首帧会清空画布。
    // ACT: 只在启动时判断一次，拖到明暗不同的地方不切换。
    const screen = native.GetDC(0);
    const copied = screen ? gdi32.symbols.BitBlt(dc, 0, 0, width, height, screen, position[0]!, position[1]!, 0xcc0020) : 0;
    if (screen) native.ReleaseDC(0, screen);
    player = createSplashPlayer(assetDir, width, height, pixels, Boolean(copied) && isLightBackground(pixels));
    const size = new Int32Array([width, height]);
    const origin = new Int32Array(2);
    // AC_SRC_OVER、全局不透明度 255、AC_SRC_ALPHA；画布为预乘 Alpha。
    const blend = new Uint8Array([0, 0, 255, 1]);
    // MSG 按 Windows x64 的 48 字节布局，只处理本窗口及其子窗口消息。
    const message = new Uint8Array(48);
    const messageView = new DataView(message.buffer);
    let grabX = 0, grabY = 0;
    const startedAt = performance.now();

    function draw() {
      isEnded = player!.draw(performance.now() - startedAt);
      if (!native.UpdateLayeredWindow(window, 0, ptr(position), ptr(size), dc, ptr(origin), 0, ptr(blend), 2)) throw new Error("透明启动画面绘制失败");
      if (isEnded) finishAnimation();
    }

    // 先准备首帧，再显示；避免启动器 SW_HIDE 影响首次 ShowWindow。
    draw();
    // SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_SHOWWINDOW：只显示，不抢焦点。
    if (!native.SetWindowPos(window, 0, 0, 0, 0, 0, 0x57)) throw new Error("无法显示启动窗口");
    messageTimer = setInterval(() => {
      try {
        while (native.PeekMessageW(ptr(message), window, 0, 0, 1)) {
          // 按住左键拖动：捕获鼠标后跟随 MSG.pt 的屏幕坐标；不进系统的拖动循环，动画不停。
          const type = messageView.getUint32(8, true), x = messageView.getInt32(36, true), y = messageView.getInt32(40, true);
          if (type === 0x201 || type === 0x203) {
            native.SetCapture(window);
            grabX = x - position[0]!;
            grabY = y - position[1]!;
          } else if (type === 0x200 && native.GetCapture() === window) {
            position[0] = x - grabX;
            position[1] = y - grabY;
          } else if (type === 0x202) {
            native.ReleaseCapture();
          }
          native.TranslateMessage(ptr(message));
          native.DispatchMessageW(ptr(message));
        }
        if (!native.IsWindow(window)) {
          close();
          onClose();
          return;
        }
        if (!isEnded) draw();
      } catch (error) {
        console.error("原生启动动画失败：", error);
        close();
      }
    }, 1000 / 60);
    return {
      finish() {
        if (!isClosed) player!.finish(performance.now() - startedAt);
        return finished;
      },
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
