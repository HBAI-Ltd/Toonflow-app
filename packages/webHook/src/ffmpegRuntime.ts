import { shallowRef } from "vue";
import ffmpegWorker from "./ffmpegWorker.ts?worker&inline";
import type { FfmpegJob } from "./ffmpegWorker";

type Update = { type: "log"; message: string; stream: "stdout" | "stderr" } | { type: "progress"; time: number; progress: number }
  | { type: "frame"; name: string; bytes: Uint8Array };
type OnUpdate = (event: Update) => void | Promise<void>;
type Reply = Update | { type: "done"; files: Uint8Array[] } | { type: "error"; message: string };

let worker: Worker | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
export const ffmpegState = shallowRef<"idle" | "loading" | "ready" | "running" | "error">("idle");
export const ffmpegError = shallowRef("");

function release() {
  worker?.terminate();
  worker = undefined;
  ffmpegState.value = "idle";
}

async function execute(command: FfmpegJob, signal: AbortSignal, update?: OnUpdate) {
  signal.throwIfAborted();
  const active = worker ??= new ffmpegWorker();
  const task = Promise.withResolvers<Uint8Array[]>();
  let pending = Promise.resolve();
  const cancel = () => task.reject(signal.reason);
  signal.addEventListener("abort", cancel, { once: true });
  try {
    active.onerror = event => task.reject(new Error(event.message || "无法启动 FFmpeg 线程"));
    active.onmessage = ({ data }: MessageEvent<Reply>) => {
      if (data.type === "error") task.reject(new Error(data.message));
      else if (data.type === "done") task.resolve(data.files);
      else {
        // 节点收到下一个分段的打开日志就会读取前一段，必须先等文件落盘。
        pending = pending.then(() => update?.(data));
        void pending.catch(task.reject);
      }
    };
    active.postMessage(command);
    return await task.promise;
  } finally {
    active.onerror = active.onmessage = null;
    signal.removeEventListener("abort", cancel);
    await pending;
  }
}

// 一个运行库只有一份虚拟文件系统。串行执行，取消时终止同步 WASM，空闲时回收堆内存。
export async function runFfmpeg(signal: AbortSignal, command?: FfmpegJob, update?: OnUpdate) {
  return navigator.locks.request("toonflow.ffmpeg", { signal }, async () => {
    clearTimeout(idle);
    ffmpegError.value = "";
    try {
      if (!worker) {
        ffmpegState.value = "loading";
        await execute({ args: [], inputs: [], outputs: [] }, signal);
      }
      ffmpegState.value = "running";
      const files = command ? await execute(command, signal, update) : [];
      ffmpegState.value = "ready";
      idle = setTimeout(release, 120000);
      return files;
    } catch (cause) {
      const loading = ffmpegState.value === "loading";
      release();
      if (loading && !signal.aborted) {
        ffmpegState.value = "error";
        ffmpegError.value = cause instanceof Error ? cause.message : "FFmpeg 加载失败";
      }
      throw cause;
    }
  });
}
