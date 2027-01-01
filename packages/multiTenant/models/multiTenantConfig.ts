import { createMultiTenantConfig } from "@toonflow/multi-tenant-scaffold/build";

export default createMultiTenantConfig({
  name: "models",
  version: "1.6.4",
  dataVersion: { writeVersion: 2, readRange: "1-2" },
  displayName: "模型服务",
  setupPrompt: { order: 40, afterLogin: true, steps: ["text", "media", "routes"] },
  description: "模型供应商、路由和调用策略。",
  packageId: "toonflow.models",
  roles: [
    "admin",
    "user"
  ],
  provides: [
    "models.catalog"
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
      prefix: "models"
    }
  ]
}, import.meta.url);
