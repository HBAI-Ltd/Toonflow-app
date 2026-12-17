import { z } from "zod";
import type { Request, Response } from "express";
import { adminAccountSchema, createSecret, passwordSchema } from "@toonflow/multi-tenant-scaffold";
import type { ListAccountOptions } from "@toonflow/multi-tenant-scaffold";
import type { Identity } from "./context";
import { accessControl, accounts, assertUserRequest, dataDirectory, requestIdentity, requireAdmin } from "./control";
import { drawCaptcha } from "./captcha";
import { isEnabled } from "./mode";

// 身份模块。即使账号管理停用，登录仍然检查账号状态。
function cookie(req: Request, name: string) {
  const values = (req.get("cookie") ?? "").split(";").map(value => value.trim()).filter(value => value.startsWith(`${name}=`));
  return values.length === 1 ? values[0]!.slice(name.length + 1) : "";
}
// 路径已由服务端精确匹配。两个入口各用自己的 Cookie，管理会话只随后台接口请求发送。
function sessionScope(req: Request) {
  const path: string | undefined = req.res?.locals.adminPath;
  return path ? { role: "admin", name: "toonflowAdminSession", path: path + "/api" } as const
    : { role: "user", name: "toonflowWebSession", path: "/" } as const;
}
function cookieOptions(req: Request, path: string) {
  return { httpOnly: true, sameSite: "strict" as const, secure: req.secure || (req.get("origin") ?? req.get("referer"))?.startsWith("https://") === true, path };
}
function setSession(req: Request, res: Response, result: { user: Identity; token: string }) {
  const { role, name, path } = sessionScope(req);
  if (result.user.role !== role) throw Object.assign(new Error("账号或密码错误"), { status: 401 });
  res.cookie(name, result.token, { ...cookieOptions(req, path), maxAge: 8 * 60 * 60 * 1000 });
  return { user: result.user };
}

// 启动参数 TOONFLOW_ADMIN_USER / TOONFLOW_ADMIN_PASSWORD：尚无管理员时创建首个管理员；已有这个管理员时把密码重置为参数里的值（管理员忘记密码时的找回办法）。
async function ensureAdmin() {
  const userName = process.env.TOONFLOW_ADMIN_USER;
  const password = process.env.TOONFLOW_ADMIN_PASSWORD;
  // 密码只在启动时使用一次，不留给后续加载的插件和子进程读取。
  delete process.env.TOONFLOW_ADMIN_USER;
  delete process.env.TOONFLOW_ADMIN_PASSWORD;
  const configured = await accessControl(() => accounts.isConfigured());
  if (!userName || !password) {
    if (!configured) console.warn("[多租户] 尚未创建管理员：请设置 TOONFLOW_ADMIN_USER 与 TOONFLOW_ADMIN_PASSWORD 后重新启动");
    return;
  }
  try {
    if (!configured) {
      await accessControl(() => accounts.setup(userName, password));
      console.log("[多租户] 已创建管理员账号");
      return;
    }
    // ACT: 已有管理员时同一对参数用来找回密码，以启动参数为准：参数一直留在部署配置里时，界面上改过的管理员密码会在下次启动被改回。
    const result = await accessControl(() => accounts.resetAdminPassword(userName, password));
    if (result === "reset") console.log("[多租户] 已按启动参数重置管理员密码，原有登录全部失效");
    else if (result === "notAdmin") console.warn("[多租户] TOONFLOW_ADMIN_USER 不是已有的管理员账号，未创建也未重置任何账号");
  } catch (cause) {
    if (!(cause instanceof z.ZodError)) throw cause;
    throw new Error("TOONFLOW_ADMIN_USER 须为 1–64 个字符且不含空白，TOONFLOW_ADMIN_PASSWORD 须为 8–128 个字符");
  }
}

/** 启动时调用，在各模块之前：升级账号的表，再按启动参数创建首个管理员或重置管理员密码（第一次启动时数据库在这一步才建出来）。 */
export async function prepareAccounts() {
  await accounts.prepare();
  await ensureAdmin();
}

/** 认出请求的账号；没有登录或会话失效时返回 null。单机模式没有账号。 */
export async function authenticate(req: Request): Promise<Identity | null> {
  if (!isEnabled()) return null;
  const { name, role } = sessionScope(req);
  return accessControl(() => accounts.authenticateWeb(cookie(req, name), role));
}

