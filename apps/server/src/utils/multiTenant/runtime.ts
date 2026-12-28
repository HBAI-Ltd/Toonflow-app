import express from "express";
import type { Request, Response, NextFunction } from "express";
import { posix } from "node:path";
import { z } from "zod";
import { getAppOrigin } from "@/utils/mcp/control";
import { prepareFileWrites } from "@/utils/workspace/writeStore";
import { accessControl, accounts, dataDirectory } from "./control";
import { readSetupPrompts } from "./inventory";
import { setupStepsSchema, updateStartupFile } from "./startup";
import { ensureModulePlan, startModules } from "./release";
import { pinModule, pinRoute, currentModules, hasCapability, isModuleActive, withModules, type Snapshot } from "./registry";
import { databaseWriteBlock } from "@/utils/database/settings";
import { storageWriteBlock } from "@/utils/storage/settings";
import { trackHandler, trackWrite } from "./transfer";
import { admitWrite, deploymentBlock } from "./deployment";
import { runWithIdentity } from "./context";
import type { Identity } from "./context";
import { isEnabled } from "./mode";
import { modules } from "./modules";

function accessPath(req: Request) {
  const raw = req.path;
  let decoded: string;
  try { decoded = decodeURIComponent(raw); }
  catch { throw Object.assign(new Error("请求路径无效"), { status: 400 }); }
  const normalized = posix.normalize(decoded.replaceAll("\\", "/"));
  const protectedPath = /^\/(api|mcp|a2a)(?:\/|$|%)/i;
  if (![raw, decoded, normalized].some(path => protectedPath.test(path))) return null;
  // Express 路由默认忽略大小写、接受尾斜线；接口路径不需要编码、反斜线或点目录，拒绝歧义再按同一规则授权。
  if (raw !== decoded || /[^\x21-\x7e]|\\/.test(raw) || raw.includes("//") || raw.split("/").some(part => part === "." || part === "..")) {
    throw Object.assign(new Error("请求路径无效"), { status: 400 });
  }
  return decoded.toLowerCase().replace(/\/+$/, "");
}

