import { createMultiTenantConfig } from "@toonflow/multi-tenant-scaffold/build";

export default createMultiTenantConfig({
  name: "market",
  displayName: "社区管理",
  description: "作品投稿、内容审核和来源设置。",
  packageId: "toonflow.market",
  roles: [
    "admin",
    "user"
  ],
  provides: [
    "community.channel"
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
      prefix: "market"
    }
  ]
}, import.meta.url);
