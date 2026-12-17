import { createMultiTenantConfig } from "@toonflow/multi-tenant-scaffold/build";

export default createMultiTenantConfig({
  name: "storage",
  displayName: "文件存储",
  description: "查看存储位置，配置存储驱动和文件服务。",
  packageId: "toonflow.storage",
  roles: ["admin"],
  bundle: true,
  allowPageOverride: true,
  api: "module",
  entries: { server: "server/index.ts", admin: "admin/index.ts" },
}, import.meta.url);
