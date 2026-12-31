import type { BrowserFfmpegRequest } from "@toonflow/ffmpeg/types";
import { readdir, withFileAccess, writeAtomic } from "@toonflow/file";
import { getPcmOptions, type PcmFormat } from "@toonflow/node-shared/pcmPreview";
import { validCompositionPaths } from "@toonflow/node-video/videoJobs";
import type { Express } from "express";
import { z } from "zod";
import { translateCommand } from "./ffmpegArgs";
import { runFfmpeg } from "./ffmpegRuntime";
import { getBrowserFile } from "./fileHook";
import { pathField, success, workspaceDirectory } from "./workspace";

const call = z.strictObject({
  method: z.string().min(1).max(64), args: z.array(z.json()).max(128),
  undefinedArgs: z.array(z.int().min(0).max(127)).max(128).optional(),
});
const fields = z.object({
  requestId: z.uuid(), directory: z.string().min(1).max(4096),
  options: z.object({ source: pathField.optional(), cwd: pathField.optional(), timeout: z.number().nonnegative().optional() }),
  calls: z.array(call).max(2048), operation: call,
});

type Send = (event: string, ...args: unknown[]) => void;
type Input = { path: string; file: File };

// 音频节点对原始 PCM 显式传入格式、采样率与声道数，其他素材均自动探测。
function probeArgs({ operation, options, calls }: BrowserFfmpegRequest, inputPath: (name: string) => string) {
  if (calls.length || !options.source) throw new Error("请指定要读取的媒体文件");
  const [params] = z.tuple([z.strictObject({ options: z.array(z.string()).max(6) })]).or(z.tuple([])).parse(operation.args);
  const words = params?.options ?? [];
  if (words.length) {
    const [format, value, rate, sampleRate, channel, channels] = words;
    if (format !== "-f" || rate !== "-sample_rate" || channel !== "-channels" ||
        !getPcmOptions({ format: value as PcmFormat, sampleRate: Number(sampleRate), channels: Number(channels) })) {
      throw new Error("PCM 参数无效");
    }
  }
  return ["-v", "error", "-protocol_whitelist", "file", "-show_streams", "-show_format", "-of", "json", "-o", "info.json",
    ...words, inputPath(options.source)];
}

function extension(path: string) {
  return /\.[a-z0-9]{1,12}$/i.exec(path)?.[0] ?? "";
}

