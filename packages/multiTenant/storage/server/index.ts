import type { HostModule } from "@toonflow/multi-tenant-scaffold/host/control";

export default {
  name: "storage",
  access: { public: [], shared: [], user: [], unaudited: [] },
  hostAccess: {
    admin: ["/api/storage/*"], unaudited: ["/api/storage/test", "/api/storage/drivers/validate"],
  },
  prepare: async () => {},
} satisfies HostModule;
