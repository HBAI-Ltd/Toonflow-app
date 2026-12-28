import { currentIdentity } from "@/utils/multiTenant/context";
import { isEnabled } from "@/utils/multiTenant/mode";
import { getCapability, requireCapability } from "@/utils/multiTenant/registry";
import { projectRegistry } from "@/utils/workspace/projects";

type TeamAccess = {
  assetTeam(userId: string): Promise<{ id: string; members: { id: string; name: string }[] } | null>;
  verifyAssetAccess(userId: string, teamId: string, ownerIds: string[], transaction?: unknown): Promise<void>;
};

export function assetUser() {
  if (!isEnabled()) return;
  const user = currentIdentity();
  if (user?.role !== "user" || !user.id) throw Object.assign(new Error("无法确认素材库所属账号"), { status: 403 });
  return user.id;
}

// 只在接口路径首段使用虚拟编号。展示名可变，不能用于拼接磁盘或对象路径。
export async function assetTeam() {
  const user = assetUser();
  const team = user && await getCapability<TeamAccess>("team.access")?.assetTeam?.(user);
  if (!team) return null;
  const members = team.members.map(member => ({ ...member, path: `:team:${team.id}:${member.id}` }))
    .sort((left, right) => left.name.localeCompare(right.name, "zh-CN", { numeric: true }));
  return { id: team.id, members };
}
export type AssetTeam = Awaited<ReturnType<typeof assetTeam>>;

export function assetLocation(team: AssetTeam, path: string) {
  if (!team) {
    const owner = assetUser();
    if (owner && path.startsWith(":team:")) throw Object.assign(new Error("团队素材库已变更，请刷新后重试"), { status: 404 });
    return { owner, path };
  }
  const prefix = path.split("/", 1)[0];
  const member = team.members.find(item => item.path === prefix);
  if (!member) throw Object.assign(new Error("素材目录不存在或已无权访问，请刷新素材库"), { status: 404 });
  return { owner: member.id, member, path: path.slice(member.path.length + 1) || "." };
}

export function verifyAssetTeam(team: NonNullable<AssetTeam>, owners = team.members.map(member => member.id), transaction?: unknown) {
  return requireCapability<TeamAccess>("team.access").verifyAssetAccess(assetUser()!, team.id, owners, transaction);
}

export type AssetChange = {
  team: AssetTeam;
  owners: string[];
  verifyLeases(): Promise<void>;
  verifyAccess(transaction?: unknown): Promise<void>;
};

// 跨成员移动始终按同一顺序获取两个目录的租约，避免相向移动互相等待。
export async function withAssetChange<T>(team: AssetTeam, paths: string[], change: (scope: AssetChange) => Promise<T>) {
  const owners = [...new Set(paths.map(path => assetLocation(team, path).owner).filter((id): id is string => !!id))].sort();
  const leases: (() => Promise<void>)[] = [];
  const scope: AssetChange = {
    team, owners,
    async verifyLeases() { for (const verify of leases) await verify(); },
    async verifyAccess(transaction) { if (team) await verifyAssetTeam(team, owners, transaction); },
  };
  async function acquire(index: number): Promise<T> {
    const owner = owners[index];
    if (!owner) {
      await scope.verifyAccess();
      return change(scope);
    }
    return projectRegistry().withAssetLease(owner, verify => {
      leases.push(verify);
      return acquire(index + 1);
    });
  }
  return acquire(0);
}
