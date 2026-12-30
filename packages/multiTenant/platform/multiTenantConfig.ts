import { createMultiTenantConfig } from "@toonflow/multi-tenant-scaffold/build";

export default createMultiTenantConfig({
  name: "platform",
  version: "1.0.3",
  displayName: "平台设置",
  setupPrompt: { order: 10, afterLogin: true },
  description: "站点信息、维护状态和操作日志。",
  packageId: "toonflow.platform",
  roles: [
    "admin",
    "user"
  ],
  provides: [
    "site.brand"
  ],
  bundle: true,
  api: "module",
  entries: {
    server: "server/index.ts",
    admin: "admin/index.ts",
    maintenance: "member/maintenance.vue"
  },
  routes: [
    {
      directory: "server/routes",
      prefix: "platform"
    }
  ]
}, import.meta.url);
