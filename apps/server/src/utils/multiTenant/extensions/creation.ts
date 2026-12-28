import type { HostModule } from "../control";

export default {
  name: "creation",
  requiresFiles: ["/api/plugindb"],
  access: { public: [], shared: [], user: [], unaudited: [] },
  hostAccess: {
    user: ["POST /api/media/preview", "GET /api/localModels/status",
      "POST /api/pluginDB/bind", "GET /api/pluginDB/read", "PUT /api/pluginDB/write",
      ...["processVideo", "processAudio", "processImage", "previewSubtitles", "run"].map(name => `POST /api/localModels/${name}`)],
    shared: ["POST /api/pluginServer/connect", "POST /api/pluginServer/message", "GET /api/pluginServer/events",
      "GET /api/nodes/get", "GET /api/nodes/files", "GET /api/panels/get", "GET /api/panels/files",
      "GET /api/ext/list", "GET /api/ext/read", "GET /api/tools/get"],
    unaudited: ["/api/pluginServer/*"],
  },
  prepare: async () => {},
} satisfies HostModule;
