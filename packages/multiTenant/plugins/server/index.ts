import type { HostModule } from "@toonflow/multi-tenant-scaffold/host/control";

export default {
  name: "plugins",
  access: { public: [], shared: [], user: [], unaudited: [] },
  hostAccess: {
    admin: ["/api/nodes/*", "/api/tools/*", "/api/ext/*", "/api/skills/*", "/api/plugins/export",
      "GET /api/panels/get", "POST /api/panels/install", "PUT /api/panels/setEnabled", "DELETE /api/panels/uninstall",
      "GET /api/localModels/status", "POST /api/localModels/download", "POST /api/localModels/importFile",
      ...["get", "read", "install", "save", "setEnabled", "uninstall"].map(name => `/api/agents/${name}`)],
  },
  prepare: async () => {},
} satisfies HostModule;
