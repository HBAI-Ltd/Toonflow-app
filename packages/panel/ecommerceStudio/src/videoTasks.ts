import { onMounted, onScopeDispose, reactive, ref, type InjectionKey } from "vue";
import { usePanel, type PanelAi } from "@toonflow/panel-scaffold/runtime";

export type VideoRequest = Parameters<PanelAi["generateVideo"]>[0];
export type VideoRecord = Pick<VideoRequest, "prompt" | "duration" | "resolution" | "ratio"> & {
  taskId: string;
  createdAt: number;
  model: string;
  pending: boolean;
  paths?: string[];
  error?: string;
};

const folder = "videoRecords";
const recordName = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.json$/i;
export const videoTasksKey: InjectionKey<ReturnType<typeof useVideoTasks>> = Symbol("videoTasks");

function validPath(path: unknown): path is string {
  return typeof path === "string" && /^assets\/generated\/[\w-]+\.[a-z0-9]+$/i.test(path);
}

function validText(text: unknown): text is string {
  return typeof text === "string" && !!text.trim();
}

function validateRecord(record: VideoRecord, name: string) {
  if (!record || !validText(record.taskId) || record.taskId + ".json" !== name
    || !Number.isSafeInteger(record.createdAt) || record.createdAt <= 0
    || !validText(record.prompt) || !validText(record.model) || typeof record.pending !== "boolean"
    || (record.duration !== undefined && !(Number.isFinite(record.duration) && record.duration > 0))
    || (record.resolution !== undefined && !validText(record.resolution))
    || (record.ratio !== undefined && !validText(record.ratio))
    || (record.paths !== undefined && (!Array.isArray(record.paths) || !record.paths.length || !record.paths.every(validPath)))
    || (record.error !== undefined && !validText(record.error))
    || [record.pending, !!record.paths, !!record.error].filter(Boolean).length !== 1) {
    throw new Error("视频记录格式有误，请检查 " + folder + "/" + name);
  }
  return record;
}

function errorText(error: unknown) {
  return error instanceof Error && error.message.trim() ? error.message : "视频生成失败";
}

export function useVideoTasks() {
  const { files, ai } = usePanel();
  const directory = files.directory.value!;
  const workspace = files.getWorkspaceFiles();
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const records = ref<VideoRecord[]>([]);
  const running = reactive(new Map<string, number | undefined>());
  const promptEditors = new Set<(prompt: string) => Promise<void>>();
  const loadError = ref("");
  const loading = ref(true);
  onScopeDispose(() => lifetime.abort());

  onMounted(async () => {
    try {
      const { entries } = await workspace.list();
      if (!entries.some(item => item.name === folder)) return;
      const history = (await workspace.list(folder)).entries.filter(item => item.type === "file" && recordName.test(item.name));
      // 每个任务独立保存。分批读取，损坏的记录不影响其他成片。
      for (let offset = 0; offset < history.length; offset += 10) {
        signal.throwIfAborted();
        const batch = await Promise.allSettled(history.slice(offset, offset + 10).map(async ({ name }) =>
          validateRecord(await workspace.readJson<VideoRecord>(folder + "/" + name), name)));
        if (signal.aborted) return;
        for (const result of batch) {
          if (result.status === "rejected") {
            loadError.value = "部分生成记录无法读取。" + errorText(result.reason);
            continue;
          }
          const item = result.value;
          if (records.value.some(record => record.taskId === item.taskId)) continue;
          records.value.push(item);
          if (item.pending) void run(records.value.at(-1)!);
        }
        records.value.sort((a, b) => b.createdAt - a.createdAt);
      }
    } catch (error) {
      if (!signal.aborted) loadError.value = "读取生成记录失败。" + errorText(error);
    } finally { loading.value = false; }
  });

  async function start(taskId: string, request: VideoRequest, model: string) {
    signal.throwIfAborted();
    if (!directory || directory !== request.directory) throw new Error("请重新打开电商项目");
    if (!recordName.test(taskId + ".json")) throw new Error("视频提问编号无效");
    const { prompt, duration, resolution, ratio } = request;
    const record = reactive<VideoRecord>({
      taskId, createdAt: Date.now(), model, prompt, duration, resolution, ratio, pending: true,
    });
    // 一个工具提问只对应一个任务。先独占写入，重开时只查询原编号。
    await workspace.writeJson(folder + "/" + record.taskId + ".json", record, true);
    signal.throwIfAborted();
    records.value.unshift(record);
    await run(record, request);
    return record;
  }

  async function run(record: VideoRecord, request?: VideoRequest) {
    const { taskId } = record;
    if (signal.aborted || !record.pending || running.has(taskId)) return;
    running.set(taskId, undefined);
    let settled = false;
    const options: NonNullable<Parameters<PanelAi["generateVideo"]>[2]> = {
      taskId,
      onStatus(status) {
        if (status.taskId !== taskId || status.nodeId || status.canvasPath) throw new Error("视频任务归属不匹配");
        if (status.elapsed !== undefined) running.set(taskId, Math.floor(status.elapsed / 1000));
        // 未查到编号时可能仍在提交，或当前账号无权恢复。保留原记录。
        settled = !!status.result && status.result.code !== 404 && !(status.state === "interrupted" && status.resumable);
      },
    };
    try {
      try {
        const results = request
          ? await ai.generateVideo(request, signal, options)
          : await ai.resumeMedia(directory, taskId, signal, options);
        settled = true;
        if (!results.length || results.some(item => item.mediaType !== "video" || !validPath(item.path))) {
          throw new Error("模型没有返回有效的项目视频");
        }
        record.paths = results.map(item => item.path);
        record.error = undefined;
      } catch (error) {
        if (signal.aborted) return;
        record.error = errorText(error);
        if (!settled && !(error as { mediaTaskRejected?: boolean })?.mediaTaskRejected) return;
      }
      record.pending = false;
      const name = taskId + ".json";
      const path = folder + "/" + name;
      const snapshot = await workspace.readTextSnapshot(path);
      const saved = validateRecord(JSON.parse(snapshot.text), name);
      if (saved.pending) await workspace.writeTextSnapshot(path, JSON.stringify(record), snapshot);
      else Object.assign(record, { error: undefined, paths: undefined }, saved);
    } catch (error) {
      record.error = [record.error, "生成记录未能保存。" + errorText(error)].filter(Boolean).join(" ");
    } finally {
      running.delete(taskId);
    }
  }

  return { records, running, promptEditors, loading, loadError, start, resume: (record: VideoRecord) => run(record) };
}
