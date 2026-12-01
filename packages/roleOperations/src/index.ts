import type { WorldState } from "@toonflow/world-state";

export type CollisionSimulation = "unavailable" | "highRisk" | "passed";
export type RoleLayer = "none" | "hengSheng" | "anchor";
export type RoleOperationStatus = "pendingScan" | "highRisk" | "pendingReview" | "approved" | "rejected";

export interface RoleOperationRecord {
  id: string;
  characterId: string;
  name: string;
  layer: RoleLayer;
  status: RoleOperationStatus;
  collision: CollisionSimulation;
  developmentStub: true;
  evidenceHash?: string;
  submittedAt: number;
  reviewedAt?: number;
}

export interface RoleOperationsSnapshot {
  toonflowRoleOperations: true;
  version: 1;
  roles: RoleOperationRecord[];
}

export interface RoleContribution {
  roleId: string;
  characterId: string;
  callCount: number;
  points: number;
}

export function createRoleOperationsSnapshot(): RoleOperationsSnapshot {
  return { toonflowRoleOperations: true, version: 1, roles: [] };
}

export function isRoleOperationsSnapshot(value: unknown): value is RoleOperationsSnapshot {
  if (!value || typeof value !== "object") return false;
  const snapshot = value as Partial<RoleOperationsSnapshot>;
  return snapshot.toonflowRoleOperations === true && snapshot.version === 1 && Array.isArray(snapshot.roles)
    && snapshot.roles.every(role => role && typeof role.id === "string" && typeof role.characterId === "string"
      && typeof role.name === "string" && ["none", "hengSheng", "anchor"].includes(role.layer)
      && ["pendingScan", "highRisk", "pendingReview", "approved", "rejected"].includes(role.status)
      && ["unavailable", "highRisk", "passed"].includes(role.collision)
      && role.developmentStub === true && Number.isFinite(role.submittedAt));
}

export function submitRole(snapshot: RoleOperationsSnapshot, input: {
  id: string;
  characterId: string;
  name: string;
  simulateCollision: CollisionSimulation;
  submittedAt: number;
  evidenceHash?: string;
}): { snapshot: RoleOperationsSnapshot; record: RoleOperationRecord; code?: "COLLISION_CHECK_PENDING" } {
  if (snapshot.roles.some(role => role.characterId === input.characterId)) {
    throw Object.assign(new Error("该角色已有共建提交记录"), { status: 409, code: "ROLE_ALREADY_SUBMITTED" });
  }
  const base = {
    id: input.id,
    characterId: input.characterId,
    name: input.name,
    collision: input.simulateCollision,
    developmentStub: true as const,
    submittedAt: input.submittedAt,
  };
  let record: RoleOperationRecord;
  if (input.simulateCollision === "unavailable") {
    record = { ...base, layer: "none", status: "pendingScan" };
  } else if (input.simulateCollision === "highRisk") {
    record = { ...base, layer: "none", status: "highRisk" };
  } else {
    if (!input.evidenceHash) throw Object.assign(new Error("模拟筛查通过时缺少内容存证哈希"), { status: 400 });
    record = { ...base, layer: "hengSheng", status: "pendingReview", evidenceHash: input.evidenceHash };
  }
  return {
    snapshot: { ...snapshot, roles: [...snapshot.roles, record] },
    record,
    code: input.simulateCollision === "unavailable" ? "COLLISION_CHECK_PENDING" : undefined,
  };
}

export function reviewRole(snapshot: RoleOperationsSnapshot, input: {
  roleId: string;
  decision: "approve" | "reject";
  reviewedAt: number;
}): { snapshot: RoleOperationsSnapshot; record: RoleOperationRecord } {
  const role = snapshot.roles.find(item => item.id === input.roleId);
  if (!role) throw Object.assign(new Error("共建角色不存在"), { status: 404, code: "ROLE_NOT_FOUND" });
  if (role.collision !== "passed" || role.layer !== "hengSheng" || role.status !== "pendingReview") {
    throw Object.assign(new Error("只有筛查通过且待审核的衡生层角色可以审核"), { status: 409, code: "ROLE_REVIEW_BLOCKED" });
  }
  const record: RoleOperationRecord = input.decision === "approve"
    ? { ...role, layer: "anchor", status: "approved", reviewedAt: input.reviewedAt }
    : { ...role, status: "rejected", reviewedAt: input.reviewedAt };
  return { snapshot: { ...snapshot, roles: snapshot.roles.map(item => item.id === role.id ? record : item) }, record };
}

/** 积分只派生自真实资产调用；上传、提交和审核本身不产生积分。 */
export function buildContributions(snapshot: RoleOperationsSnapshot, ledger: WorldState["visual"]["assetLedger"]): RoleContribution[] {
  return snapshot.roles.map(role => {
    const eligible = role.layer !== "none" && role.status !== "rejected";
    const callCount = eligible ? ledger.filter(entry => entry.characterId === role.characterId).length : 0;
    return { roleId: role.id, characterId: role.characterId, callCount, points: callCount };
  });
}
