import { stat } from "@toonflow/file";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import { getRuntimePlatform } from "@/lib/platform";

const router = Router();

// open 为 true 时进入这个文件夹，否则在上级文件夹里选中它。
export default router.post("/", validateFields({ directory: z.string().min(1).max(4096), path: z.string().max(4096), open: z.boolean().optional() }), async (req, res) => {
  const desktop = u.desktop.getDesktopRuntime(req);
  const native = !!desktop || getRuntimePlatform().nativeDevelopment;
  if (!native || !u.workspace.isLocalWorkspaceRequest(req)) throw Object.assign(new Error("仅支持桌面客户端或本机开发页面打开文件所在位置"), { status: 403 });
  const { path } = await u.workspaceFile.resolveWorkspaceFile(req, req.body.directory, req.body.path);
  const open = req.body.open === true;
  // 只能进入文件夹：对文件“打开”会用默认程序运行它，可能执行工作区里的程序。
  if (!(await stat(path)).isDirectory() && open) throw Object.assign(new Error("只能打开文件夹"), { status: 400 });
  if (desktop) {
    if (!open) desktop.showItemInFolder(path);
    else if (!desktop.openPath(path)) throw new Error("无法打开文件夹");
  } else {
    // 不能传 windowsHide：隐藏标志会传给资源管理器新开的窗口，窗口打开了却看不见。
    const child = process.platform === "win32"
      ? spawn(resolve(process.env.SystemRoot ?? "C:\\Windows", "explorer.exe"), open ? [path] : ["/select,", path], { stdio: "ignore" })
      : spawn("/usr/bin/open", open ? [path] : ["-R", path], { stdio: "ignore" });
    await new Promise<void>((resolve, reject) => { child.once("error", reject); child.once("spawn", resolve); });
    child.unref();
  }
  res.json(success());
});
