type Source = "node" | "tool";
const issues = new Map<string, { revision: string; message: string }>();

// 仅供管理端查看最近一次装配结果，不把临时错误写入配置或阻止下次装配。
export function recordToolIssue(kind: Source, name: string, revision: string, message = "") {
  const key = kind + ":" + name;
  if (message) issues.set(key, { revision, message });
  else issues.delete(key);
}

export function toolIssue(kind: Source, name: string, revision: string) {
  const issue = issues.get(kind + ":" + name);
  return issue?.revision === revision ? issue.message : "";
}
