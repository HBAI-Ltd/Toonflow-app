import { createAccessPolicy } from "@toonflow/multi-tenant-scaffold";
import type { HostAccess } from "@toonflow/multi-tenant-scaffold";
import type { HostModule } from "./control";

// 仅保留运行模式、就绪状态、站点会话及分发协议；业务接口的访问规则与模块在同一份快照内切换。
const host: HostAccess = {
  public: ["GET /api/multiTenant/ready", "GET /api/multiTenant/session", "GET /api/multiTenant/modules/manifest", "GET /api/multiTenant/modules/web"],
  admin: ["GET,POST /api/multiTenant/modules/control", "/api/multiTenant/state", "/api/multiTenant/overview", "/api/multiTenant/host/*"],
  shared: [], user: [], denied: [], unaudited: ["POST /api/multiTenant/host/preview"],
};
export function moduleAccess(registrations: HostModule[]) {
  const collect = (name: keyof HostAccess) => [...host[name], ...registrations.flatMap(module => module.hostAccess?.[name] ?? [])];
  return createAccessPolicy({
    modules: registrations.map(module => ({ prefix: `/api/multiTenant/${module.name}`, rules: module.access, host: module.hostAccess })),
    host: { public: collect("public"), admin: collect("admin"), shared: collect("shared"), user: collect("user"), denied: collect("denied"), unaudited: collect("unaudited") },
  });
}
