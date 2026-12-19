import { createMultiTenantConfig } from "@toonflow/multi-tenant-scaffold/build";

export default [
  createMultiTenantConfig({
    name: "projects",
    version: "1.1.0",
    dataVersion: { writeVersion: 2, readRange: "2" },
    displayName: "项目管理",
    description: "后台项目导入、归属查询、回收站和项目恢复。",
    packageId: "toonflow.projects",
    roles: [
      "admin",
      "user"
    ],
    provides: [],
    bundle: true,
    api: "module",
    entries: {
      server: "server/index.ts",
      admin: "admin/index.ts"
    },
    routes: [
      {
        directory: "server/routes",
        prefix: "projects"
      }
    ]
  }, import.meta.url),
  createMultiTenantConfig({
    name: "workspace",
    version: "1.3.1",
    dataVersion: { writeVersion: 3, readRange: "3" },
    displayName: "成员工作区",
    description: "项目登记、所有权校验和成员项目操作。",
    packageId: "toonflow.workspace",
    roles: [
      "admin",
      "user"
    ],
    provides: [
      "workspace.projects"
    ],
    bundle: true,
    api: "module",
    entries: {
      server: "server/workspace.ts"
    },
    routes: [
      {
        directory: "server/workspaceRoutes",
        prefix: "projects"
      }
    ],
    priority: -100,
    contract: {
      factories: { workspaceRegistry: ["directories", "verifyWrite", "assertRequest", "find", "prepareFolder", "register"] },
      methods: ["ownership.location", "ownership.sharedProjects", "ownership.setSharing", "ownership.payer", "router"],
      memberBase: "/api/multiTenant/projects/own",
      routes: ["/api/workspaces/*", "GET /api/events", "POST /api/collab/join", "POST /api/collab/send", "POST /api/collab/leave",
        "GET /api/multiTenant/projects/own/list", "POST /api/multiTenant/projects/own/create",
        "POST /api/multiTenant/projects/own/rename", "POST /api/multiTenant/projects/own/remove"],
    },
    required: true
  }, import.meta.url),
  createMultiTenantConfig({
    name: "team",
    version: "2.4.0",
    dataVersion: { writeVersion: 6, readRange: "6" },
    contract: { methods: ["resolveSponsor", "canUseSharedProject"] },
    memberUi: { points: ["home.page"], actions: [] },
    disableNotice: "停用后，成员无法打开共享项目，新任务由成员个人付费。已预占的任务仍按原付款人结算，团队设置保留。",
    displayName: "团队管理",
    description: "队长邀请成员、共享项目、统一付费并设置成员累计限额。",
    packageId: "toonflow.team",
    roles: [
      "admin",
      "user"
    ],
    provides: [
      "team.access"
    ],
    bundle: true,
    api: "module",
    entries: {
      server: "server/team.ts",
      admin: "teamAdmin/index.ts",
      member: "member/team.ts"
    },
    routes: [
      {
        directory: "server/teamRoutes",
        prefix: "team"
      }
    ]
  }, import.meta.url),
];
