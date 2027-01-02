// ACT: 工作台统一状态字典。纯函数、不 import store、无副作用；
// 未知状态一律归 unknown，不得默认归 done。

export type StatusGroup = "todo" | "doing" | "done" | "archived" | "ignored" | "config" | "unknown";
export type StatusTone = "primary" | "success" | "info" | "warning" | "danger";

const groupValues: Record<Exclude<StatusGroup, "unknown">, string[]> = {
  todo: ["todo", "new", "pending", "draft"],
  doing: [
    "planning", "open", "opened", "preparing", "reserved", "matching", "researching",
    "studying", "learning", "voting", "running", "active", "tracking", "monitoring",
    "doing", "blocked", "risk", "high", "watch",
  ],
  done: [
    "done", "released", "mastered", "checked", "certified", "benchmarked", "applied",
    "assessed", "acted", "responded", "closed", "approved", "launched", "live",
    "published", "packaged",
  ],
  archived: ["archived", "read"],
  ignored: ["ignored", "rejected", "inactive", "failed", "paused", "dropped"],
  config: ["config"],
};

const statusGroupMap = new Map<string, StatusGroup>();
for (const [group, values] of Object.entries(groupValues)) {
  for (const value of values) statusGroupMap.set(value, group as StatusGroup);
}

export const statusLabels: Record<string, string> = {
  todo: "待办", new: "新建", pending: "待处理", draft: "草稿",
  planning: "规划中", open: "开放", opened: "已开启", preparing: "筹备中",
  reserved: "已预留", matching: "匹配中", researching: "调研中", studying: "研究中",
  learning: "学习中", voting: "投票中", running: "进行中", active: "活跃",
  tracking: "跟踪中", monitoring: "监测中", doing: "处理中", blocked: "受阻",
  risk: "风险", high: "高风险", watch: "观察中",
  done: "已完成", released: "已发布", mastered: "已精修", checked: "已检查",
  certified: "已认证", benchmarked: "已对标", applied: "已应用", assessed: "已评估",
  acted: "已处理", responded: "已响应", closed: "已关闭", approved: "已通过",
  launched: "已上线", live: "在线", published: "已发布", packaged: "已打包",
  archived: "已归档", read: "已读",
  ignored: "已忽略", rejected: "已拒绝", inactive: "未激活", failed: "失败",
  paused: "已暂停", dropped: "已放弃",
  config: "配置",
};

export const statusTone: Record<StatusGroup, StatusTone> = {
  todo: "warning",
  doing: "primary",
  done: "success",
  archived: "info",
  ignored: "info",
  config: "info",
  unknown: "warning",
};

export function statusGroupOf(status: string): StatusGroup {
  const normalized = String(status ?? "").trim().toLowerCase();
  return statusGroupMap.get(normalized) ?? "unknown";
}

export function isTodoStatus(status: string): boolean {
  return statusGroupOf(status) === "todo";
}

export function isDoneStatus(status: string): boolean {
  return statusGroupOf(status) === "done";
}

/** 旧值原样返回，供兼容写回；不做大小写或语义改写。 */
export function legacyStatusOf(status: string): string {
  return String(status ?? "").trim();
}