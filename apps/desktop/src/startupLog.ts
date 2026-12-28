import { chmodSync, lstatSync, mkdirSync, renameSync, writeFileSync } from "@toonflow/file";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

const startedAt = performance.now();
let logPath: string | undefined;
let unavailable = false;

function startupLogDirectory() {
  // 开发模式和 Linux 启动器会明确传入数据目录。logs 与挂载存储的 storage 同级。
  const directory = process.env.TOONFLOW_DATA_DIR;
  if (directory && isAbsolute(directory)) return join(directory, "logs");
  if (process.platform === "darwin") return join(homedir(), "Library/Logs/Toonflow");
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA;
    return join(local && isAbsolute(local) ? local : join(homedir(), "AppData/Local"), "Toonflow/logs");
  }
  const state = process.env.XDG_STATE_HOME;
  return join(state && isAbsolute(state) ? state : join(homedir(), ".local/state"), "toonflow");
}

export function getStartupLogPath() {
  return logPath;
}

function diagnosticText(message: string, cause: unknown) {
  // 只留异常本身与调用位置，不展开请求、配置或其他附加对象。
  if (cause instanceof Error) {
    const code = (cause as NodeJS.ErrnoException).code;
    message += ` ${code ? `[${code}] ` : ""}${cause.stack || cause.message}`;
  } else if (typeof cause === "string") message += ` ${cause}`;
  return message.slice(0, 4096)
    .replace(/(https?:\/\/127\.0\.0\.1:\d+)\/[^\s"'<>]*/gi, "$1/[路径已隐藏]")
    .replace(/\/[a-f0-9]{32}\b/gi, "/[路径已隐藏]")
    .replace(/\b(?:(?!file:)[a-z][\w+.-]*:\/\/(?!127\.0\.0\.1:\d+\b)|data:[\w+-]+\/)[^\s"'<>]+/gi, "[地址已隐藏]")
    .replace(/[?#][^\s"'<>]+/g, "")
    .replace(/(?:Bearer|Basic)\s+[^\s"'<>]+/gi, "[凭据已隐藏]")
    .replace(/(?:api[_.-]?key|secret|token|password|authorization|cookie|credential|private[_.-]?key|access[_.-]?key|signature|密钥|密码)["']?\s*[:=][^\r\n]*/gi, "[凭据已隐藏]")
    .replace(/[\x00-\x1f\x7f\u2028\u2029]+/g, " ");
}

export function startupLog(message: string, cause?: unknown) {
  try {
    const elapsed = Math.round(performance.now() - startedAt);
    const line = `[${new Date().toISOString()}] [${process.pid} +${elapsed}ms] ${diagnosticText(message, cause)}`;
    if (cause === undefined) console.info(line);
    else console.error(line);
    if (unavailable) return;
    if (!logPath) {
      const directory = startupLogDirectory();
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      if (!lstatSync(directory).isDirectory()) throw new Error("启动日志目录无效");
      logPath = join(directory, "startup.log");
    }
    const info = lstatSync(logPath, { throwIfNoEntry: false });
    if (info) {
      if (!info.isFile() || info.nlink !== 1) throw new Error("启动日志必须是独立的普通文件");
      if (process.platform !== "win32" && (info.mode & 0o077)) chmodSync(logPath, 0o600);
      if (info.size + Buffer.byteLength(line) + 1 > 1024 * 1024) renameSync(logPath, `${logPath}.1`);
    }
    // ACT: 启动阶段每次同步追加一条，入口加载失败立即退出也能留下记录。最多保留两份各 1 MiB。
    writeFileSync(logPath, `${line}\n`, { flag: "a", mode: 0o600 });
  } catch (error) {
    unavailable = true;
    logPath = undefined;
    console.error("启动日志写入失败，后续仅输出到控制台", error);
  }
}
