import { createAuth } from "../index";
import { registrationEnabled, registerUser } from "@toonflow/multi-tenant-scaffold/host/accounts";
import type { Request } from "express";
import { accessControl, dataDirectory, requireAdmin } from "@toonflow/multi-tenant-scaffold/host/control";
import type { HostModule } from "@toonflow/multi-tenant-scaffold/host/control";

export { registerUser };
const auth = createAuth(dataDirectory);

// 账号管理模块的 HTTP 适配：管理员新增成员账号、启用或禁用、重置密码、开关自助注册。业务规则在 auth 子包（能力来自基座的账号）。
export async function createUser(req: Request, userName: string, password: string) {
  requireAdmin(req);
  return accessControl(() => auth.createUser(userName, password));
}

export async function setUserDisabled(req: Request, id: string, disabled: boolean) {
  requireAdmin(req);
  return accessControl(() => auth.setUserDisabled(id, disabled));
}

export async function resetUserPassword(req: Request, id: string, password: string) {
  requireAdmin(req);
  return accessControl(() => auth.resetUserPassword(id, password));
}

export async function setRegistrationEnabled(req: Request, registrationEnabled: boolean) {
  requireAdmin(req);
  return { registrationEnabled: await accessControl(() => auth.setRegistrationEnabled(registrationEnabled)) };
}

export default {
  name: auth.name, access: auth.access, prepare: () => auth.prepare(),
  hostAccess: { public: ["POST /api/multiTenant/register"] },
  session: async () => ({ registrationEnabled: await registrationEnabled() }),
  // 后台总览：成员数、已禁用数与今日新增。
  overview: since => accessControl(() => auth.overview(since)),
} satisfies HostModule;
