import { createMultiTenantConfig } from "@toonflow/multi-tenant-scaffold/build";

export default createMultiTenantConfig({
  name: "auth",
  version: "1.0.2",
  displayName: "账号管理",
  setupPrompt: { order: 60, afterLogin: true },
  description: "管理成员账号、登录权限和注册开关。",
  packageId: "toonflow.auth",
  roles: [
    "admin",
    "user"
  ],
  provides: [
    "account.registration"
  ],
  bundle: true,
  api: "module",
  entries: {
    server: "server/index.ts",
    admin: "admin/index.ts"
  },
  routes: [
    {
      directory: "server/routes",
      prefix: "auth"
    }
  ]
}, import.meta.url);
