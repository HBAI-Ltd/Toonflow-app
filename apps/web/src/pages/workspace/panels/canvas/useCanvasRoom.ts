import axios from "axios";
import { nextTick, onScopeDispose, watch } from "vue";
import { isEqual } from "lodash-es";
import { ElMessage } from "element-plus";
import type { CollabRoom } from "@/lib/collab";
import { applyCanvasDelta, canvasDelta, submitCanvas, type CanvasCommit, type CanvasElements, type CanvasOperation } from "@/lib/canvasDelta";
import { requestPageReconnect } from "@/lib/pageEvents";
import useWorkspaceFiles, { type TextSnapshot } from "@/lib/workspaceFiles";

type Change = CanvasElements & { removedNodes: string[]; removedEdges: string[] };
type State = {
  directory: string; canvas: string; revision: string; identity: string;
  disk: CanvasElements; view: CanvasElements;
  operations: CanvasOperation[]; events: CanvasCommit[]; reload: boolean;
  removing?: boolean;
};

function parse(text: string): CanvasElements {
  const data = JSON.parse(text);
  if (data?.toonflowCanvas !== true || !Array.isArray(data.nodes) || !Array.isArray(data.edges)) throw new Error("画布文件格式无效");
  return { nodes: data.nodes, edges: data.edges };
}

