import { isIP } from "node:net";

export const notifyOriginRule = {
  type: "input", field: "notifyOrigin", title: "站点公网地址（可选）", value: "",
  props: { placeholder: "填写 HTTPS 域名，留空使用成员访问本站的地址" },
};

export function normalizeNotifyOrigin(value: unknown) {
  if (value === undefined || value === "") return "";
  const input = typeof value === "string" ? value.trim() : "";
  if (!/^https:\/\/[^/?#@\\\s]+\/?$/i.test(input) || !URL.canParse(input)) {
    throw new Error("请填写以 https:// 开头的站点公网地址，不要包含路径或参数");
  }
  const { hostname, origin } = new URL(input);
  const labels = hostname.split(".");
  if (isIP(hostname) || labels.length < 2 || labels.at(-1) === "localhost" || hostname.length > 253
    || labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    throw new Error("站点公网地址须使用有效域名");
  }
  return origin;
}

// 反向代理或内网访问时只替换站点地址，保留账务模块分配的驱动回调路径。
export function resolveNotifyUrl(origin: unknown, url: string) {
  const configured = normalizeNotifyOrigin(origin);
  return configured ? configured + new URL(url).pathname : url;
}
