import { createAudit } from "./audit";
import { createSite } from "./site";
import { openPlatformStore } from "./tables";

// 平台设置与运营：管理员在后台维护的站点（名称、公告、标识、登录页图片）、创作端维护、操作日志。表、查询和迁移在 tables.ts。
// 定制时整包替换：保持 createPlatform 的参数与返回对象不变即可。
export { siteSettingsSchema, siteImageSchema, maintenanceSchema } from "./site";
export type { SiteSettings, SiteImage, SiteImages, SiteSnapshot, Maintenance } from "./site";
export { auditListSchema, auditDetail } from "./audit";
export type { AuditEntry, AuditListOptions } from "./audit";

export type PlatformService = ReturnType<typeof createPlatform>;

// 本模块接口的访问规则（路径相对于模块的接口前缀）：站点标识和登录页图片在登录页就要显示，不用登录；其余只有管理员能调用。
const access = { public: ["GET /logo", "GET /loginImage"], shared: [], user: [], unaudited: [] };

export function createPlatform(dataDirectory: string) {
  return {
    name: "platform",
    access,
    /** 启动时调用：把本模块的表升级到最新；还没有数据源时什么都不做。 */
    async prepare() { await openPlatformStore(dataDirectory); },
    site: createSite(dataDirectory),
    audit: createAudit(dataDirectory),
  };
}
