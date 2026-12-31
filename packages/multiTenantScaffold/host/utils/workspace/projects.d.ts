import type { Request } from "express";
import type { EventPermit } from "../../registry";

export type ProjectRegistry = {
  /** 文件正式提交前在同一个事务中锁定项目登记，核对当前归属、共享权限和项目状态。 */
  verifyWrite(transaction: unknown, userId: string, projectId: string, directory?: string): Promise<void>;
  /** 本人未删除的项目和个人素材库，供空间策略核算用量。 */
  directories(userId: string): Promise<string[]>;
  /** 个人素材库独立于项目和团队，使用登录成员的账号编号。 */
  assetDirectory(userId: string): Promise<string>;
  withAssetLease<T>(userId: string, change: (verify: () => Promise<void>) => Promise<T>): Promise<T>;
  /** 新建或克隆项目前调用：确认请求来自已登录账号的应用页面。 */
  assertRequest(req: Request): void;
  /** 按项目编号核对本人或共享权限，未授权与项目不存在都返回 404。 */
  find(req: Request, id: string): Promise<{ id: string; name: string; directory: string; ownerUserId: string; shared: boolean }>;
  /** 克隆用：在当前账号名下建好项目文件夹（名称被占用时自动加编号），还不登记。 */
  prepareFolder(req: Request, name: string): Promise<{ name: string; directory: string }>;
  /** 把已经建好文件夹、写完文件的项目登记到当前账号名下。 */
  register(req: Request, id: string, name: string, verify?: (transaction: unknown) => Promise<void>): Promise<{ id: string; name: string }>;
};
export type WriteChange = ({ bytes: number } | { source: string }) & { replace?: string; target?: string; project?: string };
export function projectRegistry(): ProjectRegistry;
export function assertStorageAvailable(req: Request): Promise<void>;
/** 管理员代成员导入或恢复项目时，分别传入已认证的操作人和占用空间的项目所有者。 */
export function beginWorkspaceWrite(change: WriteChange, userId?: string, ownerUserId?: string): Promise<EventPermit | undefined>;
