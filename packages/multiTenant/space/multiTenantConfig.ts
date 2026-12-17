import { createMultiTenantConfig } from "@toonflow/multi-tenant-scaffold/build";

export default createMultiTenantConfig({
  name: "space",
  displayName: "空间管理",
  description: "空间上限、用量和写入检查。",
  packageId: "toonflow.space",
  roles: [
    "admin",
    "user"
  ],
  provides: [
    "storage.usage"
  ],
  bundle: true,
  api: "module",
  entries: {
    server: "server/index.ts",
    admin: "admin/index.ts",
    member: "member/index.ts"
  },
  routes: [
    {
      directory: "server/routes",
      prefix: "space"
    }
  ]
}, import.meta.url);