export function useCanvasRoom(options: {
  room?: CollabRoom;
  serialize: () => string;
  dirty: () => boolean;
  apply: (change: Change, order?: CanvasElements) => void;
  conflict: (draft: string) => void;
  schedule: () => void;
  active: () => boolean;
}) {
  let state: State | undefined;
  let reading = 0;

  // 正常消息按提交顺序应用。重连或版本断档时读回服务端快照。
  function show(current: State, next: CanvasElements) {
    const change: Change = { nodes: [], edges: [], removedNodes: [], removedEdges: [] };
    for (const kind of ["nodes", "edges"] as const) {
      const prior = new Map(current.view[kind].map(item => [item.id, item] as const));
      for (const item of next[kind]) {
        if (!isEqual(prior.get(item.id), item)) {
          if (kind === "nodes") change.nodes.push(structuredClone(item) as CanvasElements["nodes"][number]);
          else change.edges.push(structuredClone(item) as CanvasElements["edges"][number]);
        }
        prior.delete(item.id);
      }
      if (kind === "nodes") change.removedNodes = [...prior.keys()];
      else change.removedEdges = [...prior.keys()];
    }
    options.apply(change, next === current.disk ? next : undefined);
    current.view = parse(options.serialize());
    // Vue Flow 按 ID 复用组件，挂载时只取一次节点引用。先让删除真正卸载，
    // 再处理同一批消息里的撤销，否则组件仍绑定旧对象，新节点量完尺寸也会一直隐藏。
    if (change.removedNodes.length || change.removedEdges.length) {
      current.removing = true;
      void nextTick(() => {
        current.removing = false;
        if (state === current && current.events.length && !current.reload) drain();
      });
    }
  }

  async function refresh(signal?: AbortSignal) {
    const current = state;
    if (!current || !options.room?.client.value) return;
    current.reload = true;
    if (options.dirty() || current.operations.length) return;
    const request = ++reading;
    const revision = current.revision;
    // 读请求开始之前的事件都已落盘。之后到达的增量保留到版本核对完成。
    current.events.length = 0;
    try {
      const snapshot = await useWorkspaceFiles(current.directory).readTextSnapshot(current.canvas, { signal });
      if (signal?.aborted || state !== current || request !== reading || options.dirty() || current.revision !== revision) return;
      if (current.identity !== snapshot.identity) throw new Error("原画布已移动或被替换，请重新打开画布");
      const last = current.events.findLastIndex(event => event.revision === snapshot.revision);
      current.events.splice(0, last + 1);
      if (snapshot.revision !== revision) {
        current.disk = parse(snapshot.text);
        show(current, current.disk);
        current.revision = snapshot.revision;
      }
      current.reload = false;
      drain();
    } catch (error) {
      if (signal?.aborted || state !== current || request !== reading) return;
      if (axios.isAxiosError(error) && (!error.response || error.response.status >= 500)) requestPageReconnect();
      else ElMessage.error(error instanceof Error ? error.message : "画布同步失败");
    }
  }

  function drain() {
    const current = state;
    if (!current || options.dirty() || current.operations.length) return;
    if (current.reload) return void refresh();
    while (!current.removing && current.events.length) {
      const event = current.events.shift()!;
      if (event.revision === current.revision) continue;
      if (event.before !== current.revision) return void refresh();
      try {
        const next = structuredClone(current.view);
        applyCanvasDelta(current.disk, event.delta);
        applyCanvasDelta(next, event.delta);
        show(current, next);
        current.revision = event.revision;
      } catch {
        return void refresh();
      }
    }
  }

  function receive(event: CanvasCommit) {
    // 撤销可回到相同摘要。前一笔回执尚未到达时，不能按当前摘要提前丢弃回退事件。
    if (!state || event.canvas !== state.canvas || event.identity !== state.identity) return;
    state.events.push(event);
    if (!state.reload) drain();
  }

  function open(directory: string, canvas: string, snapshot: TextSnapshot, operations: CanvasOperation[] = []) {
    state = { directory, canvas, revision: snapshot.revision, identity: snapshot.identity, disk: parse(snapshot.text), view: parse(options.serialize()),
      operations, events: [], reload: false };
    if (operations.length) {
      state.revision = "";
      state.reload = true;
      options.schedule();
    } else void refresh();
  }

  // 在途操作与其后的修改分开编号。断网、刷新后按原顺序核对回执，不重新提交已确认的旧值。
  function capture(current: State) {
    const view = parse(options.serialize());
    const delta = canvasDelta(current.disk, current.view, view);
    current.view = view;
    if (!delta.nodes.length && !delta.edges.length) return;
    current.operations.push({ operationId: crypto.randomUUID(), identity: current.identity, delta });
    applyCanvasDelta(current.disk, delta);
  }

  async function save(directory: string, canvas: string) {
    const current = state;
    if (!current || current.canvas !== canvas || current.directory !== directory) throw new Error("画布已切换，未提交修改");
    capture(current);
    while (current.operations.length) {
      const operation = current.operations[0]!;
      try {
        const result = await submitCanvas(directory, canvas, options.room, operation);
        if (state !== current) return;
        current.operations.shift();
        // 自身回声可能早于或晚于 HTTP 回执。断档时补读，不能把其他人的提交当作本地基线。
        current.events = current.events.filter(event => event.operationId !== operation.operationId);
        if (result.duplicate || result.before !== current.revision) {
          current.reload = true;
          current.revision = "";
        } else current.revision = result.revision;
      } catch (error) {
        if (state !== current) return;
        if (axios.isAxiosError(error)) {
          if (!error.response || [502, 503, 504].includes(error.response.status) || error.response.data?.data?.code === "EROOMCLOSED") {
            requestPageReconnect();
          }
          if (error.response?.status === 409 && error.response.data?.data?.code === "ESTALE") {
            const snapshot = await useWorkspaceFiles(directory).readTextSnapshot(canvas);
            if (state !== current) return;
            if (snapshot.identity !== current.identity) throw error;
            // 服务端拒绝整批时保留可复制的原始修改，禁止把旧值改配新版本自动重试。
            capture(current);
            const disk = parse(snapshot.text);
            current.disk = disk;
            show(current, disk);
            current.revision = snapshot.revision;
            current.reload = true;
            options.conflict(JSON.stringify(current.operations, null, 2));
            current.operations.length = 0;
            drain();
          }
        }
        throw error;
      }
    }
  }

  function draft() {
    if (!state) return;
    capture(state);
    if (state.operations.length) return state.operations;
  }

  function resume() {
    if (state && options.active() && document.visibilityState === "visible") void refresh();
  }
  watch(options.active, active => { if (active) resume(); });
  window.addEventListener("focus", resume);
  const timer = setInterval(resume, 30000);
  onScopeDispose(() => {
    clearInterval(timer);
    window.removeEventListener("focus", resume);
    state = undefined;
  });
  return { open, receive, save, draft, drain, refresh, close: () => { state = undefined; },
    rename: (canvas: string, identity: string) => {
      if (!state) return;
      reading++;
      state.canvas = canvas;
      state.identity = identity;
      state.events.length = 0;
      state.reload = true;
      drain();
    } };
}
