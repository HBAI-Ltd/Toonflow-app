import type { SelfCheckItem, SelfCheckResult } from "./types";

export function selfCheckSeven(items: readonly SelfCheckItem[]): SelfCheckResult {
  const todo = items.filter(item => item.state === "todo").map(item => item.label || item.key);
  const na = items.filter(item => item.state === "na").map(item => item.label || item.key);
  return { pass: todo.length === 0, todo, na };
}