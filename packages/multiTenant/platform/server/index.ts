import type { Request, Response } from "express";
import type { Identity } from "@toonflow/multi-tenant-scaffold/host/context";
import { auditDetail, createPlatform } from "../index";
import type { SiteImages, SiteSettings, SiteSnapshot } from "../index";
import { accessControl, dataDirectory, requireAdmin, trackBackground } from "@toonflow/multi-tenant-scaffold/host/control";
import type { HostModule } from "@toonflow/multi-tenant-scaffold/host/control";
import { isEnabled } from "@toonflow/multi-tenant-scaffold/host/mode";

const platform = createPlatform(dataDirectory);

// 平台设置模块的 HTTP 适配：站点设置与图片、创作端维护、操作日志。业务规则在 platform 子包。
// 页面拿到的站点信息：名称留空时由页面使用默认名称；图片地址带版本号，更换后地址随之变化。公告只给已登录的账号。
// 只返回站点上传的配图地址，默认胶片由 Web 展示。
function siteInfo(site: SiteSnapshot, user: Identity | null) {
  return {
    name: site.settings.siteName, logoUrl: site.hasLogo ? `/api/multiTenant/platform/logo?v=${site.revision}` : "",
    announcement: user ? site.settings.announcement : "",
    defaults: user ? site.settings.defaults : { ui: site.settings.defaults.ui, general: {} },
    loginImageUrl: site.hasLoginImage ? `/api/multiTenant/platform/loginImage?v=${site.revision}` : "",
  };
}

export async function readSite(req: Request) {
  const admin = requireAdmin(req);
  const site = await accessControl(() => platform.site.read());
  const { logoUrl, loginImageUrl } = siteInfo(site, admin);
  return { settings: site.settings, logoUrl, loginImageUrl, revision: site.revision };
}

export async function saveSite(req: Request, settings: SiteSettings, images: SiteImages, expectedRevision: number) {
  const admin = requireAdmin(req);
  const site = await accessControl(() => platform.site.save(settings, images, expectedRevision));
  const { logoUrl, loginImageUrl } = siteInfo(site, admin);
  return { settings: site.settings, logoUrl, loginImageUrl, revision: site.revision };
}

// 创作端要用站点名称的地方（例如多租户 Agent 的默认提示词）从这里读，没有设置时与页面一样叫 Toonflow。
export async function readSiteName() {
  const site = await accessControl(() => platform.site.read());
  return site.settings.siteName || "Toonflow";
}

// 标识与登录页图片在登录页就要显示，不要求登录；单机模式没有这些图片。
export async function readSiteImage(name: keyof SiteImages) {
  if (!isEnabled()) return undefined;
  return accessControl(() => platform.site.readImage(name));
}

export async function listAudit(req: Request, options: { search: string; result: "all" | "success" | "failure"; page: number; pageSize: number }) {
  requireAdmin(req);
  return accessControl(() => platform.audit.list(options));
}

export function readMaintenance() {
  return accessControl(() => platform.site.maintenance());
}

export async function setMaintenance(req: Request, input: { enabled: boolean; message: string; endsAt: number }) {
  requireAdmin(req);
  return accessControl(() => platform.site.setMaintenance(input));
}


// 操作日志：要记的请求（由访问策略判断）在响应结束后写一条，成功或失败都记。去敏与存储在 platform 子包。
// 等 close 而不是 finish：客户端在响应前断开时只有 close，改动可能已经做完或仍在进行，照常记一条，状态记 499（客户端已断开，结果以实际数据为准）。
function auditAdminChange(req: Request, res: Response, user: Identity, path: string) {
  // 来源地址等请求信息在入口先取好：到 close 时连接可能已经关了（客户端断开、Connection: close），再读 req.ip 是空的。
  // 请求体要等后面的解析中间件处理完，仍在 close 时读。
  const { method } = req;
  const query = req.query as Record<string, unknown>;
  const ip = (req.ip ?? "").slice(0, 64);
  const record = () => {
    // 没有对应接口的请求（app.ts 里 /api 的 404）不是一次操作，不记。
    if (res.locals.unaudited) return;
    // 记日志失败不影响已经完成的操作，只在服务端输出。
    void trackBackground(accessControl(() => platform.audit.record({
      actorId: user.id, actorName: user.userName, method, path, status: res.writableFinished ? res.statusCode : 499,
      detail: auditDetail({ query, body: req.body }), ip, createdAt: Date.now(),
    }))).catch(error => console.error("[操作日志] 写入失败", error));
  };
  // 启用本模块时在发布完成后才接入，此时客户端可能已经断开。
  if (res.closed) record();
  else res.once("close", record);
}

export default {
  name: platform.name, access: platform.access, prepare: () => platform.prepare(),
  async setup(values) {
    await platform.site.setup(values);
  },
  // 登录页要用的站点信息，以及创作端维护：登录页显示说明，成员登录后只看到维护页。
  // 维护说明只在维护中给访客和成员；管理员（后台状态接口）照常拿到上次的说明，后台据此预填和编辑。
  session: async user => {
    const maintenance = await readMaintenance();
    return {
      site: siteInfo(await accessControl(() => platform.site.read()), user),
      maintenance: maintenance.enabled || user?.role === "admin" ? maintenance : { ...maintenance, message: "" },
    };
  },
  // 创作端维护中：成员的请求暂停，说明留空时用默认文字。
  suspension: async () => {
    const maintenance = await readMaintenance();
    return maintenance.enabled ? maintenance.message || "站点维护中，请稍后再来" : undefined;
  },
  audit: auditAdminChange,
} satisfies HostModule;
