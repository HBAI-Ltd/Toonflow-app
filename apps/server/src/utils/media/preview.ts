import { mkdtemp, readFile, realpath, rm, stat, writeFile } from "@toonflow/file";
import { mediaInputOptions } from "@toonflow/ffmpeg";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { mediaEnvironment, prepareWorkspaceFfmpeg } from "@/utils/ffmpeg";
import { isEnabled } from "@/utils/multiTenant/mode";

export type PreviewKind = "video" | "image" | "audio";

// 模型处理可能再调用兼容预览，两类任务各有两个名额，避免相互等待。
const conversions = { running: 0, queue: new Set<() => void>() };
const models = { running: 0, queue: new Set<() => void>() };
const previewLimit = 100 * 1024 * 1024;

export function acquireMediaSlot(signal: AbortSignal, kind: "media" | "model" = "media") {
  signal.throwIfAborted();
  const slots = kind === "model" ? models : conversions;
  if (kind === "model" && slots.queue.size >= 8) throw Object.assign(new Error("本地模型正在运行，请稍后再试"), { status: 429 });
  return new Promise<() => void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => { clearTimeout(timer); slots.queue.delete(start); reject(signal.reason); };
    const start = () => {
      clearTimeout(timer);
      slots.queue.delete(start);
      signal.removeEventListener("abort", cancel);
      if (signal.aborted) { reject(signal.reason); return; }
      slots.running++;
      resolve(() => {
        slots.running--;
        slots.queue.values().next().value?.();
      });
    };
    // ACT: 单进程最多并行转换两个媒体；等待最多两分钟，取消即出队，不占用 FFmpeg 或临时磁盘。
    if (slots.running < 2) start();
    else {
      slots.queue.add(start);
      signal.addEventListener("abort", cancel, { once: true });
      timer = setTimeout(() => {
        slots.queue.delete(start);
        signal.removeEventListener("abort", cancel);
        reject(Object.assign(new Error("媒体处理等待超时，请稍后重试"), { status: 504 }));
      }, 120000);
    }
  });
}

export async function createPreview(content: Buffer, kind: PreviewKind, signal: AbortSignal, maxImagePixels?: number) {
  const release = await acquireMediaSlot(signal);
  const timeout = AbortSignal.timeout(120000);
  const active = AbortSignal.any([signal, timeout]);
  let temporaryRoot = "";
  let directory: string | undefined;
  try {
    const paths = await prepareWorkspaceFfmpeg(active);
    active.throwIfAborted();
    temporaryRoot = await realpath(tmpdir());
    directory = await mkdtemp(join(temporaryRoot, "toonflowMediaPreview"));
    const source = join(directory, "source");
    const output = join(directory, kind === "video" ? "preview.mp4" : kind === "image" ? "preview.png" : "preview.mp3");
    await writeFile(source, content, { flag: "wx", mode: 0o600, signal: active });
    const restricted = isEnabled();
    const inputOptions = mediaInputOptions(content, restricted ? kind : false);
    if (restricted && kind !== "video") inputOptions.push("-threads", "1");
    const outputOptions = kind === "video"
      ? ["-map", "0:V:0", "-map", "0:a:0?", "-c:v", "libx264", "-preset", "fast", "-crf", "18",
        "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-movflags", "+faststart"]
      : kind === "image"
        ? ["-map", "0:v:0", "-frames:v", "1", "-c:v", "png", "-f", "image2", "-update", "1"]
        : ["-map", "0:a:0", "-c:a", "libmp3lame", "-b:a", "192k", "-ar", "48000", "-ac", "2"];
    active.throwIfAborted();
    const child = Bun.spawn([paths.ffmpeg, "-hide_banner", "-v", "error", "-nostdin", "-n",
      ...inputOptions, ...(kind === "image" && maxImagePixels ? ["-max_pixels", String(maxImagePixels)] : []), "-i", source,
      ...outputOptions, ...(restricted && kind === "image" ? ["-threads", "1"] : []),
      "-map_metadata", "-1", "-fs", String(previewLimit), output], {
      cwd: directory, stdin: "ignore", stdout: "ignore", stderr: "pipe", windowsHide: true, signal: active,
      env: mediaEnvironment(),
    });
    const readErrors = async () => {
      const decoder = new TextDecoder();
      let details = "";
      for await (const chunk of child.stderr) details = (details + decoder.decode(chunk, { stream: true })).slice(-2000);
      return details + decoder.decode();
    };
    const [details, code] = await Promise.all([readErrors(), child.exited]).finally(() => child.exited);
    active.throwIfAborted();
    if (code !== 0) {
      console.warn("兼容预览生成失败", details.trim());
      throw Object.assign(new Error("无法生成兼容预览，文件格式或编码不受支持"), { status: 422 });
    }
    // FFmpeg 达到 -fs 会结束输出且可能超过阈值；不能把这种截断预览当成功返回。
    if ((await stat(output)).size >= previewLimit) throw Object.assign(new Error("兼容预览超过 100 MB，请使用较短或较小的媒体文件"), { status: 413 });
    const data = await readFile(output, { signal: active });
    if (!data.length) throw Object.assign(new Error("兼容预览内容为空"), { status: 422 });
    return { data, mimeType: kind === "video" ? "video/mp4" : kind === "image" ? "image/png" : "audio/mpeg" };
  } catch (error) {
    if (timeout.aborted && !signal.aborted) throw Object.assign(new Error("兼容预览生成超时，请使用较短或较小的媒体文件"), { status: 504 });
    throw error;
  } finally {
    // 目录只由本次 mkdtemp 创建，永不使用请求提供的路径或工作区素材目录。
    try {
      if (directory) {
        if (dirname(directory) !== temporaryRoot) throw new Error("兼容预览临时目录超出系统临时目录，已停止清理");
        await rm(directory, { recursive: true, force: true });
      }
    }
    finally { release(); }
  }
}
