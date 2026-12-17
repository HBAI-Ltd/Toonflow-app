import type { HostModule } from "@toonflow/multi-tenant-scaffold/host/control";

export default {
  name: "database",
  access: { public: [], shared: [], user: [], unaudited: [] },
  hostAccess: {
    admin: ["/api/multiTenant/database/*"], unaudited: ["/api/multiTenant/database/test"],
  },
  prepare: async () => {},
} satisfies HostModule;
