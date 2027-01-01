import type { Request } from "express";
import { basename, dirname, extname, join } from "node:path";
import { lstat, mkdir, readFile } from "@toonflow/file";
import { decodeSceneFrames, withMediaFiles, type MediaFiles } from "@toonflow/ffmpeg";
import { runAudioTool } from "@toonflow/node-audio/processing";
import { createSceneReader, defaultSceneOptions, renderSceneAsset, renderSceneSamples, videoInfo } from "@toonflow/node-frame-analysis/scenes";
import { composeVideo, runVideoJob, validCompositionPaths } from "@toonflow/node-video/videoJobs";
import { processVideo, spliceVideo } from "@toonflow/node-video/videoProcessing";
import { runCommand } from "@toonflow/node-shared/mediaCommands";
import type { MediaToolResult } from "@toonflow/node-shared/mediaToolTypes";
import type { MediaRequest } from "@/routes/workspaces/processMedia";
import { prepareWorkspaceFfmpeg } from "@/utils/ffmpeg";
import { assertStorageAvailable, resolveWorkspace, withWorkspaceWrite } from "@/utils/workspace";
import { lockWorkspaceFiles, resolveWorkspacePath, writeWorkspaceFile } from "@/utils/workspace/files";
import { acquireMediaSlot } from "./preview";

type Progress = (completed: number, total: number) => void;
const folder = /^assets\/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const analysis = /^assets\/[\w-]{1,128}\/analysis[a-f0-9]{32}\//;
const scenes = {
  sceneFrame: /^shot\d{3,}\.jpg$/,
  sceneSample: /^aiFrames[a-f0-9]{32}\/scene\d+Frame[123]\.jpg$/,
  sceneClip: /^shot\d{3,}\.mp4$/,
  sceneAudio: /^originalAudio\.mp3$/,
};

function validateDestination({ source, output, options }: MediaRequest) {
  switch (options.action) {
    case "probe": case "scenes": return output === "";
    case "audio": case "video": case "sceneSamples": return folder.test(output);
    case "compose": return validCompositionPaths([source, ...options.attachments], output);
    case "sceneReference": return /^assets\/clips\/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\.mp4$/i.test(output);
    case "slides": return folder.test(output) && source === output + "/slides/slide0000.png" && (options.count === 1 || options.duration <= 120);
    case "subtitle": return output.endsWith("/preview.vtt") && folder.test(dirname(output));
    case "retake": case "splice": return /^assets\/[\w-]{1,128}\/retake[\da-f-]{36}\.mp4$/.test(output);
    default: return analysis.test(output) && scenes[options.action].test(output.replace(analysis, ""));
  }
}

export async function commitMedia(root: string, project: string, result: string, destinations: string[], signal: AbortSignal, createParent = false) {
  const pending: { file: string; target: string }[] = [];
  let bytes = 0;
  for (const path of destinations) {
    signal.throwIfAborted();
    const file = join(result, basename(path));
    const target = await resolveWorkspacePath(root, path, createParent);
    const info = await lstat(file);
    if (!info.isFile() || !info.size || info.size > 100 * 1024 * 1024) throw new Error("媒体处理结果无效或超过 100 MB");
    bytes += info.size;
    pending.push({ file, target: target.path });
  }
  const unlock = lockWorkspaceFiles(pending.map(item => item.target));
  try {
    await withWorkspaceWrite({ project, directory: root, bytes, target: pending[0]!.target }, async () => {
      for (const { target } of pending) {
        signal.throwIfAborted();
        const info = await lstat(target).catch(cause => {
          if (cause.code !== "ENOENT") throw cause;
        });
        if (info) throw Object.assign(new Error("输出文件已存在，请重新处理"), { status: 409 });
      }
      signal.throwIfAborted();
      // 新任务可能还没有素材目录，待授权与配额通过后再创建。
      if (createParent) await mkdir(dirname(pending[0]!.target), { recursive: true });
      // 按整批结果核对所有者配额。写入过程中存储故障时保留已经提交的对象。
      for (const { file, target } of pending) {
        const content = await readFile(file, { signal });
        signal.throwIfAborted();
        await writeWorkspaceFile(target, content, true);
      }
    });
  } finally { unlock(); }
}

