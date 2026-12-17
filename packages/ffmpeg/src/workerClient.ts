import { AsyncResource } from "node:async_hooks";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Worker } from "node:worker_threads";
import { copyFile, isStoragePath, mkdir, mkdtemp, readdir, rm, stat } from "@toonflow/file";
import { serializeError } from "./remote";
import type { BrowserFfmpegRequest, FfmpegRemoteEvent } from "./browserTypes";

type WorkerError = ReturnType<typeof serializeError>;
type WorkerOperation = { type: "version"; path: string; name: string }
  | { type: "execute"; cwd: string; paths: { ffmpeg: string; ffprobe: string }; request: BrowserFfmpegRequest };
export type FfmpegWorkerRequest = { id: string } & (WorkerOperation | { type: "cancel"; reason: WorkerError });
export type FfmpegWorkerResponse = { id: string } & (
  { type: "event"; event: FfmpegRemoteEvent } | { type: "done"; version?: string } | { type: "error"; error: WorkerError }
);
type PendingRequest = {
  emit: (event: FfmpegRemoteEvent) => void;
  finish: (error?: unknown, version?: string) => void;
};

let worker: Worker | undefined;
const pending = new Map<string, PendingRequest>();

function getWorker() {
  if (worker) return worker;
  // ACT: 源码直接运行 TS；server 和桌面构建将独立 JS 入口放在主 bundle 同目录。
  const path = new URL(import.meta.url.endsWith(".ts") ? "./ffmpegWorker.ts" : "./ffmpegWorker.js", import.meta.url);
  const current = worker = new Worker(path);
  current.on("message", (message: FfmpegWorkerResponse) => {
    const task = pending.get(message.id);
    if (!task) return;
    if (message.type === "event") task.emit(message.event);
    else if (message.type === "error") task.finish(Object.assign(new Error(message.error.message), message.error));
    else task.finish(undefined, message.version);
  });
  const fail = (error: Error) => {
    if (worker !== current) return;
    worker = undefined;
    for (const task of [...pending.values()]) task.finish(error);
  };
  current.on("error", fail);
  current.on("exit", code => fail(new Error(`FFmpeg 工作线程已退出（${code}）`)));
  current.unref();
  return current;
}

function send(operation: WorkerOperation, emit: (event: FfmpegRemoteEvent) => void, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const current = getWorker();
  const id = crypto.randomUUID();
  const onEvent = AsyncResource.bind(emit, "ffmpegRequest");
  return new Promise<string | undefined>((resolve, reject) => {
    let callbackError: Error | undefined;
    const cancel = (reason: unknown) => current.postMessage({ id, type: "cancel", reason: serializeError(reason) } satisfies FfmpegWorkerRequest);
    const abort = () => cancel(signal?.reason);
    const finish = (error?: unknown, version?: string) => {
      if (!pending.delete(id)) return;
      signal?.removeEventListener("abort", abort);
      if (!pending.size) current.unref();
      if (error !== undefined || callbackError !== undefined) reject(error ?? callbackError);
      else resolve(version);
    };
    pending.set(id, {
      finish,
      emit: event => {
        if (callbackError !== undefined) return;
        try { onEvent(event); }
        catch (error) {
          callbackError = error instanceof Error ? error : new Error(String(error));
          cancel(error);
        }
      },
    });
    signal?.addEventListener("abort", abort, { once: true });
    current.ref();
    try { current.postMessage({ ...operation, id } satisfies FfmpegWorkerRequest); }
    catch (error) { finish(error); }
  });
}

export async function readVersionInWorker(path: string, name: string, signal?: AbortSignal): Promise<string> {
  const version = await send({ type: "version", path, name }, () => {}, signal);
  signal?.throwIfAborted();
  return version!;
}

