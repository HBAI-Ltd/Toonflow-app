import type { HostModule } from "../control";

export default {
  name: "creation",
  access: { public: [], shared: [], user: [], unaudited: [] },
  hostAccess: {
    shared: ["POST /api/pluginServer/connect", "POST /api/pluginServer/message", "GET /api/pluginServer/events",
      "GET /api/nodes/get", "GET /api/nodes/files", "GET /api/ext/list", "GET /api/ext/read", "GET /api/tools/get"],
    unaudited: ["/api/pluginServer/*"],
  },
  prepare: async () => {},
} satisfies HostModule;
