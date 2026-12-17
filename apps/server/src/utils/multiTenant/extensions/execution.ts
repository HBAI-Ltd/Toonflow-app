import { hasActiveTasks } from "@/utils/media/tasks";
import { hasActiveAgentRuns } from "@/agent/runtime/sessions";
import type { HostModule } from "../control";

// 运行中的任务须在本次执行服务退场前收尾，取消与查状态不经过新任务的准入检查。
export function assertReady() {
  if (stopping) throw Object.assign(new Error("执行服务正在停止"), { status: 503 });
}

let stopping = false;
export default {
  name: "execution",
  access: { public: [], shared: [], user: [], unaudited: [] },
  async prepare() { stopping = false; },
  async beforeUnload() {
    if (hasActiveTasks() || hasActiveAgentRuns()) throw Object.assign(new Error("还有正在执行的生成或对话"), { status: 409 });
  },
  dispose() { stopping = true; },
} satisfies HostModule;
