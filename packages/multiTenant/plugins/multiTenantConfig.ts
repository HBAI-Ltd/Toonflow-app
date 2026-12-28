import { createMultiTenantConfig } from "@toonflow/multi-tenant-scaffold/build";

export default createMultiTenantConfig({
  name: "plugins",
  displayName: "插件管理",
  description: "管理节点、面板、工具和扩展的安装与启用状态。",
  packageId: "toonflow.plugins",
  roles: ["admin"],
  bundle: true,
  allowPageOverride: true,
  api: "module",
  entries: { server: "server/index.ts", admin: "admin/index.ts" },
}, import.meta.url);
