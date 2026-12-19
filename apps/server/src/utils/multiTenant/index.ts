import type { Request, Response } from "express";
import { cloudStorageRoot } from "@/utils/storage";
import type { Identity } from "./context";
import { verifyCaptcha } from "./accounts";
import { assertUserRequest, dataDirectory, requireAdmin } from "./control";
import { isEnabled, readStartupFile } from "./mode";
import { modules } from "./modules";
import { pinModule, currentModules, requireCapability } from "./registry";
import { accountSettings, userSettings } from "./settings";

// 多租户在宿主里的统一入口（u.multiTenant）。身份服务保留登录、退出和个人设置。
// 注册由当前请求绑定的能力提供。会话、后台状态和总览只合并已启用模块提供的数据。
export { isEnabled, projectsRoot } from "./mode";
export { isReady } from "./ready";
export { currentIdentity, requestIdentity } from "./context";
export { requireAdmin } from "./control";
export { systemUpdate, checkSystemUpdate, applySystemUpdate } from "./systemUpdate";
export { createCaptcha, webAccountFields } from "./accounts";
export { accountSettings, userSettings } from "./settings";
export { readHost, previewHost, enableHost, disableHost, hostPreviewSchema, hostEnableSchema, advanceHostSetup } from "./host";
export { setupStepsSchema } from "./startup";
export { modules } from "./modules";

export async function registerUser(req: Request, res: Response, userName: string, password: string) {
  await verifyCaptcha(req, res, "register");
  const registration = requireCapability<Pick<typeof import("./accounts"), "registerUser">>("account.registration");
  return registration.registerUser(req, res, userName, password);
}

function registrations() { return currentModules()?.registrations ?? []; }
async function moduleSession(user: Identity | null) {
  return Object.assign({}, ...await Promise.all(registrations().map(module => {
    if (module.session) { pinModule(module.name); return module.session(user); }
  }))) as Record<string, unknown>;
}

export async function userSession(req: Request) {
  // 文件存储是否在云端与运行模式一样在启动时确定，页面据此决定怎么选工作目录。
  const cloudStorage = !!cloudStorageRoot();
  // 单机模式不打开多租户数据源，也没有各模块的内容。
  if (!isEnabled()) return { user: null, enabled: false, cloudStorage };
  assertUserRequest(req);
  const user = await modules.identity.authenticate(req);
  return { ...await moduleSession(user), user, enabled: true, cloudStorage };
}

export async function state(req: Request) {
  const user = requireAdmin(req);
  // 后台外观取管理员自己的个人偏好，不读取单机设置。
  const value = userSettings((await accountSettings().read(user.id)).settings).ui;
  const ui = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return {
    ...await moduleSession(user),
    enabled: true,
    user,
    setupSteps: (await readStartupFile(dataDirectory))?.setupSteps ?? [],
    ui: Object.fromEntries(["theme", "language", "primaryColor", "fontScale", "radius"]
      .filter(key => Object.hasOwn(ui, key)).map(key => [key, ui[key]])),
  };
}

// 后台总览：since 是统计“今日”的起点，由页面按管理员所在时区传入。
export async function readOverview(req: Request, since: number) {
  requireAdmin(req);
  return Object.assign({}, ...await Promise.all(registrations().map(module => {
    if (module.overview) { pinModule(module.name); return module.overview(since); }
  }))) as Record<string, unknown>;
}
