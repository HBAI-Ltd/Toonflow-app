import { inject, provide, shallowReactive, watch, type InjectionKey } from "vue";
import { inspectMediaTasks } from "@toonflow/nodes-scaffold/nodeAi";
import { mobileConnection } from "@/lib/mobile";
import { currentUser, publicWeb } from "@/stores/multiTenant";

type Activity = { pending: string[]; review: boolean; unread: boolean };
type Panel = { canvasId: string; canvasReady: boolean; getMentionNodes(): { data?: unknown }[] };
const activityKey: InjectionKey<{
  label(path: string, folder?: boolean): string;
  refresh(signal: AbortSignal): Promise<void>;
}> = Symbol("canvasActivity");
export const useCanvasActivity = () => inject(activityKey)!;

function validCanvas(path: unknown): path is string {
  return typeof path === "string" && path.length <= 4096 && /\.json$/i.test(path) && !/[:\\\0]/.test(path) &&
    path.split("/").every(part => part && part !== "." && part !== "..");
}

// 每个项目宿主只有一份记录。常驻后台的画布能更新进度，但不能把自己记成用户最后看的画布。
export function provideCanvasActivity(directory: string, active: () => string, panels: () => Iterable<Panel>) {
  const user = currentUser.value?.id;
  const host = mobileConnection.value.mode === "remote" ? mobileConnection.value.url : "local";
  const key = JSON.stringify(["toonflow.canvasActivity", host, user, directory]);
  const items = shallowReactive(new Map<string, Activity>());
  let last: string | undefined;
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (validCanvas(saved?.last)) last = saved.last;
    if (Array.isArray(saved?.items)) for (const item of saved.items) {
      if (!validCanvas(item?.path) || !Array.isArray(item.pending)) continue;
      if (item.pending.every((id: unknown) => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id))) {
        items.set(item.path, { pending: item.pending, review: item.review === true, unread: item.unread === true });
      }
    }
  } catch { /* 禁用本地存储时仍可在当前项目内切换。 */ }
  const preferred = last;
  let previous = "";
  function save() {
    const value = JSON.stringify({ last, items: [...items].map(([path, item]) => ({ path, ...item })) });
    if (previous === value || !directory || publicWeb.value && !user) return;
    previous = value;
    try { localStorage.setItem(key, value); } catch { /* 存储不可用不影响画布或任务的保存。 */ }
  }
  function update(path: string, item: Activity) {
    if (item.pending.length || item.unread || item.review) items.set(path, item);
    else items.delete(path);
  }
  watch(() => [...panels()].filter(panel => panel.canvasReady && panel.canvasId).map(panel => ({
    path: panel.canvasId,
    tasks: panel.getMentionNodes().flatMap(node => {
      const value = (node.data as { mediaTask?: unknown } | undefined)?.mediaTask;
      return (Array.isArray(value) ? value : [value]).flatMap(task => {
        if (typeof task?.taskId !== "string" || !/^[0-9a-f-]{36}$/i.test(task.taskId) || task.directory !== directory || task.waitingStopped) return [];
        if (publicWeb.value && (!user || task.peer !== user)) return [];
        return [{ id: task.taskId as string, state: task.state as string, applied: !!task.applied }];
      });
    }),
  })), canvases => {
    for (const { path, tasks } of canvases) {
      const old = items.get(path);
      const pending = tasks.filter(task => task.state === "running" || task.state === "submitting").map(task => task.id);
      const review = tasks.some(task => task.state === "interrupted");
      const unread = active() !== path && (!!old?.unread || tasks.some(task => task.state === "succeeded" &&
        (old?.pending.includes(task.id) || !task.applied)));
      update(path, { pending, review, unread });
    }
    if (canvases.length) save();
  }, { immediate: true, flush: "post" });
  watch(active, path => {
    if (!path) return;
    last = path;
    const item = items.get(path);
    if (item?.unread) update(path, { ...item, unread: false });
    save();
  }, { immediate: true, flush: "post" });

  // 重开项目后，后台画布还没挂载。仅在打开列表时按原编号核实，既不扫描项目内容也不恢复任务。
  async function refresh(signal: AbortSignal) {
    const live = new Set([...panels()].map(panel => panel.canvasId));
    for (const [path, item] of [...items]) {
      if (!item.pending.length || live.has(path) || signal.aborted) continue;
      try {
        const results = [];
        for (let start = 0; start < item.pending.length; start += 100) {
          results.push(...await inspectMediaTasks(directory, item.pending.slice(start, start + 100), signal));
        }
        if (signal.aborted || items.get(path) !== item || active() === path) continue;
        update(path, {
          pending: results.filter(task => task.state === "running").map(task => task.taskId),
          unread: item.unread || results.some(task => task.state === "succeeded"),
          review: item.review || results.some(task => task.state === "interrupted" || !task.state),
        });
        save();
      } catch { /* 查询失败时保留上次进度，查看画布仍按原任务恢复。 */ }
    }
  }
  function label(path: string, folder = false) {
    const status = folder ? [...items].filter(([id]) => id.startsWith(path + "/")).map(([, item]) => item) : [items.get(path)];
    return [status.some(item => item?.pending.length) && "生成中", status.some(item => item?.review) && "待复查",
      status.some(item => item?.unread) && "有新结果"].filter(Boolean).join(" · ");
  }
  provide(activityKey, { label, refresh });
  return { preferred, move(path: string, target?: string) {
    for (const [id, item] of [...items]) if (id === path || id.startsWith(path + "/")) {
      items.delete(id);
      if (target) items.set(target + id.slice(path.length), item);
    }
    if (last && (last === path || last.startsWith(path + "/"))) last = target && target + last.slice(path.length);
    save();
  } };
}
