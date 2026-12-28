import { randomUUID } from "node:crypto";
import { useAccounts } from "@toonflow/multi-tenant-scaffold";
import { z } from "zod";
import type { TeamDashboard, TeamItem, TeamMember, TeamPage } from "./teamAdmin/contract";
import { openGroups } from "./groupTables";
import type { ProjectService } from "./index";

const teamVersion = { teamId: z.uuid(), revision: z.number().int().positive().max(2147483647) };
export const groupSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("create"), name: z.string().trim().min(1).max(60) }),
  z.strictObject({ action: z.literal("join"), inviteCode: z.string().trim().regex(/^[A-Za-z0-9_-]{16}$/) }),
  z.strictObject({ action: z.literal("disband"), ...teamVersion }),
  z.strictObject({ action: z.literal("leave"), ...teamVersion }),
  z.strictObject({ action: z.literal("remove"), ...teamVersion, userId: z.uuid() }),
  z.strictObject({ action: z.literal("transfer"), ...teamVersion, userId: z.uuid() }),
  z.strictObject({ action: z.literal("cancelTransfer"), ...teamVersion }),
  z.strictObject({ action: z.literal("acceptTransfer"), ...teamVersion }),
  z.strictObject({ action: z.literal("declineTransfer"), ...teamVersion }),
  z.strictObject({ action: z.literal("share"), ...teamVersion, projectId: z.uuid() }),
  z.strictObject({ action: z.literal("unshare"), ...teamVersion, projectId: z.uuid() }),
  z.strictObject({
    action: z.literal("limit"), ...teamVersion,
    userId: z.uuid(), limitMicros: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable(),
  }),
]);
export type GroupCommand = z.infer<typeof groupSchema>;
const pagination = {
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
};
export const groupAdminSchema = z.strictObject({
  ...pagination, search: z.string().trim().max(80).default(""),
});
export const groupMembersSchema = z.strictObject({
  ...pagination, teamId: z.uuid(), revision: z.coerce.number().int().positive().max(2147483647),
});
export type GroupAdminQuery = z.infer<typeof groupAdminSchema>;
export type GroupMembersQuery = z.infer<typeof groupMembersSchema>;
export type TeamUsage = { userId: string; spentMicros: number; reservedMicros: number };
type Options = {
  scope: string;
  workspace(): Pick<ProjectService, "sharedProjects" | "setSharing">;
  teamUsage(teamId: string, userId?: string): Promise<TeamUsage[]> | undefined;
};
function fail(message: string, status: number): never { throw Object.assign(new Error(message), { status }); }

export function createGroups(directory: string, options: Options) {
  const scope = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/).parse(options.scope);
  const accounts = useAccounts(directory).directory;
  const store = async () => await openGroups(directory, scope) ?? fail("团队服务暂不可用", 503);
  async function member(id: string, transaction?: unknown) {
    const account = await accounts.find(id, transaction);
    if (!account || account.role !== "user" || account.disabled) fail("成员不存在或已停用", 404);
  }
  async function memberDetails(teamId: string, rows: Pick<TeamMember, "userId" | "limitMicros">[], userId?: string): Promise<TeamMember[]> {
    if (!rows.length) return [];
    const [names, usage] = await Promise.all([accounts.names(rows.map(row => row.userId)), options.teamUsage(teamId, userId)]);
    const byId = new Map(usage?.map(item => [item.userId, item]));
    return rows.map(row => {
      const totals = byId.get(row.userId);
      return {
        ...row, userName: names.get(row.userId) ?? row.userId,
        spentMicros: usage ? totals?.spentMicros ?? 0 : null,
        reservedMicros: usage ? totals?.reservedMicros ?? 0 : null,
      };
    });
  }
  return {
    async prepare() { await openGroups(directory, scope); },
    async admin(input: GroupAdminQuery): Promise<TeamPage<TeamItem>> {
      const query = groupAdminSchema.parse(input);
      const ownerIds = query.search ? await accounts.search(query.search) : [];
      const page = await (await store()).admin(query, ownerIds);
      const names = await accounts.names(page.items.map(row => row.ownerUserId));
      return { ...page, items: page.items.map(row => ({ ...row, ownerName: names.get(row.ownerUserId) ?? row.ownerUserId })) };
    },
    async adminMembers(input: GroupMembersQuery): Promise<TeamPage<TeamMember>> {
      const query = groupMembersSchema.parse(input);
      const page = await (await store()).adminMembers(query);
      return { ...page, items: await memberDetails(query.teamId, page.items) };
    },
    async list(userId: string): Promise<TeamDashboard> {
      await member(userId);
      const team = await (await store()).dashboard(userId);
      if (!team) return { userId, team: null };
      const owner = await accounts.find(team.ownerUserId);
      const { sharingId, ...info } = team;
      const [members, projects] = await Promise.all([
        memberDetails(team.id, team.members, team.ownerUserId === userId ? undefined : userId),
        owner?.role === "user" && !owner.disabled ? options.workspace().sharedProjects(userId, team.ownerUserId, sharingId) : [],
      ]);
      return { userId, team: { ...info, ownerName: owner?.userName ?? team.ownerUserId, members, projects } };
    },
    async execute(userId: string, data: GroupCommand) {
      const input = groupSchema.parse(data);
      await member(userId);
      const db = await store();
      if (input.action === "create") {
        const teamId = randomUUID();
        await db.create(teamId, userId, input.name);
        return { teamId };
      }
      if (input.action === "join") return { teamId: await db.join(userId, input.inviteCode, member) };
      if (input.action === "disband") await db.disband(userId, input.teamId, input.revision);
      else if (input.action === "share" || input.action === "unshare") {
        await options.workspace().setSharing(userId, input.projectId, input.action === "share",
          trx => db.updateSharing(userId, input.teamId, input.revision, trx));
      } else if (input.action === "limit" || input.action === "leave" || input.action === "remove") await db.updateMember(userId, input);
      else await db.transferCaptain(userId, input, member);
      return { teamId: input.teamId };
    },
    async canUseSharedProject(userId: string, ownerUserId: string, sharingId: string, transaction?: unknown) {
      if (!await (await store()).canUseSharedProject(userId, ownerUserId, sharingId, transaction)) return false;
      const owner = await accounts.find(ownerUserId, transaction);
      return owner?.role === "user" && !owner.disabled;
    },
    async assetTeam(userId: string) {
      const rows = await (await store()).assetMembers(userId);
      if (!rows.length) return null;
      const users = await accounts.activeUsers(rows.map(row => row.userId));
      if (!users.some(user => user.id === userId)) return null;
      return { id: rows[0].teamId, members: users.map(user => ({ id: user.id, name: user.userName })) };
    },
    async verifyAssetAccess(userId: string, teamId: string, ownerIds: string[], transaction?: unknown) {
      const ids = [...new Set([userId, ...ownerIds])].sort();
      await (await store()).verifyAssetAccess(teamId, ids, transaction);
      const users = await accounts.activeUsers(ids, transaction);
      if (users.length !== ids.length) fail("成员不存在或已停用", 404);
    },
    async resolveSponsor(userId: string, transaction: unknown) {
      return (await store()).resolveSponsor(userId, transaction);
    },
  };
}
