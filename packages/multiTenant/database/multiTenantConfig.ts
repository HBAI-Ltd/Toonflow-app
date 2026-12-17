import { createMultiTenantConfig } from "@toonflow/multi-tenant-scaffold/build";

export default createMultiTenantConfig({
  name: "database",
  displayName: "数据库",
  description: "查看连接状态，配置数据库驱动并管理迁移。",
  packageId: "toonflow.database",
  roles: ["admin"],
  bundle: true,
  allowPageOverride: true,
  api: "module",
  entries: { server: "server/index.ts", admin: "admin/index.ts" },
}, import.meta.url);
