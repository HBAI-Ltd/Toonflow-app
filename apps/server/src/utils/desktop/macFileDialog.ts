import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

// 安装版的 Bun 可能在 .app 外运行。由系统显示窗口，不覆盖标题和按钮，文件名只通过 argv 传入。
async function selectMacPath(command: string, ...args: string[]): Promise<string | null> {
  const script = `on run argv
  try
    activate
    return POSIX path of (${command})
  on error number -128
    return ""
  end try
end run`;
  try {
    const { stdout } = await execFileAsync("/usr/bin/osascript", ["-e", script, "--", ...args]);
    const selected = stdout.replace(/\r?\n$/, "");
    if (!selected) return null;
    if (!selected.startsWith("/")) throw new Error("文件选择器返回的路径无效");
    return selected;
  } catch (cause) {
    throw Object.assign(new Error("无法打开本机文件选择器，请重试", { cause }), { status: 500 });
  }
}

export function selectMacDirectory(start: "home" | "default" = "default") {
  return selectMacPath(start === "home" ? "choose folder default location (path to home folder)" : "choose folder");
}

export function selectMacProviderFile() {
  return selectMacPath("choose file of type {\"ts\"} default location (path to home folder) invisibles false");
}

export function selectMacSaveFile(fileName: string) {
  return selectMacPath("choose file name default name (item 1 of argv)", fileName);
}