// 启动参数 TOONFLOW_ADMIN_USER / TOONFLOW_ADMIN_PASSWORD：尚无管理员时创建首个管理员；已有这个管理员时把密码重置为参数里的值（管理员忘记密码时的找回办法）。
async function prepareAccounts(webRoot: string) {
  await accounts.prepare();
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
  // 先校验部署清单，只有创建首个管理员时才初始化引导，找回密码不重开。
  const steps = configured ? [] : setupStepsSchema.parse((await readSetupPrompts(webRoot)).afterLogin);
  try {
    if (!configured) {
      await accessControl(() => accounts.setup(userName, password));
      if (steps.length) await updateStartupFile(dataDirectory, saved => ({
        mode: "standalone", ...saved, setupSteps: saved?.setupSteps ?? steps,
      }));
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

export async function prepareMultiTenant(webRoot: string) {
  if (!isEnabled()) return;
  await prepareAccounts(webRoot);
  await prepareFileWrites(dataDirectory);
  return startModules(webRoot, dataDirectory);
}

export async function multiTenantAccess(req: Request, res: Response, next: NextFunction) {
  if (!isEnabled()) return next();
  const path = accessPath(req);
  if (path === null) return next();
  return trackHandler(req, dispatch(req, res, next, path));
}

async function dispatch(req: Request, res: Response, next: NextFunction, path: string) {
  const request = { path, method: req.method };
  const probe = req.method === "GET" && path === "/api/multitenant/ready";
  const status = probe || req.method === "GET" && ["/api/multitenant/database/get", "/api/storage/get", "/api/multitenant/session"].includes(path);
  const reason = deploymentBlock();
  if (reason && !status) throw Object.assign(new Error(reason), { status: 503 });
  // 普通读取先追上已提交的清单，再判断公开回调和访问权限。探活和迁移中的状态通道不依赖模块刷新。
  const read = ["GET", "HEAD", "OPTIONS"].includes(req.method);
  if (read && !probe && !reason) {
    await ensureModulePlan();
    if (res.destroyed) return;
  }
  const initial = currentModules();
  if (!initial) throw Object.assign(new Error("模块尚未启动"), { status: 503 });
  // 同时接受 GET 和 POST 的公开回调也可能提交数据。开始迁移到重启之前一并暂停。
  const callback = req.method === "GET" && initial.access.isPublic(request) && initial.access.isPublic({ path, method: "POST" });
  if (callback || !read) {
    const blocked = req.app.locals.multiTenant.restarting ? "站点正在更新，请稍后再操作" : databaseWriteBlock() ?? storageWriteBlock();
    if (blocked) throw Object.assign(new Error(blocked), { status: 503 });
    const adminSession = res.locals.adminPath && (path === "/api/multitenant/login" || path === "/api/multitenant/logout");
    let revision: string | undefined;
    // 只有加入、转发、离开不持久化。画布提交和其他文件写入一样参与停写保护。
    if (!/^\/api\/collab\/(join|send|leave)$/.test(path)) {
      trackWrite(req, res);
      revision = await admitWrite(initial.plan.site);
    }
    // 上一次操作可能落在另一进程。先追上已提交的修订，再为请求固定快照，绝不重放业务写入。
    if (!adminSession) await ensureModulePlan(revision);
    if (res.destroyed) return;
  }
  return withModules(res, snapshot => authorize(req, res, next, path, snapshot));
}

async function authorize(req: Request, res: Response, next: NextFunction, path: string, { access, registrations }: Snapshot) {
  const request = { path, method: req.method };
  pinRoute(request);
  if (path.startsWith("/api/multitenant/modules/") && access.isPublic(request)) return next();
  // 缺少身份或数据驱动时不得降级成本机账号、单机设置或默认数据源。
  if (!isModuleActive("identity") || !isModuleActive("dbDriver")) {
    throw Object.assign(new Error("账号服务暂不可用"), { status: 503 });
  }
  await modules.dbDriver.assertReady();
  const needs = (key: "requiresFiles" | "requiresWorkspace") => registrations.some(module =>
    module[key]?.some(prefix => path === prefix || path.startsWith(prefix + "/")));
  if (/^\/api\/(workspaces|assets|agent|ai)(\/|$)/.test(path) || needs("requiresFiles")) {
    await modules.fileDriver.assertReady();
  }
  if (!hasCapability("workspace.projects") && (/^\/api\/(workspaces|agent)(\/|$)/.test(path) || needs("requiresWorkspace"))) {
    throw Object.assign(new Error("工作区暂不可用"), { status: 503 });
  }
  if (/^\/api\/(agent|ai\/(generate|media\/generate))(\/|$)/.test(path)) {
    await modules.execution.assertReady();
  }
  if (access.isPublic(request)) return next();
  // 只公开了部分方法的路径（例如支付通知只收 GET、POST），其余方法谁都不能用：在认账号之前拒绝，所以不按角色给提示，也不记操作日志。
  const allowedMethods = access.methodNotAllowed(request);
  if (allowedMethods) {
    res.set("Allow", allowedMethods.join(", "));
    throw Object.assign(new Error("这个地址不支持这种请求方式"), { status: 405 });
  }
  const user = await modules.identity.authenticate(req);
  if (!user) throw Object.assign(new Error("请先登录 Toonflow"), { status: 401 });
  res.locals.multiTenantUser = user;
  if (access.audited(request, user.role)) for (const module of registrations) {
    if (module.audit) { pinModule(module.name); module.audit(req, res, user, request.path); }
  }
  // 创作端维护等：被挡住的请求返回 503，页面收到这个标记后重新加载，显示维护页。已经在服务端运行的生成任务不中断。
  if (access.blockedByMaintenance(request, user.role)) {
    for (const module of registrations) {
      if (!module.suspension) continue;
      pinModule(module.name);
      const message = await module.suspension();
      if (message === undefined) continue;
      res.set("x-toonflow-maintenance", "1");
      throw Object.assign(new Error(message), { status: 503 });
    }
  }
  // 多租户的跨站防护就在这里：写请求一律核对同主机来源，加上 SameSite=Strict 的登录 Cookie；x-toonflow-workspace 只是单机的本机标记（见 assertAppRequest）。
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) getAppOrigin(req);
  const decision = access.authorize(request, user.role);
  if (!decision.allowed) throw Object.assign(new Error(decision.message), { status: 403 });
  return runWithIdentity(user, next);
}

const rawText = express.text({ type: () => true, limit: "1mb" });
export function moduleParser(req: Request, res: Response, next: NextFunction) {
  const current = currentModules();
  if (!current) return next();
  const path = req.path.toLowerCase();
  for (const item of current.registrations) {
    if (!item.rawTextPath) continue;
    const prefix = ("/api/multiTenant/" + item.name + item.rawTextPath).toLowerCase();
    if (path === prefix || path.startsWith(prefix + "/")) return rawText(req, res, next);
  }
  next();
}

export async function moduleHandler(req: Request, res: Response, next: NextFunction) {
  if (res.destroyed) return;
  const snapshot = currentModules();
  if (!snapshot) return next();
  const prefix = snapshot.access.owner({ path: req.path.toLowerCase().replace(/\/+$/, ""), method: req.method });
  const slot = prefix?.split("/").at(-1);
  if (slot) pinModule(slot);
  const adapter = slot ? snapshot.bindings.get(slot)?.adapter : undefined;
  const handler = adapter?.default.handle;
  if (handler && (await trackHandler(req, handler(req, res)) || res.headersSent)) return;
  if (res.destroyed) return;
  if (adapter?.router) return adapter.router(req, res, next);
  next();
}

// 登录、退出是公开接口，入口不认账号、也不记日志：由这两个接口认出账号后调用，管理员的照常记操作日志。
// 不传账号时按当前会话认（退出前调用）。ACT: 登录失败时认不出操作人，不记。
export async function auditAccount(req: Request, res: Response, user?: Identity | null) {
  if (!isEnabled()) return;
  const snapshot = currentModules();
  if (!snapshot) return;
  const { access, registrations } = snapshot;
  const account = user === undefined ? await modules.identity.authenticate(req).catch(() => null) : user;
  const request = { path: req.baseUrl.toLowerCase(), method: req.method };
  if (account && access.audited(request, account.role)) for (const module of registrations) {
    if (module.audit) { pinModule(module.name); module.audit(req, res, account, request.path); }
  }
}
