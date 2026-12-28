import { currentUser, publicWeb } from "@/stores/multiTenant";
import type { AssetMark } from "@toonflow/contracts/assetMarks";

export type AssetEntry = AssetMark & {
  name: string; path: string; type: "file" | "directory"; children?: AssetEntry[];
  member?: boolean; draft?: boolean; remote?: boolean; error?: string;
};

// 成员目录的标识只用于请求和树节点，展示时使用当前列表中的账号名称。
export function assetPathLabel(entries: AssetEntry[] | string | undefined, path: string, separator = "/") {
  const parts = path.split("/");
  if (publicWeb.value && path.startsWith(":team:")) {
    const name = Array.isArray(entries) ? entries.find(item => item.member && item.path === parts[0])?.name : entries;
    parts[0] = name ?? "团队成员";
  }
  return parts.join(separator);
}

// 其他标签页切换登录后，旧页面的批量操作和预览不能跟着 Cookie 切换素材库。账号只用于服务端核对会话。
export function assetUrl(url: string, path?: string) {
  const query = new URLSearchParams();
  if (path !== undefined) query.set("path", path);
  if (publicWeb.value) {
    const user = currentUser.value;
    if (user?.role !== "user") throw new Error("请先登录成员账号");
    query.set("expectedUserId", user.id);
  }
  const search = query.toString();
  return search ? `${url}?${search}` : url;
}
