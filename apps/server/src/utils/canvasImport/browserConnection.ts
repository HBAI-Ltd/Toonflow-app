import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { lstat, mkdir, readFile } from "@toonflow/file";
import { browserRuntime } from "@/utils/browser";
import conf from "@/utils/conf";

// 只接受浏览器在回环地址上公布的连接，不从导入表单接收调试端口、资料路径或命令。
function loopback(value: string) {
  let url: URL;
  try { url = new URL(value); } catch { return; }
  if (!["127.0.0.1", "[::1]", "localhost"].includes(url.hostname) || !url.port || url.username || url.password || url.hash || url.search) return;
  if (url.hostname === "localhost") url.hostname = "127.0.0.1";
  return url;
}

function socketUrl(value: string) {
  const url = loopback(value);
  if (url?.protocol === "ws:" && /^\/devtools\/browser(?:\/[\w-]+)?$/.test(url.pathname)) return url.href;
}

async function fromEndpoint(value: string, signal: AbortSignal) {
  const url = loopback(value);
  if (!url) return;
  if (url.protocol === "ws:") return socketUrl(value);
  if (url.protocol !== "http:" || url.pathname !== "/") return;
  try {
    const response = await fetch(new URL("/json/version", url), {
      redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(1500)]),
    });
    if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) return;
    const info: unknown = await response.json();
    if (!info || typeof info !== "object" || !("webSocketDebuggerUrl" in info) || typeof info.webSocketDebuggerUrl !== "string") return;
    const endpoint = socketUrl(info.webSocketDebuggerUrl);
    if (endpoint && new URL(endpoint).host === url.host) return endpoint;
  } catch { signal.throwIfAborted(); }
}

async function publishedSocket(directory: string) {
  if (!isAbsolute(directory)) return;
  const path = join(directory, "DevToolsActivePort");
  try {
    const file = await lstat(path);
    if (!file.isFile() || file.size > 512) return;
    const [port, route] = (await readFile(path, "utf8")).trim().split(/\r?\n/);
    if (port && /^[1-9]\d{0,4}$/.test(port) && route?.startsWith("/devtools/browser")) {
      return socketUrl(`ws://127.0.0.1:${port}${route}`);
    }
  } catch { /* 未开启浏览器连接时不会有此文件。 */ }
}

function browserDirectories() {
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local");
    return [join(local, "Google", "Chrome", "User Data"), join(local, "Microsoft", "Edge", "User Data")];
  }
  if (process.platform === "darwin") {
    const local = join(homedir(), "Library", "Application Support");
    return [join(local, "Google", "Chrome"), join(local, "Microsoft Edge")];
  }
  const local = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return [join(local, "google-chrome"), join(local, "microsoft-edge")];
}

function option(args: string[], ...keys: string[]) {
  for (const [index, arg] of args.entries()) {
    const [key, value] = arg.split("=", 2);
    if (keys.includes(key!)) return value ?? args[index + 1];
  }
}

async function existingBrowser(preferEdge: boolean, signal: AbortSignal) {
  // 与已启用的浏览器 MCP 共用其本机 CDP 端点。MCP 本身的 HTTP 接口不是浏览器端点。
  // 不执行配置中的命令，不读取网页的 Cookie、密码或令牌。
  const directories = browserDirectories();
  for (const server of conf.get("mcpServers", [])) {
    if (!server.enabled || server.transport !== "stdio") continue;
    const args = server.args ?? [];
    const commands = [server.command, ...args];
    if (commands.some(arg => /(?:^|[\\/])chrome-devtools-mcp(?:\.cmd|@[^\\/]+)?$/i.test(arg))) {
      const address = option(args, "--browser-url", "--browserUrl", "-u", "--ws-endpoint", "--wsEndpoint", "-w");
      if (address) return fromEndpoint(address, signal);
      if (args.some(arg => /^--(?:auto-connect|autoConnect)(?:=true)?$/.test(arg))) {
        const channel = option(args, "--channel");
        if (channel && channel !== "stable") continue;
        return publishedSocket(option(args, "--user-data-dir", "--userDataDir") || directories[0]!);
      }
    } else if (commands.some(arg => /^@playwright\/mcp(?:@[^/]+)?$/.test(arg))) {
      const address = option(args, "--cdp-endpoint");
      if (address) return fromEndpoint(address, signal);
    }
  }
  if (preferEdge) directories.reverse();
  for (const directory of directories) {
    const endpoint = await publishedSocket(directory);
    if (endpoint) return endpoint;
  }
}

export async function connectForImport(
  executablePath: string, preferExisting: boolean, preferEdge: boolean, signal: AbortSignal, onClose: () => void,
) {
  const endpoint = preferExisting && await existingBrowser(preferEdge, signal);
  if (endpoint) {
    try {
      const browser = await browserRuntime.openImport(executablePath, signal, onClose, { browserWSEndpoint: endpoint });
      return { browser, existing: true };
    } catch {
      // 浏览器已退出、拒绝本次连接或连接超时，继续使用 Toonflow 自己的浏览器资料。
      signal.throwIfAborted();
    }
  }
  const profileDirectory = join(dirname(conf.path), "canvasImportBrowser");
  await mkdir(profileDirectory, { recursive: true, mode: 0o700 });
  if (!(await lstat(profileDirectory)).isDirectory()) throw new Error("无法使用本机浏览器资料目录");
  const browser = await browserRuntime.openImport(executablePath, signal, onClose, { profileDirectory });
  return { browser, existing: false };
}
