import { createMultiTenantConfig } from "@toonflow/multi-tenant-scaffold/build";

export default createMultiTenantConfig({
  name: "space",
  version: "1.1.0",
  displayName: "空间管理",
  description: "项目和个人素材库共用的账号空间上限、用量和写入检查。",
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
