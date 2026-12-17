export type TeamItem = {
  id: string; name: string; revision: number;
  ownerUserId: string; ownerName: string; memberCount: number; createdAt: number; disbanded: boolean;
};
export type TeamMember = {
  userId: string; userName: string; limitMicros: number | null;
  spentMicros: number | null; reservedMicros: number | null;
};
export type TeamProject = { id: string; name: string; shared: boolean };
export type TeamDashboard = {
  userId: string;
  team: (Omit<TeamItem, "memberCount" | "createdAt" | "disbanded"> & {
    inviteCode?: string;
    members: TeamMember[];
    projects: TeamProject[];
    transfer?: { userId: string; memberCount: number; unlimitedCount: number };
  }) | null;
};
export type TeamPage<T> = { items: T[]; page: number; pageSize: number; total: number };

export function formatCredits(micros: number | null) {
  if (micros === null) return "—";
  const digits = String(micros).padStart(7, "0");
  const decimal = digits.slice(-6).replace(/0+$/, "");
  return digits.slice(0, -6) + (decimal ? "." + decimal : "");
}
