import { appendMarkdownBlocks, createMarkdownBlockState, type MarkdownBlockResult, type MarkdownBlockState } from "./markdownBlockSegments";

type WorkerResult = MarkdownBlockResult & { id: string; generation: number };
type WorkerMessage =
  | { type: "append"; id: string; generation: number; delta: string; done: boolean }
  | { type: "reset"; id: string; generation: number };
type Listener = (result: MarkdownBlockResult | undefined) => void;
type ListenerState = { generation: number; listener: Listener };

let worker: Worker | null | undefined;
let nextGeneration = 0;
const listeners = new Map<string, ListenerState>();
const fallbackStates = new Map<string, MarkdownBlockState>();

function disableWorker() {
  if (!worker) return;
  worker.terminate();
  worker = null;
  const pending = [...listeners.values()];
  listeners.clear();
  for (const entry of pending) entry.listener(undefined);
}

function getWorker() {
  // 首次流式输出才创建。失败后保持同步切块，避免每个增量都重复尝试。
  if (worker !== undefined) return worker;
  try {
    worker = new Worker(new URL("./markdownBlockWorker.ts", import.meta.url), { type: "module" });
    worker.addEventListener("message", event => {
      const result = event.data as WorkerResult;
      const entry = listeners.get(result.id);
      if (!entry || entry.generation !== result.generation) return;
      if (result.done) listeners.delete(result.id);
      entry.listener(result);
    });
    worker.addEventListener("error", disableWorker);
    worker.addEventListener("messageerror", disableWorker);
  } catch {
    worker = null;
  }
  return worker;
}

export function updateMarkdownBlocks(id: string, delta: string, done: boolean, listener: Listener) {
  const current = getWorker();
  if (current) {
    const generation = listeners.get(id)?.generation ?? ++nextGeneration;
    listeners.set(id, { generation, listener });
    const message: WorkerMessage = { type: "append", id, generation, delta, done };
    try {
      current.postMessage(message);
    } catch {
      disableWorker();
    }
    return;
  }
  const state = fallbackStates.get(id) ?? createMarkdownBlockState();
  fallbackStates.set(id, state);
  listener(appendMarkdownBlocks(state, delta, done));
  if (done) fallbackStates.delete(id);
}

export function releaseMarkdownBlocks(id: string) {
  fallbackStates.delete(id);
  const entry = listeners.get(id);
  if (!entry || !worker) return;
  listeners.delete(id);
  try {
    worker.postMessage({ type: "reset", id, generation: entry.generation } satisfies WorkerMessage);
  } catch {
    disableWorker();
  }
}
