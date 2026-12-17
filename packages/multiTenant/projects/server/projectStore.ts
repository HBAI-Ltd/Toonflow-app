import { createProjects } from "../index";
import { hasRunningTasks, removeProjectTasks } from "@toonflow/multi-tenant-scaffold/host/utils/media/tasks";
import { hasActiveAgentSessions } from "@toonflow/multi-tenant-scaffold/host/agent/runtime/sessions";
import { projectsRoot } from "@toonflow/multi-tenant-scaffold/host/mode";
import { dataDirectory } from "@toonflow/multi-tenant-scaffold/host/control";
import { getCapability } from "@toonflow/multi-tenant-scaffold/host/registry";
import type { createGroups } from "../groups";

// 工作区登记：项目文件放在「项目根/账号编号/项目名」；彻底删除时一并清掉这个项目的生成任务记录；
// 改名要搬文件夹、移入回收站后成员看不到、彻底删除要删文件夹，项目里还有正在进行的生成或对话时先拒绝，
// 免得它们把结果写回旧文件夹、写进回收站里照常扣费，或把删掉的文件夹建回来。
const busyMessages = {
  rename: "项目里还有正在进行的生成或对话，结束后再改名",
  trash: "项目里还有正在进行的生成或对话，结束后再删除",
  purge: "项目里还有正在进行的生成或对话，结束后再彻底删除",
};
export const projects = createProjects(dataDirectory, {
  root: projectsRoot,
  async canUseSharedProject(userId, ownerUserId, sharingId, transaction) {
    const team = getCapability<Pick<ReturnType<typeof createGroups>, "canUseSharedProject">>("team.access");
    return team?.canUseSharedProject?.(userId, ownerUserId, sharingId, transaction) ?? false;
  },
  purgeData: id => removeProjectTasks(id),
  async assertIdle({ id, directory }, action) {
    if (await hasActiveAgentSessions(directory) || await hasRunningTasks(id)) {
      throw Object.assign(new Error(busyMessages[action]), { status: 409 });
    }
  },
});
