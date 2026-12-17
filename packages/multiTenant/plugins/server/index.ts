import type { HostModule } from "@toonflow/multi-tenant-scaffold/host/control";

export default {
  name: "plugins",
  access: { public: [], shared: [], user: [], unaudited: [] },
  hostAccess: {
    admin: ["/api/nodes/*", "/api/tools/*", "/api/ext/*", "/api/skills/*", "/api/plugins/export",
      ...["get", "read", "install", "save", "setEnabled", "uninstall"].map(name => `/api/agents/${name}`)],
  },
  prepare: async () => {},
} satisfies HostModule;
