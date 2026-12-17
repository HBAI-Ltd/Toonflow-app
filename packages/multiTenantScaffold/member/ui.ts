// 仅列出宿主实际提供的成员端挂载点和可拦截的动作。审批、加载与 UMD 类型使用同一份约定。
export const memberPoints = [
  "home.menu", "home.page", "project.actions", "project.badge", "workspace.toolbar", "canvas.context", "node.context", "node.properties", "settings.panel",
] as const;
export const memberActions = ["model.generate", "workspace.write", "project.create", "agent.send"] as const;
export type MemberPoint = typeof memberPoints[number];
export type MemberAction = typeof memberActions[number];
export type MemberApproval = { points: readonly MemberPoint[]; actions: readonly MemberAction[] };
export type MemberData = Readonly<Record<string, string | number | boolean | null | undefined>>;
