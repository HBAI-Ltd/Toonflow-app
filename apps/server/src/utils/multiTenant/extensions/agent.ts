import type { HostModule } from "../control";

export default {
  memberFeatures: ["agent.panel"],
  name: "agent",
  access: { public: [], shared: [], user: [], unaudited: [] },
  hostAccess: {
    user: ["GET,POST,DELETE,PATCH /api/agent/*", "GET /api/tools/renderers", "GET /api/tools/client"],
    denied: ["/api/agent/automations/*"], unaudited: ["/api/tools/client", "/api/tools/renderers"],
  },
  prepare: async () => {},
} satisfies HostModule;
