import { dlopen, JSCallback, ptr, type Pointer } from "bun:ffi";

// 托盘菜单会激活位于 (0, 0) 的消息窗口。对话框创建后按实际尺寸居中，不激活主窗口。
function centerTrayDialog(window: Pointer) {
  const user32 = dlopen("user32.dll", {
    GetCursorPos: { args: ["ptr"], returns: "i32" },
    MonitorFromPoint: { args: ["u64", "u32"], returns: "ptr" },
    GetMonitorInfoW: { args: ["ptr", "ptr"], returns: "i32" },
    GetWindowRect: { args: ["ptr", "ptr"], returns: "i32" },
    SetWindowPos: { args: ["ptr", "ptr", "i32", "i32", "i32", "i32", "u32"], returns: "i32" },
  });
  const native = user32.symbols;
  try {
    const point = new BigUint64Array(1);
    const info = new Int32Array(10);
    info[0] = info.byteLength;
    if (!native.GetCursorPos(ptr(point))) throw new Error("无法获取托盘菜单位置");
    const monitor = native.MonitorFromPoint(point[0], 2);
    if (!monitor || !native.GetMonitorInfoW(monitor, ptr(info))) throw new Error("无法获取托盘所在显示器");
    const [left, top, right, bottom] = info.subarray(5, 9);
    const rect = new Int32Array(4);
    // 跨屏移动时系统可能按目标 DPI 调整尺寸，移动后再按新尺寸校正一次。
    for (let i = 0; i < 2; i++) {
      if (!native.GetWindowRect(window, ptr(rect))) throw new Error("无法读取退出确认框尺寸");
      const x = left + Math.max(0, Math.round((right - left - (rect[2] - rect[0])) / 2));
      const y = top + Math.max(0, Math.round((bottom - top - (rect[3] - rect[1])) / 2));
      if (rect[0] === x && rect[1] === y) break;
      if (!native.SetWindowPos(window, null, x, y, 0, 0, 0x15)) throw new Error("无法移动退出确认框");
    }
  } finally {
    user32.close();
  }
}

// 与 Electrobun 一样，使用其 DLL 内的清单在调用线程启用 ComCtl32 v6。
function withCommonControls(show: () => boolean) {
  const kernel32 = dlopen("kernel32.dll", {
    GetModuleHandleW: { args: ["ptr"], returns: "u64" },
    CreateActCtxW: { args: ["ptr"], returns: "i64" },
    ActivateActCtx: { args: ["i64", "ptr"], returns: "i32" },
    DeactivateActCtx: { args: ["u32", "u64"], returns: "i32" },
    ReleaseActCtx: { args: ["i64"], returns: "void" },
  });
  const native = kernel32.symbols;
  const cookie = new BigUint64Array(1);
  let context = -1n;
  try {
    const module = native.GetModuleHandleW(ptr(Buffer.from("libNativeWrapper.dll\0", "utf16le")));
    if (!module) throw new Error("无法定位桌面运行库");
    const config = Buffer.alloc(56); // Win64 ACTCTXW
    config.writeUInt32LE(config.length, 0);
    config.writeUInt32LE(0x88, 4); // ACTCTX_FLAG_HMODULE_VALID | ACTCTX_FLAG_RESOURCE_NAME_VALID
    config.writeBigUInt64LE(2n, 32); // DLL 清单资源 ID
    config.writeBigUInt64LE(module, 48);
    context = native.CreateActCtxW(ptr(config));
    if (context === -1n || !native.ActivateActCtx(context, ptr(cookie))) throw new Error("无法启用系统对话框");
    return show();
  } finally {
    if (cookie[0]) native.DeactivateActCtx(0, cookie[0]);
    if (context !== -1n) native.ReleaseActCtx(context);
    kernel32.close();
  }
}

const cancelId = 1000;
const quitId = 1001;

function createDialogConfig(title: string, message: string, cancel: string, quit: string) {
  // Win64 的 TASKDIALOGCONFIG 和 TASKDIALOG_BUTTON 按 1 字节对齐。
  // 文本与结构体共用缓冲区，确保原生窗口关闭前所有指针保持有效。
  const configSize = 160;
  const buttonSize = 12;
  let offset = configSize + 2 * buttonSize;
  const config = Buffer.alloc(offset + 2 * (title.length + message.length + cancel.length + quit.length + 4));
  const base = BigInt(ptr(config));
  function writeText(field: number, value: string) {
    config.writeBigUInt64LE(base + BigInt(offset), field);
    offset += config.write(value, offset, "utf16le") + 2;
  }
  config.writeUInt32LE(configSize, 0);
  config.writeUInt32LE(0x01000008, 20); // SIZE_TO_CONTENT | ALLOW_DIALOG_CANCELLATION，不设置父窗口
  writeText(28, title);
  config.writeBigUInt64LE(0xffffn, 36); // TD_WARNING_ICON
  writeText(44, message);
  config.writeUInt32LE(2, 60);
  config.writeBigUInt64LE(base + BigInt(configSize), 64);
  config.writeInt32LE(cancelId, 72);
  config.writeInt32LE(cancelId, configSize);
  writeText(configSize + 4, cancel);
  config.writeInt32LE(quitId, configSize + buttonSize);
  writeText(configSize + buttonSize + 4, quit);
  return config;
}

export default function confirmWindowsTrayQuit(title: string, message: string, cancel: string, quit: string) {
  if (process.arch !== "x64" && process.arch !== "arm64") throw new Error("当前架构使用默认退出确认框");
  return withCommonControls(() => {
    const config = createDialogConfig(title, message, cancel, quit);
    const result = new Int32Array(1);
    const controls = dlopen("comctl32.dll", {
      TaskDialogIndirect: { args: ["ptr", "ptr", "ptr", "ptr"], returns: "i32" },
    });
    let callback: JSCallback | undefined;
    try {
      callback = new JSCallback((window: Pointer, event: number) => {
        if (event === 0) { // TDN_CREATED
          try { centerTrayDialog(window); }
          catch (error) { console.warn("使用系统默认退出确认框位置：", error); }
        }
        return 0;
      }, { args: ["ptr", "u32", "u64", "i64", "i64"], returns: "i32" });
      if (callback.ptr) config.writeBigUInt64LE(BigInt(callback.ptr), 140);
      const status = controls.symbols.TaskDialogIndirect(ptr(config), ptr(result), null, null);
      if (status < 0) throw new Error(`打开托盘退出确认框失败：${status}`);
      return result[0] === quitId;
    } finally {
      callback?.close();
      controls.close();
    }
  });
}