/** 页面长连接与后续请求必须来自同一个成员登录会话。 */
export function sameMemberSession(page: Request, req: Request) {
  const token = cookie(page, "toonflowWebSession");
  return !!token && token === cookie(req, "toonflowWebSession");
}

/** 登录页据此决定是否显示注册入口。 */
export function registrationEnabled() {
  return accessControl(() => accounts.registrationEnabled());
}

export const webAccountFields = { userName: adminAccountSchema, password: passwordSchema, captcha: z.string().regex(/^[a-zA-Z]{4}$/) };
const captchaSecret = createSecret(dataDirectory);
const captchaLifetime = 5 * 60 * 1000;

function captchaScope(req: Request, action: "login" | "register") {
  assertUserRequest(req);
  const prefix = req.res?.locals.adminPath ?? "";
  if (prefix && action === "register") throw Object.assign(new Error("接口不存在"), { status: 404 });
  const path = `${prefix}/api/multiTenant/${action}`;
  return { options: cookieOptions(req, path), purpose: "captcha:" + path };
}

export async function createCaptcha(req: Request, res: Response, action: "login" | "register") {
  const { options, purpose } = captchaScope(req, action);
  const { answer, svg } = drawCaptcha();
  const token = await captchaSecret.seal({ answer, expiresAt: Date.now() + captchaLifetime }, purpose);
  res.cookie("toonflowCaptcha", token, { ...options, maxAge: captchaLifetime, encode: String });
  return svg;
}

// ACT: 用站点密钥加密短期 Cookie，各实例无需保存验证码。提交后清除浏览器的 Cookie，过期前不做全站核销。
export async function verifyCaptcha(req: Request, res: Response, action: "login" | "register") {
  const { options, purpose } = captchaScope(req, action);
  res.clearCookie("toonflowCaptcha", options);
  const value = await captchaSecret.open(cookie(req, "toonflowCaptcha"), purpose).catch(() => undefined);
  if (!value || Number(value.expiresAt) <= Date.now() || value.answer !== req.body.captcha.toUpperCase()) {
    throw Object.assign(new Error("图形验证码错误或已失效，请重新输入"), { status: 400 });
  }
}

// 本人修改密码后旧会话全部失效，这里把新会话写回当前浏览器。
export async function changeOwnPassword(req: Request, res: Response, currentPassword: string, newPassword: string) {
  assertUserRequest(req);
  const user = requestIdentity(req);
  if (!user) throw Object.assign(new Error("请先登录 Toonflow"), { status: 401 });
  const result = await accessControl(() => accounts.changePassword(user.id, currentPassword, newPassword));
  return setSession(req, res, result);
}

export async function registerUser(req: Request, res: Response, userName: string, password: string) {
  assertUserRequest(req);
  const result = await accessControl(() => accounts.register(userName, password));
  return setSession(req, res, result);
}

export async function loginUser(req: Request, res: Response, userName: string, password: string) {
  await verifyCaptcha(req, res, "login");
  const result = await accessControl(() => accounts.loginWeb(userName, password, sessionScope(req).role));
  return setSession(req, res, result);
}

export async function logoutUser(req: Request, res: Response) {
  assertUserRequest(req);
  const { name, role, path } = sessionScope(req);
  await accessControl(() => accounts.logoutWeb(cookie(req, name), role));
  res.clearCookie(name, cookieOptions(req, path));
  return { user: null };
}

/** 成员账号列表：后台各页面里的账号列表骨架用它。 */
export async function listAccounts(req: Request, query: ListAccountOptions) {
  requireAdmin(req);
  return accessControl(() => accounts.list(query));
}

export default {
  name: "identity",
  access: { public: [], shared: [], user: [], unaudited: [] },
  hostAccess: {
    public: ["GET /api/multiTenant/captcha", "POST /api/multiTenant/login", "POST /api/multiTenant/logout"],
    shared: ["POST /api/multiTenant/password", "GET /api/settings/get", "PUT /api/settings/save"],
    admin: ["/api/multiTenant/accounts/*"], unaudited: ["/api/settings/save"],
  },
  prepare: async () => {},
} satisfies import("./control").HostModule;