async function render(files: MediaFiles, root: string, input: MediaRequest, progress: Progress, signal: AbortSignal, executable: string) {
  const { source, output, options } = input;
  const { ffmpeg } = files;
  const resolve = async (path: string) => (await resolveWorkspacePath(root, path)).path;
  async function subtitle(path: string, preview: boolean) {
    const ext = extname(path).toLowerCase();
    if (![".ass", ".ssa", ".srt", ".vtt"].includes(ext)) throw new Error("请选择 SRT、VTT、ASS 或 SSA 字幕");
    const file = await files.stage(await resolve(path), "subtitle" + ext, "subtitle");
    // 强制按字幕格式解码并重新编码，字幕滤镜只读取本次生成的固定 ASS。
    const name = preview ? "preview.vtt" : "captions.ass";
    await runCommand(ffmpeg(file).outputOptions("-map", "0:s:0", "-c:s", preview ? "webvtt" : "ass").output("result/" + name), signal);
    return name;
  }
  const single = async () => {
    const createParent = options.action === "retake" || options.action === "splice" || options.action === "sceneReference" || options.action === "compose";
    await commitMedia(root, input.directory, files.result, [output], signal, createParent);
    return {};
  };
  const multiple = async (results: MediaToolResult[]) => {
    if (!results.length) throw new Error("处理未生成结果");
    const destinations = results.map(item => output + "/" + basename(item.path));
    await commitMedia(root, input.directory, files.result, destinations, signal);
    return results.map((item, i) => ({ ...item, path: destinations[i]! }));
  };
  if (options.action === "subtitle") {
    await subtitle(source, true);
    return single();
  }
  if (options.action === "slides") {
    for (let i = 0; i < options.count; i++) {
      const name = "slide" + String(i).padStart(4, "0") + ".png";
      await files.stage(await resolve(output + "/slides/" + name), name, "slide");
    }
    const command = ffmpeg("slide%04d.png").inputOptions("-framerate", "1/" + options.duration, "-start_number", "0");
    if (options.sound) {
      const sound = await files.stage(await resolve(options.sound), "sound");
      command.input(sound).inputOptions("-stream_loop", "-1").audioCodec("aac").outputOptions("-map", "1:a:0");
    } else command.noAudio();
    command.output("result/video.mp4").duration(options.count * options.duration).videoFilters("fps=25").videoCodec("libx264")
      .outputOptions("-pix_fmt", "yuv420p", "-movflags", "+faststart", "-preset", "fast", "-map", "0:v:0");
    await runCommand(command, signal);
    return multiple([{ path: "video.mp4", mimeType: "video/mp4" }]);
  }

  const original = await files.stage(await resolve(source), "source", options.action === "audio" && options.pcm ? "pcm" : undefined);
  if (options.action === "probe" || options.action === "scenes" || options.action === "sceneSamples") {
    const probe = await files.probe(original);
    if (options.action === "probe") return probe;
    const path = join(files.directory, original);
    const reader = options.action === "scenes" ? createSceneReader(probe, options, progress)
      : createSceneReader(probe, defaultSceneOptions, (done, total) => progress(done / total * 55, 100));
    const detected = await decodeSceneFrames(executable, path, files.optionsFor(path), reader, signal);
    if (options.action === "scenes") return detected;
    const result = await renderSceneSamples(ffmpeg, original, output, videoInfo(probe), detected, signal,
      (done, total) => progress(55 + done / total * 40, 100), "result");
    const samples = result.scenes.flatMap(scene => scene.samples.map(sample => sample.path));
    await commitMedia(root, input.directory, files.result, samples, signal, true);
    return result;
  }
  if (options.action === "video" || options.action === "audio") {
    const attachments: string[] = [];
    if (options.id === "add-subtitles" && options.attachments.length !== 1) throw new Error("请选择一个字幕文件");
    for (const path of options.attachments) {
      attachments.push(options.action === "video" && options.id === "add-subtitles" ? await subtitle(path, false)
        : await files.stage(await resolve(path), "input" + attachments.length));
    }
    const job = {
      ffmpeg: () => Promise.resolve(ffmpeg), source: { url: original, mimeType: options.action + "/*" },
      outputDirectory: "result", attachments, values: options.values, signal, reportProgress: progress,
    };
    return multiple(options.action === "audio"
      ? await runAudioTool(options.id, { ...job, pcm: options.pcm, previewStart: options.previewStart, restricted: true })
      : await runVideoJob(options.id, job));
  }
  const target = "result/" + basename(output);
  if (options.action === "compose") {
    const clips = [original];
    for (const path of options.attachments) clips.push(await files.stage(await resolve(path), "input" + clips.length));
    await composeVideo(ffmpeg, clips, target, signal, progress);
  } else if (options.action === "retake") {
    await processVideo(ffmpeg, original, { ...options, action: "trim", videoPath: target }, signal);
  } else if (options.action === "splice") {
    const replacements = [];
    for (const clip of options.replacements) {
      const path = await files.stage(await resolve(clip.path), "clip" + replacements.length);
      replacements.push({ ...clip, path });
    }
    await spliceVideo(ffmpeg, original, replacements, target, signal);
  } else {
    if (options.action === "sceneClip" && options.start >= options.end) throw new Error("视频片段时间范围无效");
    await renderSceneAsset(ffmpeg, original, target, options, signal);
  }
  return single();
}

// 返回单个结果对象或批量结果列表，显式声明避免与 processMedia 的循环引用把类型推成 unknown。
export async function processWorkspaceMedia(req: Request, root: string, input: MediaRequest, progress: Progress, signal: AbortSignal): Promise<object | void> {
  if (!validateDestination(input)) throw Object.assign(new Error("媒体处理输出路径或参数无效"), { status: 400 });
  if (input.output) await assertStorageAvailable(req);
  const release = await acquireMediaSlot(signal);
  const timeout = AbortSignal.timeout(120000);
  const active = AbortSignal.any([signal, timeout]);
  async function verify() {
    if (await resolveWorkspace(req, input.directory) !== root) throw Object.assign(new Error("项目已变更，请重新打开"), { status: 409 });
  }
  try {
    const paths = await prepareWorkspaceFfmpeg(active);
    await verify();
    const result = await withMediaFiles(paths, active, files => render(files, root, input, progress, active, paths.ffmpeg));
    if (!input.output) await verify();
    return result;
  } catch (cause) {
    if (timeout.aborted && !signal.aborted) throw Object.assign(new Error("媒体处理超时，请使用较短或较小的素材"), { status: 504 });
    throw cause;
  } finally { release(); }
}
