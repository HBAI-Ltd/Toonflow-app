import { dirname } from "node:path";
import { mkdir, readFile } from "@toonflow/file";
import { lockWorkspaceFiles, resolveWorkspacePath, writeProjectFile } from "@/utils/workspace/files";

// 阶段只记宿主自己能确定的几步，不解析各家上游的任务状态。
type Stage = "prepare" | "submit" | "generating" | "saving" | "resume";
type Entry =
  | { type: "stage"; at: number; stage: Stage }
  | { type: "request"; at: number; method: string; url: string; status: number; ms: number; ids?: Record<string, string>; repeat?: number; lastAt?: number };
type LogFile = {
  toonflowTaskLog: true;
  taskId: string;
  providerId: string;
  modelId: string;
  startedAt: number;
  endedAt?: number;
  state: string;
  message?: string;
  providerTaskId?: string;
  entries: Entry[];
};

const idHeaders = ["x-request-id", "request-id", "x-trace-id", "trace-id", "traceparent", "x-amzn-requestid", "x-acs-request-id", "x-tt-logid", "cf-ray"];
// ACT: 连续相同的轮询合并成一条，正常任务只有几十条；上限防止异常供应商无休止请求把记录写大，超出后只记阶段。
const maxEntries = 2000;

/** 生成日志与结果放在同一个节点文件夹：结果是 `<类型><任务编号>`加序号，日志是同一前缀加 `.log.json`。 */
export function taskLogPath(outputDirectory: string, mediaType: string, taskId: string) {
  return `${outputDirectory}/${mediaType}${taskId.replaceAll("-", "")}.log.json`;
}

/**
 * 打开一个任务的生成日志；恢复中断的任务时接着原记录写。
 * detailed 为 false（多租户转发）时只记阶段，不记上游地址、请求标识和供应商任务编号。
 */
export async function openTaskLog(options: {
  ownerUserId?: string;
  cwd: string; outputDirectory: string; mediaType: string; taskId: string; providerId: string; modelId: string; startedAt: number; detailed: boolean;
}) {
  const { cwd, taskId, detailed } = options;
  const path = taskLogPath(options.outputDirectory, options.mediaType, taskId);
  const file: LogFile = {
    toonflowTaskLog: true, taskId, providerId: options.providerId, modelId: options.modelId,
    startedAt: options.startedAt, state: "running", entries: [],
  };
  try {
    const saved = JSON.parse((await readFile((await resolveWorkspacePath(cwd, path)).path)).toString("utf8")) as Partial<LogFile>;
    if (saved.toonflowTaskLog === true && saved.taskId === taskId && Array.isArray(saved.entries)) {
      file.entries = saved.entries;
      file.providerTaskId = saved.providerTaskId;
    }
  } catch { /* 第一次运行，或原记录已被删除、损坏时重新记录。 */ }
  let current = file.entries.findLast(entry => entry.type === "stage")?.stage;
  let writing: Promise<void> | undefined;
  let dirty = false;
  let warned = false;

  async function write() {
    const target = await resolveWorkspacePath(cwd, path, true);
    await mkdir(dirname(target.path), { recursive: true });
    const release = lockWorkspaceFiles([target.path]);
    try { await writeProjectFile(target.path, JSON.stringify(file), false, options.ownerUserId); }
    finally { release(); }
  }

  // ACT: 日志只用于排查，写不进去（目录被删、文件正被占用）不影响生成，只提示一次；写入排队合并，同一时刻只有一次写。
  function save(): Promise<void> {
    dirty = true;
    writing ??= (async () => {
      while (dirty) {
        dirty = false;
        await write().catch(cause => {
          if (!warned) console.warn("写入生成日志失败", cause);
          warned = true;
        });
      }
    })().finally(() => {
      writing = undefined;
      if (dirty) void save();
    });
    return writing;
  }

  function stage(next: Stage) {
    if (next === current) return;
    current = next;
    file.entries.push({ type: "stage", at: Date.now(), stage: next });
    void save();
  }

  return {
    enter: stage,
    /** 供应商的一次网络请求：url 由调用方去掉查询参数并遮盖凭据。 */
    request(method: string, url: string, response: Response, ms: number) {
      if (!detailed || file.entries.length >= maxEntries) return;
      const ids = Object.fromEntries(idHeaders.flatMap(name => {
        const value = response.headers.get(name)?.trim();
        return value && value.length <= 256 && /^[\x21-\x7e]+$/.test(value) ? [[name, value]] : [];
      }));
      const at = Date.now();
      const last = file.entries.at(-1);
      if (last?.type === "request" && last.method === method && last.url === url && last.status === response.status) {
        // 合并后保留第一次的时间和最近一次的标识。
        Object.assign(last, { repeat: (last.repeat ?? 1) + 1, lastAt: at, ms, ...(Object.keys(ids).length ? { ids } : {}) });
      } else {
        file.entries.push({ type: "request", at, method, url, status: response.status, ms, ...(Object.keys(ids).length ? { ids } : {}) });
      }
      void save();
    },
    /** 供应商保存了任务凭据，说明上游已经接单，之后到拿到结果都算生成。 */
    accepted(data: Record<string, unknown>) {
      const id = detailed && !file.providerTaskId
        ? [data.taskId, data.task_id, data.id].find(value => (typeof value === "string" && value.trim()) || typeof value === "number") : undefined;
      if (id !== undefined) file.providerTaskId = String(id).slice(0, 256);
      if (!current || current === "prepare" || current === "submit") stage("generating");
      else if (id !== undefined) void save();
    },
    finish(state: string, message?: string) {
      file.state = state;
      file.endedAt = Date.now();
      if (message && state !== "succeeded") file.message = message.slice(0, 2000);
      else delete file.message;
      return save();
    },
  };
}

export type TaskLog = Awaited<ReturnType<typeof openTaskLog>>;
