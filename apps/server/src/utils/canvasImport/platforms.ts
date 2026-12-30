import { isIP } from "node:net";
import type { ImportPlatform } from "@toonflow/contracts/canvasImport";
import { resolvePublicHost } from "@/utils/workspace/download";
import higgsfield from "./adapters/higgsfield";
import jimeng from "./adapters/jimeng";
import libTv from "./adapters/libTv";
import lingjing from "./adapters/lingjing";
import oiioii from "./adapters/oiioii";
import runningHub from "./adapters/runningHub";
import seko from "./adapters/seko";
import tapNow from "./adapters/tapNow";
import updream from "./adapters/updream";
import xiaoyunque from "./adapters/xiaoyunque";
import type { Adapter } from "./types";

type Site = { entry: string; adapter?: Adapter; project?: (url: URL) => boolean; projectOnly?: boolean };

// 入口由服务端指定。只在对应的项目页收集额外的画布数据，其他编辑页走通用检测。
const sites: Record<Exclude<ImportPlatform, "other">, Site> = {
  libTv: {
    entry: "https://www.libtv.com/", adapter: libTv,
    project: url => url.pathname === "/canvas" && !!url.searchParams.get("projectId"),
  },
  jimeng: {
    entry: "https://jimeng.jianying.com/ai-tool/home?createTab=canvas", adapter: jimeng,
    project: url => /^\/ai-tool\/ai-canvas\/[\w-]+\/?$/.test(url.pathname),
  },
  lingjing: {
    entry: "https://lingjing.jdcloud.com/studio", adapter: lingjing,
    project: url => url.pathname === "/studio/flow" && /^\d+$/.test(url.searchParams.get("id") ?? ""),
  },
  xiaoyunque: {
    entry: "https://www.xiaoyunque.com/", adapter: xiaoyunque,
    project: url => /^\/canvas-share\/?$/.test(url.pathname),
  },
  runningHub: {
    entry: "https://www.runninghub.cn/projects/canvas/me", adapter: runningHub,
    project: url => /^\/projects\/camp\/view\/\d+\/?$/.test(url.pathname),
  },
  tapNow: {
    entry: "https://app.tapnow.plus/canvas/projects", adapter: tapNow,
    project: url => /^\/(?:tapflow\/view|p)\/[\w-]+\/?$/.test(url.pathname),
  },
  seko: {
    entry: "https://seko.sensetime.com/", adapter: seko,
    project: url => url.pathname === "/infinite-canvas" && !!url.searchParams.get("canvasId"),
  },
  updream: {
    entry: "https://www.updream.cn/", adapter: updream, projectOnly: true,
    project: url => /^\/canvas\/?$/.test(url.pathname) && /^\d+$/.test(url.searchParams.get("project") ?? ""),
  },
  higgsfield: {
    entry: "https://higgsfield.ai/zh/canvas", adapter: higgsfield, projectOnly: true,
    project: url => /^\/(?:[a-z]{2}(?:-[a-z]{2,4})?\/)?canvas\/[\w-]+\/?$/i.test(url.pathname),
  },
  oiioii: {
    entry: "https://www.oiioii.tv/zh", adapter: oiioii, projectOnly: true,
    project: url => /^\/(?:zh\/|en\/)?space\/[\w-]+\/?$/.test(url.pathname),
  },
};
const byOrigin = new Map(Object.values(sites).map(site => [new URL(site.entry).origin, site]));

export function platformEntry(platform: ImportPlatform) {
  return new URL(platform === "other" ? "https://www.bing.com/" : sites[platform].entry);
}

export function canvasSite(platform: ImportPlatform, url: URL): Site | undefined {
  if (url.protocol !== "https:" || url.port || url.hostname.endsWith(".") || url.username || url.password) return;
  // 从搜索页进入已有平台时仍然执行该平台的项目匹配和复制权限校验。
  const site = byOrigin.get(url.origin);
  if (platform !== "other" && site !== sites[platform]) return;
  if (site) return site;
  if (platform !== "other" || !url.hostname.includes(".") || isIP(url.hostname)
    || /(?:^|\.)(?:bing\.com|localhost|local|lan|internal|home\.arpa|test|invalid|onion)\.?$/i.test(url.hostname)) return;
  return { entry: url.origin };
}

export async function requirePublicSite(url: URL, signal: AbortSignal) {
  try {
    await resolvePublicHost(url.hostname, AbortSignal.any([signal, AbortSignal.timeout(8000)]));
  } catch {
    signal.throwIfAborted();
    throw Object.assign(new Error("无法确认当前网站的公网地址，请在公开的 HTTPS 网站打开画布。"), { status: 403 });
  }
}
