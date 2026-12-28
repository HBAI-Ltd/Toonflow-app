import { chmodSync, lstatSync, mkdirSync, statSync } from "@toonflow/file";
import { t } from "@toonflow/server/i18n";
import { once } from "node:events";
import { createConnection, createServer } from "node:net";
import { dirname, join } from "node:path";

function reopenPath(directory: string, pid: number) {
  const dir = statSync(directory);
  if (!dir.isDirectory() || dir.uid !== process.getuid!() || (dir.mode & 0o022)) throw new Error(t`窗口唤醒目录权限无效`);
  const path = join(directory, "desktopIpc", `reopen${pid}.sock`);
  // Linux sockaddr_un 的路径最多 108 字节，含末尾空字符，避免被截断到其他套接字。
  if (Buffer.byteLength(path) >= 108) throw new Error(t`窗口唤醒路径过长`);
  return path;
}

export async function listenLinuxReopen(directory: string, showMainWindow: () => void) {
  const path = reopenPath(directory, process.pid);
  // 用私有目录限制访问，避免其他用户抢在 chmod 前连接。
  const ipc = dirname(path);
  mkdirSync(ipc, { recursive: true, mode: 0o700 });
  const dir = lstatSync(ipc);
  if (!dir.isDirectory() || dir.uid !== process.getuid!() || (dir.mode & 0o077)) throw new Error(t`窗口唤醒目录权限无效`);
  if (lstatSync(path, { throwIfNoEntry: false })) throw new Error(t`窗口唤醒路径已被占用`);
  const server = createServer(socket => {
    socket.on("error", () => socket.destroy());
    socket.setTimeout(3000, () => socket.destroy());
    try {
      showMainWindow();
      socket.end("1");
    } catch (error) {
      console.error("恢复主窗口失败：", error);
      socket.destroy();
    }
  });
  try {
    server.listen(path);
    await once(server, "listening");
    chmodSync(path, 0o600);
    return server;
  } catch (error) {
    server.close();
    throw error;
  }
}

export async function reopenLinuxWindow(directory: string, pid: number) {
  const path = reopenPath(directory, pid);
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info?.isSocket() || info.uid !== process.getuid!() || (info.mode & 0o077)) throw new Error(t`窗口唤醒通道不可用`);
  const socket = createConnection(path);
  try {
    const [reply] = await once(socket, "data", { signal: AbortSignal.timeout(3000) });
    if (reply.toString() !== "1") throw new Error(t`无法确认窗口唤醒结果`);
  } finally {
    socket.destroy();
  }
}
