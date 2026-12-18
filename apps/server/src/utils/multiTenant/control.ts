import { dirname } from "node:path";
import { z } from "zod";
import type { Request } from "express";
import { useAccounts } from "@toonflow/multi-tenant-scaffold";
export type { HostModule } from "@toonflow/multi-tenant-scaffold/host/control";
import conf from "@/utils/conf";
import { assertAppRequest } from "@/utils/mcp/control";
import { requestIdentity } from "./context";
import type { Identity } from "./context";
import { isEnabled } from "./mode";

export const dataDirectory = dirname(conf.path);
// 身份存储供账号目录与登录适配器共用。
export const accounts = useAccounts(dataDirectory);
export { requestIdentity } from "./context";
export { trackBackground, trackRouteWrite } from "./transfer";

// 账号类接口只接受 Toonflow 页面的请求，规则与其他接口相同（assertAppRequest），这里只换成账号接口的提示。
export function assertUserRequest(req: Request) {
  if (!isEnabled()) throw Object.assign(new Error("多租户尚未开启"), { status: 403 });
  try { assertAppRequest(req); }
  catch { throw Object.assign(new Error("只允许 Toonflow 页面访问账号接口"), { status: 403 }); }
}

// 管理接口只认登录会话里的管理员角色，不接受客户端自报身份。
export function requireAdmin(req: Request): Identity {
  assertUserRequest(req);
  const user = requestIdentity(req);
  if (!user) throw Object.assign(new Error("请先登录 Toonflow"), { status: 401 });
  if (user.role !== "admin") throw Object.assign(new Error("当前账号尚未开放此功能"), { status: 403 });
  return user;
}

export async function accessControl<T>(operation: () => Promise<T>) {
  try { return await operation(); }
  catch (cause) {
    if (cause instanceof z.ZodError) throw cause;
    const failure = (cause && typeof cause === "object" ? cause : {}) as { status?: number; code?: unknown; cause?: { code?: unknown } };
    if (failure.status && failure.status >= 400 && failure.status <= 599) throw cause;
    const code = failure.cause?.code ?? failure.code;
    // ORM 异常可能携带 SQL 参数或连接凭据；只保留诊断码，不向响应及统一错误日志传递原异常。
    throw Object.assign(new Error("多租户数据源访问失败，请检查配置与数据库状态"), {
      status: 503, ...(typeof code === "string" && /^[a-zA-Z0-9_]{1,64}$/.test(code) ? { code } : {}),
    });
  }
}
