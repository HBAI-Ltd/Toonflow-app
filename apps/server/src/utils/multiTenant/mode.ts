import { prepareProjectsRoot as projectsRootFor } from "./startup";

export { readStartup, readStartupFile, updateStartupFile } from "./startup";
export type { RunMode } from "./startup";

// 运行模式由 createApp 在加载路由前确定并写入环境变量，进程运行期间不变；业务代码只通过这里判断。
export function isEnabled() { return process.env.TOONFLOW_MODE === "multiTenant"; }

// 聚合项目存储的实际位置，由 prepareProjectsRoot 在启动时确定；项目文件位于其下的「账号编号/项目名」文件夹。
export function projectsRoot() {
  const root = process.env.TOONFLOW_PROJECTS_ROOT;
  if (!root) throw Object.assign(new Error("多租户尚未开启"), { status: 403 });
  return root;
}

// 启动时确定项目根并记在环境变量里，规则见 startup.ts 的 prepareProjectsRoot。
export async function prepareProjectsRoot(dataDirectory: string, custom?: string, storageRoot?: string) {
  return process.env.TOONFLOW_PROJECTS_ROOT = await projectsRootFor(dataDirectory, custom, storageRoot);
}
