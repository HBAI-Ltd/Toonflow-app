import { storageState } from "@/utils/storage";
import { hasActiveTasks } from "@/utils/media/tasks";
import { hasActiveAgentRuns } from "@/agent/runtime/sessions";
import type { HostModule } from "../control";

export function assertReady() {
  if (storageState().unavailable) throw Object.assign(new Error("文件存储暂不可用"), { status: 503 });
}

export default {
  name: "fileDriver",
  access: { public: [], shared: [], user: [], unaudited: [] },
  prepare: async () => {},
  async beforeUnload() {
    if (hasActiveTasks() || hasActiveAgentRuns()) throw Object.assign(new Error("任务仍在使用文件存储"), { status: 409 });
  },
} satisfies HostModule;
