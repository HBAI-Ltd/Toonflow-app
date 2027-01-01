import { currentUser, publicWeb } from "@/stores/multiTenant";
import type { AssetMark } from "@toonflow/contracts/assetMarks";
import { shallowReactive } from "vue";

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

export function matchesAssetName(entry: AssetEntry, query: string) {
  const text = query.trim().toLocaleLowerCase();
  const parent = entry.path.split("/").at(-2) ?? "";
  const shot = text.match(/^第\s*0*(\d+)\s*镜$/)?.[1];
  return entry.name.toLocaleLowerCase().includes(text) || (!parent.startsWith(":team:")
    && (parent.toLocaleLowerCase().includes(text) || (!!shot && parent.match(/^第0*(\d+)镜$/)?.[1] === shot)));
}

// 复用可见缩略图已加载的元数据，不为素材列表额外请求视频。
export function useAssetLabels() {
  const durations = shallowReactive(new WeakMap<AssetEntry, string>());
  function readDuration(entry: AssetEntry, event: Event) {
    const video = event.target;
    if (video instanceof HTMLVideoElement && Number.isFinite(video.duration) && video.duration > 0) {
      durations.set(entry, `${Number(video.duration.toFixed(2))} 秒`);
    }
  }
  function assetDisplayName(entry: AssetEntry) {
    if (entry.type !== "file") return entry.name;
    const parent = entry.path.split("/").at(-2);
    const shot = parent && /^(整场|第\d+镜)$/.test(parent) ? parent : "";
    return [shot, durations.get(entry), entry.name].filter(Boolean).join(" · ");
  }
  return { assetDisplayName, readDuration };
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
