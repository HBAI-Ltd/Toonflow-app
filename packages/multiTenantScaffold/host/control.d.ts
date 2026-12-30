import type { Request, Response } from "express";
import type { HostAccess, ModuleService } from "../index";
import type { SetupValues } from "../extension";
import type { MemberApproval } from "../member/ui";
import type { Identity } from "./context";
import type { EventHook } from "./registry";

export const dataDirectory: string;
export function requestIdentity(req: Request): Identity | undefined;
export function assertUserRequest(req: Request): void;
export function requireAdmin(req: Request): Identity;
export function accessControl<T>(operation: () => Promise<T>): Promise<T>;
export function trackBackground<T>(job: Promise<T>): Promise<T>;
/** 仅用于不再调用 next 的末端路由，连接断开后仍等处理器完成再允许迁移。 */
export function trackRouteWrite(handler: (req: Request, res: Response) => Promise<void>): (req: Request, res: Response) => Promise<void>;

export type HostModule = ModuleService & {
  setup?(values: SetupValues): Promise<void>;
  memberBase?: string;
  memberFeatures?: readonly string[];
  memberUi?: MemberApproval;
  disableNotice?: string;
  emits?: readonly string[];
  events?: readonly EventHook[];
  hostAccess?: Partial<HostAccess>;
  rawTextPath?: string;
  syncPluginPaths?: readonly string[];
  requiresFiles?: readonly string[];
  requiresWorkspace?: readonly string[];
  handle?(req: Request, res: Response): Promise<boolean>;
  beforeUnload?(): Promise<void>;
  /** 仅在版本生效且宿主允许写入时定期执行一批工作。任务须有界，跨实例由模块自行领取。 */
  background?(): Promise<void>;
  dispose?(): void | Promise<void>;
  probe?(): Promise<void>;
  session?(user: Identity | null): Promise<Record<string, unknown>>;
  overview?(since: number): Promise<Record<string, unknown>>;
  suspension?(): Promise<string | undefined>;
  audit?(req: Request, res: Response, user: Identity, path: string): void;
};