export async function executeFfmpegInWorker(
  cwd: string,
  paths: { ffmpeg: string; ffprobe: string },
  request: BrowserFfmpegRequest,
  emit: (event: FfmpegRemoteEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  if (!isStoragePath(cwd)) {
    await send({ type: "execute", cwd, paths, request }, emit, signal);
    return;
  }
  await withLocalWorkspace(cwd, request, (local, staged) => send({ type: "execute", cwd: local, paths, request: staged }, emit, signal).then(() => {}));
}

const inputMethods = new Set(["input", "addInput", "mergeAdd"]);
const outputMethods = new Set(["output", "addOutput", "save", "saveToFile", "concat", "concatenate", "mergeToFile"]);
const screenshotMethods = new Set(["takeScreenshots", "thumbnail", "thumbnails", "screenshot", "screenshots"]);

// 工作区在文件存储里时：FFmpeg 是外部程序，工作线程里也没有挂载存储。先把显式输入（input、addInput、mergeAdd 与 options.source）
// 复制到本机临时目录的同一相对位置，在临时目录里执行，结束后把临时目录里新出现或有改动的文件写回存储，最后删掉临时目录。
// ACT: 清单文件、滤镜里间接引用的文件不会复制过去，会按找不到文件报错；输入输出都经本机磁盘中转，大文件较慢。
async function withLocalWorkspace(cwd: string, request: BrowserFfmpegRequest, run: (local: string, request: BrowserFfmpegRequest) => Promise<void>) {
  const local = await mkdtemp(join(tmpdir(), "toonflowFfmpeg"));
  const staged = new Map<string, { size: number; mtimeMs: number }>();
  // 工作区内的路径换算成相对位置；工作区外或不是字符串的原样交给 FFmpeg 的路径检查去拒绝。
  const offsetOf = (value: unknown) => {
    if (typeof value !== "string") return undefined;
    const offset = relative(cwd, resolve(cwd, value));
    return offset && offset !== ".." && !offset.startsWith(`..${sep}`) && !isAbsolute(offset) ? offset : undefined;
  };
  const localPath = (value: unknown) => {
    const offset = offsetOf(value);
    return offset !== undefined && isAbsolute(value as string) ? join(local, offset) : value;
  };
  const mapCall = (call: BrowserFfmpegRequest["operation"]) => inputMethods.has(call.method) || outputMethods.has(call.method)
    ? { ...call, args: [localPath(call.args[0]), ...call.args.slice(1)] } : call;
  async function upload(directory: string) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const source = join(directory, entry.name);
      if (entry.isDirectory()) { await upload(source); continue; }
      const offset = relative(local, source);
      const info = await stat(source);
      const before = staged.get(offset);
      if (before && before.size === info.size && before.mtimeMs === info.mtimeMs) continue;
      await mkdir(dirname(join(cwd, offset)), { recursive: true });
      await copyFile(source, join(cwd, offset));
    }
  }
  try {
    const inputs = [...request.calls.filter(call => inputMethods.has(call.method)).map(call => call.args[0]), request.options.source];
    for (const offset of new Set(inputs.map(offsetOf).filter(value => value !== undefined))) {
      const target = join(local, offset);
      await mkdir(dirname(target), { recursive: true });
      // 输入不存在时不在这里报错，交给 FFmpeg 给出原本的错误。
      try { await copyFile(join(cwd, offset), target); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
      const info = await stat(target);
      staged.set(offset, { size: info.size, mtimeMs: info.mtimeMs });
    }
    // 输出所在的文件夹（含截图的 folder 与 options.cwd）在临时目录里先建好。
    const outputs = [...request.calls, request.operation].filter(call => outputMethods.has(call.method)).map(call => offsetOf(call.args[0]));
    const folders = [...screenshotMethods.has(request.operation.method) ? [(request.operation.args[0] as { folder?: unknown } | undefined)?.folder] : [], request.options.cwd]
      .map(offsetOf);
    for (const offset of outputs) if (offset !== undefined) await mkdir(dirname(join(local, offset)), { recursive: true });
    for (const offset of folders) if (offset !== undefined) await mkdir(join(local, offset), { recursive: true });
    await run(local, {
      ...request, directory: local, calls: request.calls.map(mapCall), operation: mapCall(request.operation),
      options: { ...request.options, ...typeof request.options.source === "string" ? { source: localPath(request.options.source) as string } : {},
        ...typeof request.options.cwd === "string" ? { cwd: localPath(request.options.cwd) as string } : {} },
    });
  } finally {
    try { await upload(local); }
    finally { await rm(local, { recursive: true, force: true }); }
  }
}
