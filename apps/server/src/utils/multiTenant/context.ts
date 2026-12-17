import { AsyncLocalStorage } from "node:async_hooks";
import type { Request } from "express";

// 多租户下的登录身份，宿主自己的定义：创作功能的代码只认这里。
// 从请求里认出账号（登录会话）在 accounts.ts，用的是基座的账号服务。
export type Identity = { id: string; userName: string; role: "admin" | "user" };

const identityContext = new AsyncLocalStorage<Identity>();

export function currentIdentity() { return identityContext.getStore(); }

export function runWithIdentity(identity: Identity, operation: () => void) {
  return identityContext.run(identity, operation);
}

/** 入口中间件校验登录会话后记下的账号。 */
export function requestIdentity(req: Request): Identity | undefined {
  return req.res?.locals.multiTenantUser;
}

/** 接入点没有模块接上时的统一报错：这个站点没有装对应的模块。 */
export function moduleMissing(): never {
  throw Object.assign(new Error("当前站点没有开启此功能"), { status: 501 });
}
