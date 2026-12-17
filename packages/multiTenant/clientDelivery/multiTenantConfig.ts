import { createMultiTenantConfig } from "@toonflow/multi-tenant-scaffold/build";

export default createMultiTenantConfig({
  name: "clientDelivery",
  displayName: "客户交付台账",
  description: "按客户登记交付内容，跟踪接收人和签收回执。",
  packageId: "custom.clientDelivery",
  roles: ["admin"],
  api: "module",
  bundle: false,
  entries: { admin: "src/admin/index.ts", server: "src/server/index.ts" },
  routes: [{ directory: "src/server/routes", prefix: "clientDelivery" }],
}, import.meta.url);
