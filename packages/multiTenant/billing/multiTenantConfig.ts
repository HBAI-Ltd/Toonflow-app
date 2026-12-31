import { createMultiTenantConfig } from "@toonflow/multi-tenant-scaffold/build";

export default createMultiTenantConfig({
  name: "billing",
  version: "2.7.8",
  dataVersion: { writeVersion: 4, readRange: "2-4" },
  contract: { methods: ["billing.teamUsage", "billing.readUnit"] },
  disableNotice: "停用后，新模型调用由平台承担费用，钱包、收款和定价入口将关闭。请先完成未结订单。",
  displayName: "账务管理",
  setupPrompt: { order: 50, afterLogin: true },
  description: "钱包、定价、充值、支付回调和兑换码。",
  packageId: "toonflow.billing",
  roles: [
    "admin",
    "user"
  ],
  provides: [
    "wallet.service"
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
      prefix: "billing"
    }
  ]
}, import.meta.url);
