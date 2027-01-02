import { randomUUID } from "node:crypto";
import { readFile } from "@toonflow/file";
import { readDocument } from "@/utils/documents";

export type ImportTaskStatus = "parsing" | "parsed" | "failed";

export interface ImportTask {
  id: string;
  status: ImportTaskStatus;
  text?: string;
  error?: string;
  createdAt: number;
}

// ACT: 单进程内存任务表，上限 20 条、TTL 10 分钟；多实例或长任务应改为持久队列。
const maxTasks = 20;
const ttlMs = 10 * 60 * 1000;
const tasks = new Map<string, ImportTask>();

function prune() {
  const now = Date.now();
  for (const [id, task] of tasks) {
    if (now - task.createdAt > ttlMs) tasks.delete(id);
  }
  while (tasks.size >= maxTasks) {
    const oldest = [...tasks.entries()].sort((left, right) => left[1].createdAt - right[1].createdAt)[0];
    if (!oldest) break;
    tasks.delete(oldest[0]);
  }
}

export function createImportTask(name: string, path: string) {
  prune();
  if (tasks.size >= maxTasks) throw Object.assign(new Error("导入任务过多，请稍后重试"), { status: 429 });
  const task: ImportTask = { id: randomUUID(), status: "parsing", createdAt: Date.now() };
  tasks.set(task.id, task);
  void (async () => {
    try {
      const bytes = await readFile(path);
      const parsed = await readDocument(name, bytes);
      const current = tasks.get(task.id);
      if (!current) return;
      current.status = "parsed";
      current.text = parsed.toString("utf8");
    } catch (error) {
      const current = tasks.get(task.id);
      if (!current) return;
      current.status = "failed";
      current.error = error instanceof Error ? error.message : "文件解析失败";
    }
  })();
  return { id: task.id, status: task.status };
}

export function getImportTask(id: string) {
  prune();
  return tasks.get(id);
}