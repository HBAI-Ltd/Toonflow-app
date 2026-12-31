import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "@toonflow/file";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { BrowserFfmpegFactory } from "./browserTypes";
import { createFfmpeg, needsFilterScript, stageFilters } from "./runtime";
import type { FfprobeData } from "./types";
import { mediaInputOptions, mediaOutputOptions } from "./video";

const limit = 100 * 1024 * 1024;
type Paths = { ffmpeg: string; ffprobe: string };

function invalid(message: string, status = 422): never {
  throw Object.assign(new Error(message), { status });
}

// 仅供宿主内置处理器构造命令。外部请求只能选择业务动作，不能传入调用链、命令或滤镜。
async function createMediaFiles(directory: string, paths: Paths, signal: AbortSignal) {
  const result = join(directory, "result");
  await mkdir(result);
  const inputs = new Map<string, string[]>();
  const fluent = createFfmpeg(directory);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== "FFREPORT"));
  let inputBytes = 0;
  let outputBytes = 0;

  async function stage(path: string, name: string, mode?: "slide" | "subtitle" | "pcm") {
    signal.throwIfAborted();
    if (!/^[\w.-]+$/.test(name) || name.startsWith(".")) invalid("临时素材名称无效");
    const from = await lstat(path);
    if (!from.isFile() || !from.size) invalid("素材必须为非空普通文件", 400);
    inputBytes += from.size;
    if (from.size > limit || inputBytes > 5 * limit) invalid("单份素材不能超过 100 MB，合计不能超过 500 MB", 413);
    const data = await readFile(path, { signal });
    if (data.length !== from.size) invalid("素材已变化，请重试", 409);
    const local = join(directory, name);
    const options = ["-protocol_whitelist", "file", "-max_streams", "32"];
    if (mode === "slide") {
      if (data.length < 24 || data.readUInt32BE(0) !== 0x89504e47 || data.readUInt32BE(16) * data.readUInt32BE(20) > 33554432) invalid("幻灯片图片无效");
      inputs.set(join(directory, "slide%04d.png"), [...options, "-f", "image2", "-c:v", "png", "-max_pixels", "33554432"]);
    } else if (mode === "subtitle") {
      const ext = name.split(".").at(-1);
      const demuxer = ext === "srt" ? "srt" : ext === "vtt" ? "webvtt" : "ass";
      inputs.set(local, [...options, "-f", demuxer]);
    } else inputs.set(local, mode === "pcm" ? options : mediaInputOptions(data, "media"));
    await writeFile(local, data, { flag: "wx", mode: 0o600, signal });
    return name;
  }

  function optionsFor(file: string) {
    const options = inputs.get(file);
    // 二次处理只读取本任务之前生成的文件。
    if (!options) invalid("未登记的媒体输入文件");
    return options;
  }

  async function probe(file: string, extra: string[] = []) {
    signal.throwIfAborted();
    const path = resolve(directory, file);
    const child = Bun.spawn([paths.ffprobe, "-v", "error", ...optionsFor(path), ...extra,
      "-show_entries", "stream=index,codec_name,codec_type,width,height,avg_frame_rate,r_frame_rate,nb_frames,start_time,duration,sample_fmt,sample_rate,channels:stream_tags=rotate:stream_side_data=rotation:stream_disposition=attached_pic:format=start_time,duration",
      "-of", "json", "-i", path], { cwd: directory, env, signal, windowsHide: true, stdin: "ignore", stdout: "pipe", stderr: "ignore" });
    const [json, code] = await Promise.all([child.stdout.text(), child.exited]).finally(() => child.exited);
    signal.throwIfAborted();
    if (code !== 0) invalid("无法读取媒体信息，请检查文件格式");
    const media = JSON.parse(json) as FfprobeData;
    if (!media.streams?.length || !media.format) invalid("素材没有可用的媒体流");
    return media;
  }

  async function checkFile(file: string) {
    if (dirname(file) !== result) invalid("输出必须位于处理目录内");
    const info = await lstat(file);
    if (!info.isFile() || !info.size) invalid("处理未生成有效文件");
    outputBytes += info.size;
    if (info.size > limit || outputBytes > 5 * limit) invalid("处理结果单个不能超过 100 MB，合计不能超过 500 MB", 413);
    inputs.set(file, mediaOutputOptions(file));
  }

  // 复用 fluent 的参数编排，实际启动统一使用受限输入、固定运行目录、输出限额和任务取消信号。
  const ffmpeg = ((source: string) => {
    const command = fluent(source, { cwd: result });
    const args = command._getArguments.bind(command);
    command.ffprobe = ((...params: unknown[]) => {
      const done = params.at(-1) as (cause: unknown, data?: FfprobeData) => void;
      const extra = (params[0] as { options?: string[] })?.options;
      void probe(source, extra).then(data => done(null, data), done);
    }) as typeof command.ffprobe;
    const abort = new AbortController();
    command.kill = () => { abort.abort(); return command; };
    async function execute() {
      const active = AbortSignal.any([signal, abort.signal]);
      active.throwIfAborted();
      const outputs: string[] = [];
      const flags = args().map(String);
      const argv = [paths.ffmpeg, "-nostdin", "-hide_banner", "-nostats", "-progress", "pipe:2", "-n", "-filter_threads", "2", "-filter_complex_threads", "2"];
      const nullOutput = flags.some((item, i) => item === "-f" && flags[i + 1] === "null");
      for (let i = 0; i < flags.length; i++) {
        const flag = flags[i]!;
        if (flag === "-y") continue;
        if (flag === "-i") {
          const file = flags[++i]!;
          argv.push(...optionsFor(file), "-threads", "2", "-i", file);
        } else if (dirname(flag) === result) {
          argv.push("-threads", "2", "-fs", String(limit + 1), flag);
          if (!nullOutput) outputs.push(flag);
        } else argv.push(flag);
      }
      if (needsFilterScript(argv)) await stageFilters(argv, directory, active);
      const child = Bun.spawn(argv, { cwd: result, windowsHide: true, signal: active, env, stdin: "ignore", stdout: "ignore", stderr: "pipe" });
      command.emit("start", "");
      const lines = child.stderr.pipeThrough(new TextDecoderStream());
      let pending = "";
      try {
        for await (const chunk of lines) {
          const parts = (pending + chunk).split(/[\r\n]/);
          pending = parts.pop()!.slice(-4096);
          for (const line of parts) {
            if (line.startsWith("out_time=")) command.emit("progress", { timemark: line.slice(9) });
            else command.emit("stderr", line);
          }
        }
        if (pending) command.emit("stderr", pending);
      } finally { await child.exited; }
      active.throwIfAborted();
      if (child.exitCode !== 0) invalid("媒体处理失败，请检查文件格式和处理参数");
      for (const file of outputs) await checkFile(file);
    }
    command.run = () => { void execute().then(() => command.emit("end"), error => command.emit("error", error)); };
    return command;
  }) as unknown as BrowserFfmpegFactory;

  return { ffmpeg, stage, probe, optionsFor, directory, result };
}

export type MediaFiles = Awaited<ReturnType<typeof createMediaFiles>>;

export async function withMediaFiles<T>(paths: Paths, signal: AbortSignal, run: (files: MediaFiles) => Promise<T>) {
  const root = await realpath(tmpdir());
  const directory = await mkdtemp(join(root, "toonflowMedia"));
  try {
    return await run(await createMediaFiles(directory, paths, signal));
  } finally {
    if (dirname(directory) !== root) invalid("处理目录超出系统临时目录，已停止清理", 500);
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}
