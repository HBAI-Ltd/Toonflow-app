import puppeteer, { type Browser, type ConnectionTransport, type Page, type Target } from "puppeteer-core";

// 外接浏览器的默认上下文由用户拥有，只操作本次新建的页和能核实 opener 的子页。
export async function connectImportPage(endpoint: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const address = new URL(endpoint);
  if (address.protocol !== "ws:" || !address.port || !["localhost", "127.0.0.1", "[::1]"].includes(address.hostname)
    || address.username || address.password || address.search || address.hash || !/^\/devtools\/browser(?:\/[\w-]+)?$/.test(address.pathname)) {
    throw new Error("只能连接已授权的本机浏览器");
  }
  if (address.hostname === "localhost") address.hostname = "127.0.0.1";
  // 自行持有连接，握手未完成或 Puppeteer 初始化超时时也能关闭它。
  const socket = new WebSocket(address.href);
  const transport: ConnectionTransport = {
    send: message => socket.send(message),
    close: () => socket.close(),
  };
  const opened = Promise.withResolvers<void>();
  const interrupted = Promise.withResolvers<never>();
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(12000)]);
  const cancel = () => interrupted.reject(new Error("连接本机浏览器失败，请确认浏览器授权"));
  deadline.addEventListener("abort", cancel, { once: true });
  socket.onopen = () => opened.resolve();
  socket.onerror = cancel;
  socket.onmessage = event => {
    if (typeof event.data === "string") transport.onmessage?.(event.data);
  };
  socket.onclose = () => {
    cancel();
    transport.onclose?.();
  };

  const owned = new WeakSet<Target>();
  let browser: Browser | undefined;
  let page: Page | undefined;
  function targetFilter(target: Target) {
    if (target.type() === "browser") return true;
    if (!browser) return false;
    // Puppeteer 25 先收到 tab 外壳，再过滤其 page。只有新建时的空白页及导入页的子页可进入。
    if (String(target.type()) === "tab") return true;
    if (target.type() !== "page") return false;
    if (!page && (!target.url() || target.url() === "about:blank")) return true;
    const opener = target.opener();
    if (!opener || !owned.has(opener)) return false;
    owned.add(target);
    return true;
  }
  try {
    await Promise.race([opened.promise, interrupted.promise]);
    browser = await Promise.race([
      puppeteer.connect({ transport, targetFilter, defaultViewport: null, protocolTimeout: 12000 }),
      interrupted.promise,
    ]);
    const pending = browser.defaultBrowserContext().newPage({ background: true });
    page = await Promise.race([pending, interrupted.promise]);
    owned.add(page.target());
    deadline.throwIfAborted();
    return { browser, page };
  } catch {
    if (page) await page.close().catch(() => {});
    if (browser) await browser.disconnect().catch(() => {});
    else socket.close();
    signal.throwIfAborted();
    throw new Error("无法连接已授权的本机浏览器");
  } finally {
    deadline.removeEventListener("abort", cancel);
  }
}
