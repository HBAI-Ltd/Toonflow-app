import { prepareProjectSchema } from "../index";
import { projects } from "./projectStore";
import type { Request } from "express";
import { mkdir } from "@toonflow/file";
import { assertStorageAvailable, type ProjectRegistry } from "@toonflow/multi-tenant-scaffold/host/utils/workspace/projects";
import type { Identity } from "@toonflow/multi-tenant-scaffold/host/context";
import { dataDirectory, accessControl, assertUserRequest, requestIdentity } from "@toonflow/multi-tenant-scaffold/host/control";
import type { HostModule } from "@toonflow/multi-tenant-scaffold/host/control";
import { isEnabled, projectsRoot } from "@toonflow/multi-tenant-scaffold/host/mode";
import { notifyEvent, runEvent } from "@toonflow/multi-tenant-scaffold/host/registry";

// 只有成员能操作自己的工作区，后台管理模块停用也不影响这里的身份校验。
function requireUser(req: Request): Identity {
  if (!isEnabled()) throw Object.assign(new Error("多租户尚未开启"), { status: 403 });
  const user = requestIdentity(req);
  if (!user) throw Object.assign(new Error("请先登录 Toonflow"), { status: 401 });
  if (user.role !== "user") throw Object.assign(new Error("超级管理员账号只能使用管理后台"), { status: 403 });
  return user;
}

// 新建项目前先确认请求来自已登录账号的应用页面，再去创建文件夹。
function assertProjectRequest(req: Request) {
  assertUserRequest(req);
  requireUser(req);
}

// 成员新建项目：文件夹建在「项目存储位置/账号编号/项目名」，名称被占用时自动加编号，建好就登记。没给名称时叫“未命名项目”。
export async function createOwnProject(req: Request, name?: string) {
  assertProjectRequest(req);
  await assertStorageAvailable(req);
  const user = requireUser(req);
  // 云端存储的项目根不在启动时建，这里补上；已经存在时什么都不做。
  await mkdir(projectsRoot(), { recursive: true });
  const result = await runEvent("project.create", { userId: user.id }, () => accessControl(() => projects.create(user.id, name)));
  await notifyEvent("workspace.changed", { userId: user.id });
  return result;
}

export async function listProjects(req: Request) {
  assertUserRequest(req);
  const user = requireUser(req);
  return accessControl(() => projects.list(user.id));
}

// 克隆：先在本人名下建好文件夹，写完文件再登记。
async function prepareProjectFolder(req: Request, name: string) {
  assertUserRequest(req);
  const user = requireUser(req);
  await mkdir(projectsRoot(), { recursive: true });
  return accessControl(() => projects.prepareFolder(user.id, name));
}

async function registerProject(req: Request, id: string, name: string, verify?: (transaction: unknown) => Promise<void>) {
  assertUserRequest(req);
  const user = requireUser(req);
  const result = await accessControl(() => projects.register(user.id, id, name, verify));
  await notifyEvent("workspace.changed", { userId: user.id });
  return result;
}

export async function renameProject(req: Request, id: string, name: string) {
  assertUserRequest(req);
  const user = requireUser(req);
  return runEvent("project.rename", { userId: user.id, projectId: id }, () => accessControl(() => projects.rename(user.id, id, name)));
}

// 仅项目本人或仍获队长共享的成员可以进入。真实目录和空间归属只留在服务端。
async function findProject(req: Request, id: string) {
  const user = requireUser(req);
  const project = await accessControl(() => projects.accessProject(user.id, id));
  return { id: project.id, name: project.name, directory: projects.location(project), ownerUserId: project.ownerUserId, shared: project.ownerUserId !== user.id };
}

// 成员删除自己的项目：移入回收站，文件原位保留。
export async function removeOwnProject(req: Request, id: string) {
  assertUserRequest(req);
  const user = requireUser(req);
  await runEvent("project.trash", { userId: user.id, projectId: id }, () => accessControl(() => projects.trash(user.id, id)));
  await notifyEvent("workspace.changed", { userId: user.id });
}

// 成员的工作区不随后台“项目管理”模块下线。只放行已经接入归属校验的成员操作。
const collabRoutes = ["GET /api/events", "POST /api/collab/join", "POST /api/collab/send", "POST /api/collab/leave"];
export const workspaceAccess = {
  user: [
    "/api/workspaces/*",
    ...collabRoutes,
    "POST /api/collab/commit",
    "GET /api/assets/list",
    "GET /api/assets/read",
    "POST /api/assets/mkdir",
    "POST /api/assets/rename",
    "POST /api/assets/mark",
    "PUT /api/assets/save",
    "DELETE /api/assets/remove",
    "GET /api/multiTenant/projects/own/list",
    "POST /api/multiTenant/projects/own/create",
    "POST /api/multiTenant/projects/own/rename",
    "POST /api/multiTenant/projects/own/remove",
  ],
  unaudited: collabRoutes,
  denied: ["/api/workspaces/files/reveal", "/api/workspaces/list", "/api/workspaces/selectDirectory", "/api/assets/remotes/*"],
};

const registry = {
  directories: projects.directories, assetDirectory: projects.assetDirectory, withAssetLease: projects.withAssetLease,
  verifyWrite: projects.verifyWrite, assertRequest: assertProjectRequest, find: findProject, prepareFolder: prepareProjectFolder, register: registerProject,
};
export const ownership = { location: projects.location, sharedProjects: projects.sharedProjects, setSharing: projects.setSharing, payer: projects.payer };
export function workspaceRegistry(): ProjectRegistry { return registry; }

export default {
  emits: ["workspace.check", "workspace.write", "workspace.mutate", "workspace.changed", "project.create", "project.rename", "project.trash"],
  name: "workspace",
  memberBase: "/api/multiTenant/projects/own",
  requiresFiles: ["/api/multitenant/projects/own", "/api/collab/commit"],
  prepare: () => prepareProjectSchema(dataDirectory),
  access: { public: [], user: [], shared: [], unaudited: [] },
  hostAccess: workspaceAccess,
} satisfies HostModule;