async function execute(directory: string, input: BrowserFfmpegRequest, signal: AbortSignal, send: Send) {
  // 仅将调用中明确声明的文件快照传入 Worker。虚拟文件名不包含用户目录或原文件名。
  const sources = new Map<string, string>();
  const inputPaths: string[] = [];
  const destinations = new Map<string, string>();
  let frameFolder = "";
  function inputPath(path: string) {
    pathField.parse(path);
    inputPaths.push(path);
    const name = sources.get(path) ?? "input" + sources.size + (path.endsWith("/slide%04d.png") ? "_%04d.png" : extension(path));
    sources.set(path, name);
    return name;
  }
  function outputPath(path: string) {
    pathField.parse(path);
    if (!frameFolder && path.endsWith("/decodedFrames/frame%08d.rgb")) {
      frameFolder = path.slice(0, path.lastIndexOf("/") + 1);
      return "frame%08d.rgb";
    }
    if (/%0?\d*d/.test(path)) throw new Error("不支持此 FFmpeg 输出序列");
    if (destinations.has(path)) throw new Error("FFmpeg 输出路径重复");
    const name = "output" + destinations.size + extension(path);
    destinations.set(path, name);
    return name;
  }
  const probe = input.operation.method === "ffprobe";
  const args = probe ? probeArgs(input, inputPath) : translateCommand(input, inputPath, outputPath);
  const composition = [...destinations.keys()].find(path => path.startsWith("assets/exports/"));
  if (composition && (destinations.size !== 1 || frameFolder || !validCompositionPaths(inputPaths, composition))) {
    throw new Error("合成片段或输出路径无效");
  }
  const limit = 100 * 1024 * 1024;
  const inputs: Input[] = [];
  async function addFile(relative: string, path: string) {
    const source = directory + "/" + relative;
    const file = await withFileAccess([source], "read", () => getBrowserFile(source), signal);
    inputs.push({ path, file });
  }
  for (const [path, name] of sources) {
    if (!name.includes("%04d")) {
      await addFile(path, name);
      continue;
    }
    const folder = path.slice(0, path.lastIndexOf("/"));
    const entries = await readdir(directory + "/" + folder);
    for (const entry of entries.sort()) {
      const index = /^slide(\d{4})\.png$/.exec(entry)?.[1];
      if (index) await addFile(folder + "/" + entry, name.replace("%04d", index));
    }
  }
  if (composition) {
    // 按播放次数计算，同一文件多次出现也计入合计。
    const bytes = new Map(inputs.map(({ path, file }) => [path, file.size]));
    let total = 0;
    for (const path of inputPaths) {
      const size = bytes.get(sources.get(path)!)!;
      if (!size || size > limit || (total += size) > 5 * limit) throw new Error("单份素材不能超过 100 MB，合计不能超过 500 MB");
    }
  }
  const outputs = probe ? ["info.json"] : [...destinations.values()];
  if (!probe) send("start", "ffmpeg " + args.join(" "));
  const files = await runFfmpeg(signal, { inputs, outputs, args, probe, frames: !!frameFolder }, event => {
    if (probe) return;
    signal.throwIfAborted();
    if (event.type === "frame") {
      if (!frameFolder || !/^frame\d{8}\.rgb$/.test(event.name)) throw new Error("视频分段路径无效");
      return withFileAccess(["workspace:" + directory], "write", () =>
        writeAtomic(directory + "/" + frameFolder + event.name, event.bytes, { exclusive: true }), signal);
    } else if (event.type === "log") {
      if (event.stream === "stderr") send("stderr", frameFolder
        ? event.message.replace(/Opening '(frame\d{8}\.rgb)'/, (_, name) => "Opening '" + frameFolder + name + "'") : event.message);
    } else {
      const time = Math.max(0, event.time);
      const timemark = [Math.floor(time / 3600), Math.floor(time / 60) % 60, (time % 60).toFixed(3)].join(":");
      send("progress", { timemark, percent: event.progress * 100 });
    }
  });
  signal.throwIfAborted();
  if (files.length !== outputs.length) throw new Error("FFmpeg 返回的文件数量不符");
  if (composition && (!files[0]?.byteLength || files[0].byteLength > limit)) throw new Error("媒体处理结果无效或超过 100 MB");
  if (probe) {
    const info = JSON.parse(new TextDecoder().decode(files[0]));
    if (info.format) info.format.filename = input.options.source;
    return send("result", info);
  }
  await withFileAccess(["workspace:" + directory], "write", async () => {
    let index = 0;
    for (const target of destinations.keys()) {
      signal.throwIfAborted();
      await writeAtomic(directory + "/" + target, files[index++]!, { exclusive: true });
    }
  }, signal);
  send("end", null, null);
}

export function registerFfmpeg(app: Express) {
  const jobs = new Map<string, { controller: AbortController; finished: Promise<void> }>();
  app.post("/api/ffmpeg/execute", async (req, res) => {
    const input = fields.parse(req.body);
    const key = JSON.stringify([input.directory, input.requestId]);
    const active = jobs.get(key);
    if (input.operation.method === "cancel") {
      active?.controller.abort();
      await active?.finished;
      return res.json(success());
    }
    if (input.operation.method === "prepare") return res.json(success());
    if (active) throw Object.assign(new Error("FFmpeg 请求已在执行"), { status: 409 });
    const controller = new AbortController();
    const finished = Promise.withResolvers<void>();
    jobs.set(key, { controller, finished: finished.promise });
    res.once("close", () => controller.abort());
    res.type("text/event-stream").flushHeaders();
    const send: Send = (event, ...args) => {
      if (!res.destroyed) res.write("data: " + JSON.stringify({ event, args }) + "\n\n");
    };
    try {
      const directory = await workspaceDirectory(input.directory);
      const timeout = input.options.timeout || 1800;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(Math.min(2147483647, Math.ceil(timeout * 1000)))]);
      await execute(directory, input, signal, send);
    } catch (cause) {
      send("error", { message: cause instanceof z.ZodError ? "FFmpeg 参数无效" : cause instanceof Error ? cause.message : "FFmpeg 处理失败" });
    } finally {
      jobs.delete(key);
      finished.resolve();
      res.end();
    }
  });
}
