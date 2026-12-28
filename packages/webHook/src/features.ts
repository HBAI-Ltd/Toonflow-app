/// <reference types="vite/client" />
export const browserOnly = import.meta.env.MODE === "browser";
export const singleHtml = browserOnly && !!import.meta.env.singleHtml;

// 同一地址从纯前端版切回服务端时，旧 Worker 仍会拦截首批 /api 请求。
export async function releaseBrowserWorker() {
  if (browserOnly || !globalThis.isSecureContext || window.origin === "null") return false;
  const workers = navigator.serviceWorker;
  const url = location.origin + "/webWorker.js";
  if (workers?.controller?.scriptURL !== url) return false;
  const registration = await workers.getRegistration();
  if (registration && (registration.active?.scriptURL !== url || registration.scope !== location.origin + "/")) return false;
  await registration?.unregister();
  // 注销只对下次导航生效，当前页面不能继续初始化。
  location.reload();
  return true;
}

// 只拦截需要本机服务的入口。其他功能和普通 Web 共用原来的页面与接口。
const limitations: Record<string, string> = {
  mcp: "MCP 需要后台服务",
  deviceLink: "设备互联需要本机服务监听连接",
  storage: "存储驱动需要服务端挂载",
  multiTenant: "多租户需要服务端数据库",
  agent: "Agent 需要后台服务",
  skill: "技能需要 Agent 服务",
  tool: "工具插件需要本机运行环境",
};

export function disabledReason(feature: string) {
  return browserOnly && Object.hasOwn(limitations, feature) ? limitations[feature] : undefined;
}
