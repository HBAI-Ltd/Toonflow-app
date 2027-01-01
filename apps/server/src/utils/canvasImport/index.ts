import type { Request } from "express";
import type { CanvasDetection, DetectionInstruction, ImportPlatform } from "@toonflow/contracts/canvasImport";
import type { Page } from "@toonflow/tool-browser/host";
import { browserConfigSchema, type BrowserInput } from "@toonflow/tool-browser/protocol";
import { getRuntimePlatform } from "@/lib/platform";
import conf from "@/utils/conf";
import { getAppOrigin } from "@/utils/mcp/control";
import { isEnabled } from "@/utils/multiTenant/mode";
import { isLocalWorkspaceRequest } from "@/utils/workspace";
import { captureCanvas } from "./capture";
import { platformEntry } from "./platforms";
import { connectForImport } from "./browserConnection";
import { downloadMedia, type Media } from "./media";

type Session = {
  origin: string;
  browser: Awaited<ReturnType<typeof connectForImport>>["browser"];
  pages: WeakMap<Page, ReturnType<typeof captureCanvas>>;
  assets: Map<string, Media>;
  controller: AbortController;
  timer?: ReturnType<typeof setTimeout>;
  reading: boolean;
};
const sessions = new Map<string, Session>();
let opening = false;

function checkOrigin(req: Request) {
  const runtime = getRuntimePlatform();
  if (isEnabled() || !runtime.browserSupported || runtime.mobile || !isLocalWorkspaceRequest(req)) {
    throw Object.assign(new Error("仅可在本机单机桌面客户端或本机开发环境导入画布"), { status: 403 });
  }
  return getAppOrigin(req);
}

async function dispose(id: string) {
  const session = sessions.get(id);
  if (!session) return;
  sessions.delete(id);
  clearTimeout(session.timer);
  session.controller.abort();
  session.assets.clear();
  await session.browser.close();
}

function refresh(id: string, session: Session) {
  clearTimeout(session.timer);
  session.timer = setTimeout(() => void dispose(id).catch(() => {}), 15 * 60 * 1000);
}

function active(req: Request, id: string) {
  const origin = checkOrigin(req);
  const session = sessions.get(id);
  if (!session || session.origin !== origin) throw Object.assign(new Error("预览已关闭或过期，请重新打开。"), { status: 410 });
  refresh(id, session);
  return session;
}

export async function open(req: Request, platform: ImportPlatform, preferExisting: boolean, signal: AbortSignal) {
  const origin = checkOrigin(req);
  const source = platformEntry(platform);
  if (opening || sessions.size >= 2) throw Object.assign(new Error("请先关闭其他画布预览。"), { status: 409 });
  opening = true;
  let browser: Session["browser"] | undefined;
  const cancel = () => { if (browser) void dispose(browser.id).catch(() => {}); };
  try {
    const config = browserConfigSchema.safeParse(conf.get("toolConfigs", {}).browser ?? {});
    if (!config.success) throw Object.assign(new Error("请检查浏览器工具的路径配置"), { status: 400 });
    const preferEdge = /Edg\//.test(req.get("user-agent") ?? "") || /msedge/i.test(config.data.executablePath);
    const connection = await connectForImport(config.data.executablePath, preferExisting, preferEdge, signal, cancel);
    browser = connection.browser;
    signal.throwIfAborted();
    const { id, page } = browser;
    const session: Session = {
      origin, browser, controller: new AbortController(), assets: new Map(),
      pages: new WeakMap(), reading: false,
    };
    sessions.set(id, session);
    refresh(id, session);
    signal.addEventListener("abort", cancel, { once: true });
    signal.throwIfAborted();
    await browser.watchPlatform(source.origin, current => {
      session.pages.set(current, captureCanvas(current, platform));
    }, platform === "other");
    signal.throwIfAborted();
    await page.goto(source.href, { waitUntil: "domcontentloaded", timeout: 30000 });
    if (!sessions.has(id)) throw new Error();
    return { sessionId: id, existing: connection.existing };
  } catch (cause) {
    if (!browser) throw cause;
    if (sessions.has(browser.id)) await dispose(browser.id);
    else await browser.close();
    throw Object.assign(new Error("未能打开平台，请检查网络后重试"), { status: 502 });
  } finally {
    opening = false;
    signal.removeEventListener("abort", cancel);
  }
}

export function stream(req: Request, sessionId: string) {
  return active(req, sessionId).browser.subscribe;
}

export async function input(req: Request, sessionId: string, tabId: string, event: BrowserInput, signal: AbortSignal) {
  const session = active(req, sessionId);
  if (session.reading && event.type !== "release") throw Object.assign(new Error("正在读取画布，请稍候"), { status: 409 });
  try {
    return await session.browser.input(tabId, event, signal);
  } catch (cause) {
    if (signal.aborted || cause instanceof Error && "status" in cause) throw cause;
    // Chromium 的导航错误可能包含登录跳转地址。
    throw Object.assign(new Error("导入页面操作失败，请等待画面更新后重试"), { status: 502 });
  }
}

export async function read(req: Request, id: string, assistant: DetectionInstruction | null, signal: AbortSignal): Promise<CanvasDetection> {
  const session = active(req, id);
  if (session.reading) throw Object.assign(new Error("正在检测画布，请稍候"), { status: 409 });
  const page = session.browser.currentPage();
  const capture = session.pages.get(page);
  if (!capture) throw Object.assign(new Error("请完成登录并返回画布页面。"), { status: 409 });
  const request = AbortSignal.any([signal, session.controller.signal]);
  session.reading = true;
  try {
    const result = await capture.read(request, assistant, () => session.browser.currentPage() === page);
    request.throwIfAborted();
    if (result.assets) session.assets = result.assets;
    return { canvas: result.canvas, view: result.view, message: result.message, source: result.source };
  } finally {
    session.reading = false;
  }
}

export async function media(req: Request, id: string, assetId: string, signal: AbortSignal) {
  const session = active(req, id);
  const asset = session.assets.get(assetId);
  if (!asset) throw Object.assign(new Error("此素材不属于当前画布，请重新读取"), { status: 404 });
  return downloadMedia(asset, AbortSignal.any([signal, session.controller.signal]));
}

export async function close(req: Request, id: string) {
  if (checkOrigin(req) === sessions.get(id)?.origin) await dispose(id);
}
