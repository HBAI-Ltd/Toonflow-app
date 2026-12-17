// 公开运行时不能引入数据库、构建工具或宿主内部实现。浏览器与服务端均可引用。
import type { MemberUi } from "./member/types";

export type { AdminModule, AdminRequest, AdminMenuItem, AdminAccount, AdminUser } from "./admin/types";
export type { UserModule, MemberIndicator, UserRequest, MemberContext, MemberMount, MemberGuard, MemberDecision, MemberUi, AccountSectionProps } from "./member/types";
export type { MemberPoint, MemberAction, MemberApproval, MemberData } from "./member/ui";
export { memberActions, memberPoints } from "./member/ui";

type Fields = Readonly<Record<string, string | number | boolean>>;
export type TenantHost = Readonly<{ hostApi: 1; slot: string; version: string; packageId: string; scope: string }>;
export type ExtensionRequest = Readonly<{ path: string; userId: string; role: "admin" | "user" } &
  ({ method: "GET" } | { method: "POST"; body: Fields })>;
export type TenantEvent = Readonly<{ name: string; phase: "before" | "committed" | "failed"; data: Fields }>;
export type TenantDecision = { allow: boolean; message?: string };
type Awaitable<T> = T | Promise<T>;
export type TenantServer = {
  handle?(request: ExtensionRequest): unknown;
  onEvent?(event: TenantEvent): Awaitable<TenantDecision | void>;
  prepare?(): Awaitable<void>;
  probe?(): Awaitable<void>;
  beforeUnload?(): Awaitable<void>;
  dispose?(): Awaitable<void>;
};

export function defineTenantServer(create: (host: TenantHost) => Awaitable<TenantServer>) {
  return async (host: TenantHost) => ({ ...await create(host), apiVersion: 1 as const, slot: host.slot });
}

export type TenantActivate = (context: {
  entry: Readonly<{ slot: string; version: string; packageId: string }>;
  signal: AbortSignal;
  ui?: MemberUi;
  events: {
    on(name: string, listener: (fields: Fields) => Awaitable<void>, order?: number): () => void;
    emit(topic: string, fields?: Fields): void;
  };
  onDispose(cleanup: () => void): void;
}) => void | (() => void);
