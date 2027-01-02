import { computed, ref } from "vue";
import { defineStore } from "pinia";

// ACT: 会话级统一任务中心。只记录前端已发起的任务，不做持久化，也不代替各业务的真实进度来源。

export type TaskCenterKind = "pipeline" | "import" | "export" | "agent";
export type TaskCenterStatus = "running" | "failed" | "done";

export interface TaskCenterItem {
  id: string;
  kind: TaskCenterKind;
  title: string;
  status: TaskCenterStatus;
  detail?: string;
  error?: string;
  startedAt: number;
  finishedAt?: number;
  target?: { panel?: string; tab?: string };
}

type PanelNavigator = (panel: string, tab?: string) => Promise<boolean>;

export const useTaskCenterStore = defineStore("taskCenter", () => {
  const maxTasks = 50;
  const tasks = ref<TaskCenterItem[]>([]);
  const panelNavigator = ref<PanelNavigator | null>(null);

  function sortTasks() {
    tasks.value.sort((left, right) => {
      if (left.status === "running" && right.status !== "running") return -1;
      if (right.status === "running" && left.status !== "running") return 1;
      return right.startedAt - left.startedAt;
    });
  }

  function start(task: Omit<TaskCenterItem, "status" | "startedAt" | "finishedAt">) {
    // 重试会复用任务标识，整条替换避免沿用上一轮的进度或错误信息。
    const next: TaskCenterItem = { ...task, status: "running", startedAt: Date.now() };
    const index = tasks.value.findIndex(item => item.id === task.id);
    if (index >= 0) tasks.value[index] = next;
    else {
      tasks.value.unshift(next);
      if (tasks.value.length > maxTasks) tasks.value.splice(maxTasks);
    }
    sortTasks();
  }

  function update(id: string, patch: Pick<TaskCenterItem, "detail">) {
    const task = tasks.value.find(item => item.id === id);
    if (task) Object.assign(task, patch);
  }

  function finish(id: string, status: Exclude<TaskCenterStatus, "running">, patch: Partial<Pick<TaskCenterItem, "detail" | "error">> = {}) {
    const task = tasks.value.find(item => item.id === id);
    if (!task) return;
    Object.assign(task, { status, finishedAt: Date.now(), ...patch });
    sortTasks();
  }

  function remove(id: string) {
    tasks.value = tasks.value.filter(item => item.id !== id);
  }

  function clearFinished() {
    tasks.value = tasks.value.filter(item => item.status === "running");
  }

  function setPanelNavigator(navigator: PanelNavigator | null) {
    panelNavigator.value = navigator;
  }

  async function navigate(target: { panel?: string; tab?: string }) {
    const navigator = panelNavigator.value;
    if (!target.panel || !navigator) return false;
    try {
      return await navigator(target.panel, target.tab);
    } catch {
      return false;
    }
  }

  const runningCount = computed(() => tasks.value.filter(item => item.status === "running").length);
  const failedCount = computed(() => tasks.value.filter(item => item.status === "failed").length);
  const finishedCount = computed(() => tasks.value.filter(item => item.status !== "running").length);

  return {
    tasks, panelNavigator,
    runningCount, failedCount, finishedCount,
    start, update, finish, remove, clearFinished, setPanelNavigator, navigate,
  };
});
