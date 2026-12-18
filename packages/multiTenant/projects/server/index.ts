import { projects } from "./projectStore";
import type { Request } from "express";
import type { ListProjectOptions } from "../index";
import { beginWorkspaceWrite } from "@toonflow/multi-tenant-scaffold/host/utils/workspace/projects";
import { accessControl, requireAdmin, type HostModule } from "@toonflow/multi-tenant-scaffold/host/control";
import { getCapability, notifyEvent } from "@toonflow/multi-tenant-scaffold/host/registry";

type StorageUsage = { directorySizeOf(path: string): Promise<number> };
const policy = () => getCapability<StorageUsage>("storage.usage");

export async function listAllProjects(req: Request, options: ListProjectOptions, includeSize: boolean) {
  requireAdmin(req);
  const measure = policy()?.directorySizeOf;
  const page = await accessControl(() => projects.listAll(options, includeSize ? measure : undefined));
  return { ...page, sizeAvailable: !!measure };
}

export async function restoreProject(req: Request, id: string) {
  const admin = requireAdmin(req);
  const project = await accessControl(() => projects.get(id));
  const source = project?.deletedAt && projects.location(project);
  const finish = source && project ? await beginWorkspaceWrite({ source, project: id }, admin.id, project.ownerUserId) : undefined;
  let restored = false;
  try {
    await accessControl(() => projects.restore(id, finish?.verify, project?.ownerUserId));
    restored = true;
  } finally {
    await finish?.(restored);
    await notifyEvent("workspace.changed", { userId: project?.ownerUserId });
  }
}

// 彻底删除：只对回收站里的项目生效，项目文件、生成任务记录和登记一起删掉。
export async function purgeProject(req: Request, id: string) {
  requireAdmin(req);
  await accessControl(() => projects.purge(id));
}

export default {
  requiresFiles: ["/api/multitenant/projects"],
  name: projects.name, access: projects.access, prepare: () => projects.prepare(),
} satisfies HostModule;
