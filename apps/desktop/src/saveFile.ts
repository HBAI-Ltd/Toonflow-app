import { t } from "@toonflow/server/i18n";
import { selectMacSaveFile } from "@toonflow/server/desktop/macFileDialog";
import { execFile } from "node:child_process";
import { writeAtomic } from "@toonflow/file";
import { dirname, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { PATHS } from "electrobun/main";

const execFileAsync = promisify(execFile);
// ACT: 同一桌面进程只显示一个保存对话框；后续若支持多窗口，可按窗口分别加锁。
let dialogOpen = false;
// 选好路径到实际写入之间用一次性 token 中转，不把绝对路径回传给前端。
const pendingSaves = new Map<string, { path: string; expiresAt: number }>();
// ACT: 保存位置在打包和下载前选择，为最多 1 GB 的项目导出保留 30 分钟。
const tokenTtlMs = 30 * 60 * 1000;

function cleanupExpiredTokens() {
  const now = Date.now();
  for (const [token, entry] of pendingSaves) if (entry.expiresAt <= now) pendingSaves.delete(token);
}

// 与 saveFileDialog.cs 使用相同的窗口行为和路径记录，文件名只作为数据传入。
const windowsDialog = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$owner = [System.Windows.Forms.Form]::new()
$dialog = [System.Windows.Forms.SaveFileDialog]::new()
try {
  $owner.ShowInTaskbar = $false
  $owner.TopMost = $true
  $owner.Opacity = 0
  $owner.StartPosition = 'CenterScreen'
  $owner.Show()
  $owner.Activate()
  $dialog.Title = '另存为'
  $dialog.FileName = $env:toonflowSaveFileName
  $dialog.DefaultExt = [IO.Path]::GetExtension($dialog.FileName).TrimStart('.')
  $dialog.OverwritePrompt = $true
  $dialog.CheckPathExists = $true
  $selected = if ($dialog.ShowDialog($owner) -eq 'OK') { $dialog.FileName } else { '' }
  [Console]::WriteLine([Environment]::NewLine + 'toonflowSaveFile:' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($selected)))
} finally {
  $dialog.Dispose()
  $owner.Dispose()
}
`;

async function openWindowsDialog(fileName: string) {
  const options = { cwd: dirname(process.execPath), windowsHide: true, encoding: "utf8" } as const;
  try {
    return await execFileAsync(join(PATHS.RESOURCES_FOLDER, "app/saveFileDialog.exe"), [fileName], options);
  } catch (error) {
    // 仅在助手未能启动时使用系统窗口，避免用户取消或窗口报错后再次弹窗。
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const powershell = join(process.env.SystemRoot ?? "C:\\Windows", "System32/WindowsPowerShell/v1.0/powershell.exe");
  try {
    return await execFileAsync(powershell, ["-NoProfile", "-NonInteractive", "-STA", "-Command", windowsDialog], {
      ...options, env: { ...process.env, toonflowSaveFileName: fileName },
    });
  } catch (cause) {
    throw new Error(t`无法打开 Windows 另存为窗口，请重新安装 Toonflow 后重试`, { cause });
  }
}

async function selectSavePath(fileName: string) {
  if (process.platform === "darwin") return selectMacSaveFile(fileName);
  if (process.platform === "win32") {
    const { stdout } = await openWindowsDialog(fileName);
    // Windows Shell 扩展可能夹带输出，只读取辅助进程的路径记录。
    const results = [...stdout.matchAll(/^toonflowSaveFile:([A-Za-z0-9+/]*={0,2})\r?$/gm)];
    if (results.length !== 1) throw new Error(t`另存为窗口返回了无效的文件路径`);
    return Buffer.from(results[0]![1]!, "base64").toString("utf8");
  }
  const { stdout } = await execFileAsync("zenity", ["--file-selection", "--save", "--confirm-overwrite", "--title", t`另存为`, "--filename", fileName], { encoding: "utf8" });
  return stdout.replace(/\r?\n$/, "");
}

export async function selectSaveFile(fileName: string): Promise<string | null> {
  if (!fileName.trim() || fileName === "." || fileName === ".." || /[<>:"/\\|?*\u0000-\u001f\u007f-\u009f]/.test(fileName)) {
    throw new Error(t`保存文件名无效，不能包含路径或控制字符`);
  }
  if (dialogOpen) throw new Error(t`已有保存窗口正在操作，请先完成或取消`);
  if (!["win32", "darwin", "linux"].includes(process.platform)) throw new Error(t`当前系统不支持桌面另存为`);
  dialogOpen = true;
  try {
    const selected = await selectSavePath(fileName);
    if (!selected) return null;
    if (!isAbsolute(selected) || /[\u0000-\u001f\u007f-\u009f]/.test(selected)) throw new Error(t`另存为窗口返回了无效的文件路径`);
    cleanupExpiredTokens();
    const token = crypto.randomUUID();
    pendingSaves.set(token, { path: selected, expiresAt: Date.now() + tokenTtlMs });
    return token;
  } catch (error) {
    if (process.platform === "linux" && (error as { code?: number }).code === 1) return null;
    throw new Error(t`选择保存位置失败：${error instanceof Error ? error.message : String(error)}`, { cause: error });
  } finally {
    dialogOpen = false;
  }
}

export default async function saveFile(token: string, content: Uint8Array): Promise<boolean> {
  const entry = pendingSaves.get(token);
  pendingSaves.delete(token);
  if (!entry || entry.expiresAt <= Date.now()) throw new Error(t`保存位置已过期，请重新选择保存位置`);
  const selected = entry.path;
  try {
    await writeAtomic(selected, content);
    return true;
  } catch (error) {
    throw new Error(t`保存文件失败：${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}
