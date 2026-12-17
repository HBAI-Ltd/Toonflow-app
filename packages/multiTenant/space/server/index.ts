import { hasActiveTasks } from "@toonflow/multi-tenant-scaffold/host/utils/media/tasks";
import { hasActiveAgentRuns } from "@toonflow/multi-tenant-scaffold/host/agent/runtime/sessions";
import { createSpace } from "../index";
import type { Request } from "express";
import { accessControl, assertUserRequest, requestIdentity, requireAdmin, dataDirectory } from "@toonflow/multi-tenant-scaffold/host/control";
import type { HostModule } from "@toonflow/multi-tenant-scaffold/host/control";
import type { Identity } from "@toonflow/multi-tenant-scaffold/host/context";
import { projectRegistry, type WriteChange } from "@toonflow/multi-tenant-scaffold/host/utils/workspace/projects";
import { isEnabled } from "@toonflow/multi-tenant-scaffold/host/mode";

const space = createSpace(dataDirectory, { directories: userId => projectRegistry().directories(userId) });

function requireUser(req: Request): Identity {
  if (!isEnabled()) throw Object.assign(new Error("多租户尚未开启"), { status: 403 });
  const user = requestIdentity(req);
  if (!user) throw Object.assign(new Error("请先登录 Toonflow"), { status: 401 });
  if (user.role !== "user") throw Object.assign(new Error("超级管理员账号只能使用管理后台"), { status: 403 });
  return user;
}

// 工作区只在空间策略已注册时调用。
export const directorySizeOf = space.directorySizeOf;
let pendingWrites = 0;
export async function beginWrite(userId: string, change: WriteChange) {
  pendingWrites++;
  let started = false;
  try {
    const finish = await accessControl(() => space.beginWrite(userId, change));
    if (!finish) return;
    started = true;
    const release = async () => {
      try { await accessControl(finish); }
      finally { pendingWrites--; }
    };
    return Object.assign(release, { verify: finish.verify });
  } finally {
    if (!started) pendingWrites--;
  }
}

// 成员查看自己的空间：已用字节数（不含回收站）与上限，只能读本人的。
export async function readOwnStorage(req: Request) {
  assertUserRequest(req);
  const user = requireUser(req);
  return accessControl(() => space.userStorage(user.id));
}

// 管理员查看某个成员的空间：已用字节数（不含回收站）与上限；不存在或不是成员的账号 404，与保存一致。
export async function readUserStorage(req: Request, id: string) {
  requireAdmin(req);
  return accessControl(() => space.userStorage(id));
}

// 管理员给成员单独设置空间上限；limit 为 null 时恢复使用默认上限。
export async function setUserStorageLimit(req: Request, id: string, limit: number | null) {
  requireAdmin(req);
  return accessControl(() => space.setStorageLimit(id, limit));
}

// 后台空间管理列表里的“空间上限”一列：默认上限，以及这一页账号里单独设置过的。
export async function listUserStorageLimits(req: Request, userIds: string[]) {
  requireAdmin(req);
  return accessControl(() => space.storageLimits(userIds));
}

// 默认空间上限：没有单独设置的账号都用它。
export async function readDefaultStorageLimit(req: Request) {
  requireAdmin(req);
  return accessControl(() => space.defaultStorageLimit());
}

export async function setDefaultStorageLimit(req: Request, limit: number) {
  requireAdmin(req);
  return accessControl(() => space.setDefaultStorageLimit(limit));
}

export default {
  requiresFiles: ["/api/multitenant/space"],
  requiresWorkspace: ["/api/multitenant/space/own/storage"],
  memberFeatures: ["workspace.storage"],
  name: space.name, access: space.access, prepare: () => space.prepare(),
  events: [
    { event: "workspace.check", order: 100, before: data => accessControl(() => space.assertStorageAvailable(data.ownerUserId as string)) },
    {
      event: "workspace.write", order: 100,
      async before(data) {
        const finish = await beginWrite(data.ownerUserId as string, data.change as WriteChange);
        if (finish) return { verify: finish.verify, finish };
      },
    },
  ],
  async beforeUnload() {
    if (pendingWrites || hasActiveTasks() || hasActiveAgentRuns()) {
      throw Object.assign(new Error("还有文件、生成或对话正在写入，请稍后再切换空间管理"), { status: 409 });
    }
  },
} satisfies HostModule;
