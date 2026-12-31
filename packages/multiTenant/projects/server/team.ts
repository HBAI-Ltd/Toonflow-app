import type { Request } from "express";
import { createGroups, type GroupCommand, type GroupAdminQuery, type GroupMembersQuery, type TeamUsage } from "../groups";
import { accessControl, assertUserRequest, dataDirectory, requestIdentity, requireAdmin, type HostModule } from "@toonflow/multi-tenant-scaffold/host/control";
import type { ProjectService } from "../index";
import { getCapability, requireCapability, runEvent } from "@toonflow/multi-tenant-scaffold/host/registry";

type Wallet = {
  teamUsage(teamId: string, userId?: string): Promise<TeamUsage[]>;
  readUnit?(): Promise<{ unit: string }>;
};
type Workspace = { ownership: Pick<ProjectService, "sharedProjects" | "setSharing"> };
const workspace = () => requireCapability<Workspace>("workspace.projects").ownership;
const wallet = () => getCapability<{ billing: Wallet }>("wallet.service")?.billing;
async function withUnit<T>(result: Promise<T>) {
  const [data, settings] = await Promise.all([result, wallet()?.readUnit?.()]);
  return { ...data, unit: settings?.unit ?? "Credits" };
}
const scope = process.env.TOONFLOW_MODULES_SCOPE ?? "default";
const groups = createGroups(dataDirectory, {
  scope, workspace,
  teamUsage: (teamId, userId) => wallet()?.teamUsage(teamId, userId),
});
export const { resolveSponsor, canUseSharedProject, assetTeam, verifyAssetAccess } = groups;
export function listAdminGroups(req: Request, query: GroupAdminQuery) {
  requireAdmin(req);
  return accessControl(() => groups.admin(query));
}
export function listAdminMembers(req: Request, query: GroupMembersQuery) {
  requireAdmin(req);
  return accessControl(() => withUnit(groups.adminMembers(query)));
}
export function listGroups(req: Request) {
  return accessControl(() => withUnit(groups.list(member(req))));
}
export function manageGroup(req: Request, input: GroupCommand) {
  const userId = member(req);
  return runEvent("team.command", { userId, action: input.action, projectId: "projectId" in input ? input.projectId : undefined, teamId: "teamId" in input ? input.teamId : undefined },
    () => accessControl(() => groups.execute(userId, input)));
}
function member(req: Request) {
  assertUserRequest(req);
  const identity = requestIdentity(req);
  if (identity?.role !== "user") throw Object.assign(new Error("只有成员可以使用团队功能"), { status: 403 });
  return identity.id;
}
export default {
  requiresWorkspace: ["/api/multitenant/team/groups"],
  emits: ["team.command"],
  memberUi: { points: ["home.page"], actions: [] },
  name: "team",
  access: { user: ["GET,POST /groups"], shared: [], public: [], unaudited: [] },
  prepare: groups.prepare,
} satisfies HostModule;
