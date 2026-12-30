import type { Page } from "puppeteer-core";

// 这段脚本随服务端一起构建，局部声明浏览器接口，避免引入全局 DOM 类型。
type Anchor = { target: string; href: string; relList: { contains(name: string): boolean }; hasAttribute(name: string): boolean };
type PageWindow = {
  top: PageWindow;
  location: URL;
  navigator: { userActivation?: { isActive: boolean } };
  open(url?: string | URL, target?: string, features?: string): unknown;
  addEventListener(name: "click", handler: (event: Event & {
    button: number; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean;
    target: { closest?(selector: string): Anchor | null };
  }) => void, capture: boolean): void;
};

function keepPlatformLinks(origin: string, freeBrowsing: boolean) {
  const site = globalThis as unknown as PageWindow;
  const installed = Symbol.for("toonflow.platformLinks");
  if (site.top !== site || site.location.protocol !== "https:" || Reflect.has(site, installed)) return;
  if (!freeBrowsing && site.location.origin !== origin) return;
  Object.defineProperty(site, installed, { value: true });
  // 搜索入口可能跳转至地区子域。只有搜索页的结果允许跨站留在本页，进入网站后只处理同源链接。
  const searchHost = new URL(origin).hostname.replace(/^www\./, "");
  const searchPage = freeBrowsing && (site.location.hostname === searchHost || site.location.hostname.endsWith("." + searchHost));
  const keepInPage = (value: string | URL) => {
    let url: URL;
    try { url = new URL(value, site.location.href); } catch { return false; }
    return url.protocol === "https:" && !url.username && !url.password && (url.origin === site.location.origin || (searchPage && !url.port));
  };
  // 没有 opener 的新标签无法核实归属。保留显式 opener、登录弹窗和下载的原行为。
  site.addEventListener("click", event => {
    if (!event.isTrusted || event.button || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    const anchor = event.target?.closest?.("a[href]");
    if (!anchor || typeof anchor.target !== "string" || anchor.target.toLowerCase() !== "_blank" || anchor.relList.contains("opener")
      || anchor.hasAttribute("download") || !keepInPage(anchor.href)) return;
    const target = anchor.target;
    anchor.target = "_self";
    setTimeout(() => { if (anchor.target === "_self") anchor.target = target; }, 0);
  }, true);
  const open = site.open;
  site.open = function (url, target = "_blank", features) {
    if (url && typeof target === "string" && target.toLowerCase() === "_blank" && site.navigator.userActivation?.isActive
      && /(?:^|,)\s*(?:noopener|noreferrer)(?:=(?:1|yes|true))?\s*(?:,|$)/i.test(features ?? "")
      && keepInPage(url)) target = "_self";
    return open.call(this, url, target, features);
  };
}

export async function installPlatformLinks(page: Page, origin: string, freeBrowsing: boolean) {
  await page.evaluateOnNewDocument(keepPlatformLinks, origin, freeBrowsing);
  // 受管弹窗可能已完成加载，跳转中的页面由新文档脚本处理。
  if (page.isClosed() || !page.url().startsWith(freeBrowsing ? "https://" : origin + "/")) return;
  try {
    await page.evaluate(keepPlatformLinks, origin, freeBrowsing);
  } catch (error) {
    if (!page.isClosed() && !String(error).includes("Execution context was destroyed")) throw error;
  }
}
