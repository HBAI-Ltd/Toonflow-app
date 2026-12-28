export type FfmpegJob = {
  args: string[];
  inputs: { path: string; file: Blob }[];
  outputs: string[];
  probe?: boolean;
  frames?: boolean;
};

type Core = {
  FS: {
    filesystems: { WORKERFS: unknown; MEMFS: unknown };
    mkdir(path: string): void;
    mount(type: unknown, options: object, path: string): void;
    unmount(path: string): void;
    chdir(path: string): void;
    symlink(target: string, path: string): void;
    readFile(path: string): Uint8Array<ArrayBuffer>;
    readdir(path: string): string[];
    unlink(path: string): void;
  };
  exec(...args: string[]): number | Promise<number>;
  ffprobe(...args: string[]): number | Promise<number>;
  reset(): void;
  setLogger(callback: (event: { type: "stdout" | "stderr"; message: string }) => void): void;
  setProgress(callback: (event: { time: number; progress: number }) => void): void;
};

const scope = self as unknown as DedicatedWorkerGlobalScope;
let core: Core | undefined;

// 单线程核心不要求跨源隔离。两个 CDN 都只接受同一 npm 版本的原始文件。
async function download(file: string, digest: string) {
  for (const host of ["https://cdn.jsdelivr.net/npm", "https://unpkg.com"]) {
    try {
      const response = await fetch(host + "/@ffmpeg/core@0.13.0/dist/esm/ffmpeg-core." + file, {
        integrity: "sha256-" + digest, cache: "force-cache", credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(180000),
      });
      if (response.ok) return await response.blob();
    } catch { /* 当前线路不可用或校验失败，尝试下一条。 */ }
  }
  throw new Error("FFmpeg 运行库下载或校验失败，请检查网络后重试");
}

async function load(): Promise<Core> {
  const [script, binary] = await Promise.all([
    download("js", "N2jPaVau1iImPgc4Uej72nD8GO32tNqmbQSuVe0mK18="),
    download("wasm", "g1pt8iHwWQEdtEwtOne9/DAoUY5QXp3rBcOAzMb9WZY="),
  ]);
  const url = URL.createObjectURL(script);
  const wasmURL = URL.createObjectURL(binary);
  try {
    const { default: createFFmpegCore } = await import(/* @vite-ignore */ url);
    // 跟随官方加载协议，在模块地址片段中传递已校验的 WASM 地址。
    const runtime: Core = await createFFmpegCore({ mainScriptUrlOrBlob: url + "#" + btoa(JSON.stringify({ wasmURL })) });
    runtime.FS.mkdir("/inputs");
    runtime.setProgress(({ time, progress }) => {
      if (Number.isFinite(time) && Number.isFinite(progress)) {
        scope.postMessage({ type: "progress", time: time / 1000000, progress: Math.min(1, Math.max(0, progress)) });
      }
    });
    return runtime;
  } finally {
    URL.revokeObjectURL(url);
    URL.revokeObjectURL(wasmURL);
  }
}

async function execute(runtime: Core, { args, inputs, outputs, probe, frames }: FfmpegJob) {
  if (!args.length) return [];
  const fs = runtime.FS;
  const blobs = inputs.map(({ path, file }) => ({ name: path, data: file }));
  if ([...blobs.map(blob => blob.name), ...outputs].some(path => !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(path))) {
    throw new Error("FFmpeg 临时文件名无效");
  }
  let detail = "";
  // segment 在打开下一段前已关闭上一段。及时转移已完成的 RGB 数据，避免整个视频常驻 WASM 堆。
  let previous = "";
  function flushFrame(name: string) {
    const bytes = fs.readFile(name);
    fs.unlink(name);
    scope.postMessage({ type: "frame", name, bytes }, [bytes.buffer]);
  }
  runtime.setLogger(({ type, message }) => {
    if (type === "stderr" && message.trim()) detail = (detail + "\n" + message).slice(-1600);
    const opened = frames && /Opening '(frame\d{8}\.rgb)' for writing/.exec(message)?.[1];
    if (opened) {
      if (previous) flushFrame(previous);
      previous = opened;
    }
    scope.postMessage({ type: "log", stream: type, message });
  });
  // WORKERFS 按需只读 Blob，避免将整段视频复制进内存。每条命令使用独立的临时输出卷。
  fs.mount(fs.filesystems.WORKERFS, { blobs }, "/inputs");
  fs.mount(fs.filesystems.MEMFS, {}, "/tmp");
  try {
    fs.chdir("/tmp");
    for (const { name } of blobs) fs.symlink("/inputs/" + name, name);
    const code = await (probe ? runtime.ffprobe(...args) : runtime.exec(...args));
    if (code !== 0) throw new Error("FFmpeg 处理失败" + detail);
    if (frames) {
      for (const name of fs.readdir(".").sort()) if (/^frame\d{8}\.rgb$/.test(name)) flushFrame(name);
    }
    return outputs.map(path => fs.readFile(path));
  } finally {
    runtime.reset();
    fs.chdir("/");
    fs.unmount("/tmp");
    fs.unmount("/inputs");
  }
}

scope.onmessage = async ({ data }: MessageEvent<FfmpegJob>) => {
  try {
    core ??= await load();
    const files = await execute(core, data);
    scope.postMessage({ type: "done", files }, files.map(file => file.buffer));
  } catch (cause) {
    scope.postMessage({ type: "error", message: cause instanceof Error ? cause.message : "浏览器无法处理此媒体文件" });
  }
};
