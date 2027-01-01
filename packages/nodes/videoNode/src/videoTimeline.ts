import { markMessages } from "@toonflow/i18n";
import type { BrowserFfmpegCommand, BrowserFfmpegFactory, FfprobeData } from "@toonflow/ffmpeg/browser";
import { videoTiming } from "@toonflow/ffmpeg/videoTrim";
import type { MediaToolResult } from "@toonflow/node-shared/mediaToolTypes";
import { choice, durationField, fitSize, imageAttachment, numeric, prepareJob, tempo, timeField, tool, videoAttachment, videoFrameRate, type VideoJob } from "./videoToolJob";

const repeat = numeric("count", "播放次数", 2, 2, 100);
const length = numeric("seconds", "片段时长（秒）", 5, 0.1, 86400, 0.1);
const seconds = numeric("seconds", "过渡时长（秒）", 0.5, 0.05, 120, 0.05);
const direction = markMessages(choice("mode", "方向", { both: "淡入与淡出", in: "淡入", out: "淡出" }));

export const timelineTools = markMessages([
  tool("剪辑", "merge-video", "拼接视频", [], { ...videoAttachment, multiple: true, attachmentLabel: "按播放顺序添加视频" }),
  tool("变速与循环", "reverse-video", "倒放视频", [choice("sound", "声音", { reverse: "同步倒放", mute: "静音" })], { menuField: "sound" }),
  tool("变速与循环", "boomerang-video", "正放后倒放", [numeric("start", "开始时间（秒）", 0, 0, 86400, 0.01),
    numeric("end", "结束时间（秒）", 2, 0.01, 86400, 0.01), numeric("speed", "播放倍速", 1, 0.5, 2, 0.25),
    numeric("repeats", "往返次数", 1, 1, 10)]),
  tool("剪辑", "split-video", "拆分视频", [choice("splitMode", "拆分方式", { count: "按段数均分", duration: "按时长" }), length,
    numeric("parts", "片段数量", 2, 2, 100)]),
  tool("剪辑", "fade-video", "淡入淡出", [direction, seconds], { menuField: direction.key }),
  tool("变速与循环", "speed-video", "调整播放速度", [numeric("speed", "播放倍速", 1.5, 0.25, 4, 0.05)]),
  tool("变速与循环", "loop-video", "循环播放", [repeat]),
  tool("变速与循环", "freeze-video", "定格画面", [timeField, durationField]),
  tool("变速与循环", "stop-motion", "制作定格动画效果", [numeric("cadence", "每秒保留画面数", 6, 1, 24)]),
  tool("剪辑", "add-intro-image-to-video", "插入片头图片", [durationField], { ...imageAttachment }),
]);

function audioClip(index: number, duration: number, hasAudio: boolean, start = 0) {
  // 先移除两路共有的空白，再补齐首条音轨相对画面晚到的静音。
  const shift = start ? `asetpts=PTS-${start.toFixed(6)}/TB,` : "";
  const input = hasAudio ? `[${index}:a:0]${shift}aresample=48000:first_pts=0,aformat=channel_layouts=stereo,apad` : "anullsrc=r=48000:cl=stereo";
  return `${input},atrim=duration=${duration},asetpts=PTS-STARTPTS[a${index}]`;
}

function nodeSegment(media: FfprobeData, duration: number): Segment {
  const video = media.streams.find(s => s.codec_type === "video" && !s.disposition?.attached_pic);
  if (!video) throw new Error("合并列表中存在没有画面的视频");
  const audio = media.streams.find(s => s.codec_type === "audio");
  const segment = { duration, audio: !!audio, videoIndex: video.index };
  // 其他音轨可能早于选中的两路。FFmpeg 默认以容器起点为零，取两路中较早的起点对齐。
  const offset = videoTiming(media).offset;
  const audioStart = Number(audio?.start_time) - Number(media.format.start_time ?? 0);
  if (!offset || !Number.isFinite(audioStart)) return segment;
  const start = Math.min(offset, Math.max(0, audioStart));
  return { ...segment, start, duration: duration - start };
}

async function concatenate(job: VideoJob, intro: boolean) {
  const { command, attachments, duration, n } = job;
  const cmd = command();
  const { expression: rate, fps } = videoFrameRate(job.video) ?? { expression: "30", fps: 30 };
  const inputs = [nodeSegment(job.media, duration)];
  for (const path of attachments) {
    cmd.input(path);
    if (intro) {
      cmd.inputOptions("-loop", "1", "-framerate", rate, "-t", String(n("seconds")));
      inputs.push({ duration: n("seconds"), audio: false });
    } else {
      const data = await job.probe(path);
      const length = Number(data.format.duration);
      if (!Number.isFinite(length) || length <= 0) throw new Error("无法读取待合并视频的时长");
      inputs.push(nodeSegment(data, length));
    }
  }
  // concat 的输出可能没有帧率，显式沿用目标帧率，避免 MP4 最后一帧时长为零。
  return joinVideos(job, cmd.outputOptions("-r", rate), inputs, rate, { intro, fps });
}

type Segment = { duration: number; audio: boolean; videoIndex?: number; hold?: number; start?: number };

function joinVideos(job: VideoJob, cmd: BrowserFfmpegCommand, inputs: Segment[], rate: string, options: { intro: boolean; fps: number } | { name: string }) {
  const { width, height } = job;
  const resize = fitSize(Math.max(2, width - width % 2), Math.max(2, height - height % 2));
  const graph: string[] = [];
  const sound = inputs.some(input => input.audio);
  const node = "fps" in options;
  for (const [index, input] of inputs.entries()) {
    if (node) {
      // FFmpeg 7.1 的 scale 会改变流结束时间。先转换帧率，在 fps 的时间基下按帧编号从零计时。
      // 在原始时间基上移除共同偏移，避免 fps 分别取整起点和终点时丢掉末帧。
      const timing = input.start === undefined ? `fps=${rate}` : `setpts=PTS-${input.start.toFixed(6)}/TB,fps=${rate}:start_time=0`;
      graph.push(`[${index}:${input.videoIndex ?? "v:0"}]split[s${index}],${timing},setpts=N[f${index}]`);
      // 视频流时长可能缺失或包含音频尾部，直接保留一份解码首帧作为兜底。
      graph.push(`[s${index}]trim=end_frame=1,setpts=0[b${index}]`);
      // 时间戳为零时只取第一帧，正常输出优先。仅当 fps 没有输出时才使用兜底帧。
      graph.push(`[f${index}][b${index}]interleave,select='not(n)+gt(pts,0)',${resize},format=yuv420p[v${index}]`);
      if (sound) graph.push(audioClip(index, Math.max(input.duration, 1 / options.fps), input.audio, input.start));
      continue;
    }
    // 成片保留音画相对起点。音轨比画面长时延续最后一帧，短时仅补静音，不裁音频。
    const fps = input.videoIndex === undefined ? rate : `${rate}:start_time=0:eof_action=pass`;
    const hold = input.hold ? `,tpad=stop_mode=clone:stop_duration=${input.hold}` : "";
    graph.push(`[${index}:${input.videoIndex ?? "v:0"}]${resize},fps=${fps}${hold},format=yuv420p,setpts=PTS-STARTPTS[v${index}]`);
    if (input.videoIndex !== undefined && input.audio) {
      graph.push(`[${index}:a:0]aresample=48000:async=1:first_pts=0,aformat=channel_layouts=stereo,apad=whole_dur=${input.duration},asetpts=PTS-STARTPTS[a${index}]`);
    } else if (sound) graph.push(audioClip(index, input.duration, input.audio));
  }
  let order = inputs.map((_, index) => `[v${index}]${sound ? `[a${index}]` : ""}`);
  if (node && options.intro) order = order.reverse();
  // 无声单帧片段没有帧间隔供 concat 推断长度，按输出帧序号计时，避免时间戳重叠。
  const video = node && !sound ? `,setpts=N/((${rate})*TB)[v]` : "[v]";
  graph.push(`${order.join("")}concat=n=${inputs.length}:v=1:a=${Number(sound)}${video}${sound ? "[a]" : ""}`);
  return job.mp4(cmd, graph, sound ? "[a]" : "", node ? undefined : options.name);
}

export const maxComposeClips = 64;

export function validCompositionPaths(paths: string[], output: string) {
  return paths.length >= 1 && paths.length <= maxComposeClips
    && paths.every(path => typeof path === "string" && /^assets\/videos\/[\w-]{1,240}\.(mp4|webm|mov|ogv)$/.test(path))
    && /^assets\/exports\/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\.mp4$/.test(output);
}

function compositionSegment(data: FfprobeData, index: number): Segment {
  const videos = data.streams.filter(stream => stream.codec_type === "video" && !stream.disposition?.attached_pic);
  const audio = data.streams.filter(stream => stream.codec_type === "audio");
  const video = videos[0];
  if (videos.length !== 1 || !video?.width || !video.height || !Number.isInteger(video.index) || audio.length > 1) {
    throw new Error(`第 ${index + 1} 段须有一路视频，最多支持一条音轨`);
  }
  const duration = Number(data.format.duration ?? video.duration);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error(`无法读取第 ${index + 1} 段的视频时长`);
  const start = Number(video.start_time ?? 0) - Number(data.format.start_time ?? 0);
  const hold = duration - (Math.max(0, start) + Number(video.duration));
  return { duration, audio: !!audio.length, videoIndex: video.index, hold: hold >= 0.001 ? Number(hold.toFixed(6)) : 0 };
}

/** 只接收已经过宿主授权的工作区路径或服务端暂存路径。 */
export async function composeVideo(ffmpeg: BrowserFfmpegFactory, paths: string[], output: string, signal: AbortSignal,
  progress: (completed: number, total: number) => void) {
  if (!paths.length || paths.length > maxComposeClips) throw new Error(`每次可合成 1 至 ${maxComposeClips} 段视频`);
  const separator = output.lastIndexOf("/");
  const job = await prepareJob({ id: "compose", label: "合成视频" }, {
    ffmpeg: () => Promise.resolve(ffmpeg), source: { url: paths[0], mimeType: "video/*" }, attachments: paths.slice(1),
    outputDirectory: output.slice(0, separator), values: {}, signal,
  });
  const inputs: Segment[] = [];
  const cmd = job.command();
  for (const [index, path] of paths.entries()) {
    signal.throwIfAborted();
    if (index) cmd.input(path);
    inputs.push(compositionSegment(index ? await job.probe(path) : job.media, index));
    progress(inputs.length * 10 / paths.length, 100);
  }
  const firstRate = videoFrameRate(job.video);
  const rate = firstRate && firstRate.fps >= 1 && firstRate.fps <= 60 ? firstRate.expression : "30";
  const sound = inputs.some(input => input.audio);
  const duration = inputs.reduce((seconds, input) => seconds + input.duration, 0);
  // ACT: 在单文件 100 MB 上限内给封装、帧取整和一秒码率缓冲留余量；超长成片需分段导出。
  const kbps = Math.min(30000, Math.floor(100 * 1024 * 1024 * 8 * 0.9 / 1000 / (duration + 1) - (sound ? 192 : 0)));
  if (kbps < 256) throw new Error("合成时长超出 100 MB 成片容量，请减少片段");
  cmd.outputOptions("-maxrate", kbps + "k", "-bufsize", kbps + "k", "-r", rate, "-xerror");
  cmd.on("progress", ({ timemark }) => {
    const elapsed = timemark.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
    if (Number.isFinite(elapsed) && elapsed >= 0) progress(10 + Math.min(1, elapsed / duration) * 88, 100);
  });
  await joinVideos(job, cmd, inputs, rate, { name: output.slice(separator + 1) });
  const result = await job.probe(output);
  const video = result.streams.find(stream => stream.codec_type === "video" && !stream.disposition?.attached_pic);
  const audio = result.streams.find(stream => stream.codec_type === "audio");
  if (!video || !(Number(video.duration) >= duration - 0.1) || (sound && (!audio || !(Number(audio.duration) >= duration - 0.1)))) {
    throw new Error("合成后的音画不完整，请检查源片段或减少片段后重试");
  }
  progress(99, 100);
}

async function splitClips(job: VideoJob) {
  const results: MediaToolResult[] = [];
  const equalParts = job.s("splitMode") === "count";
  const seconds = equalParts ? job.duration / job.n("parts") : job.n("seconds");
  // 2.1 / 0.3 可能得到 7.000000000000001，避免向上取整后多算一段触发数量限制。
  const ratio = job.duration / seconds;
  const count = equalParts ? job.n("parts") : Math.ceil(ratio - Number.EPSILON * ratio);
  if (!job.workspace && count > 100) throw new Error("一次最多拆分 100 个视频片段");
  const frameCount = Number(job.video?.nb_frames);
  if (Number.isFinite(frameCount) && frameCount > 0 && count > frameCount) throw new Error("片段数量超过源视频帧数，请减少段数或增加每段时长");
  const clips = [];
  for (let i = 0; i < count; i++) {
    const start = i * seconds, end = Math.min(job.duration, (i + 1) * seconds);
    if (end - start <= 0.001) continue;
    clips.push({ start, length: end - start, mimeType: "video/mp4", label: `片段 ${i + 1}（${start.toFixed(2)}–${end.toFixed(2)} 秒）` });
  }
  job.reportOutputs?.(clips);
  for (const [i, clip] of clips.entries()) {
    const name = `clip${String(i + 1).padStart(3, "0")}.mp4`;
    // 按源时间戳划分半开区间，防止相邻片段在非整帧边界重复一帧。
    const range = `start=${clip.start}:end=${clip.start + clip.length}`;
    const graph = [`[0:${job.video!.index}]trim=${range},setpts=PTS-STARTPTS[v]`];
    if (job.audio) graph.push(`[0:${job.audio.index}]atrim=${range},asetpts=PTS-STARTPTS[a]`);
    const cmd = job.command().seekInput(clip.start).inputOptions("-copyts", "-start_at_zero").outputOptions("-fps_mode:v", "passthrough");
    const [result] = await job.mp4(cmd, graph, job.audio ? "[a]" : "", name);
    if (!job.workspace) {
      const part = await job.probe(result!.path);
      if (!part.streams.some(item => item.codec_type === "video" && !item.disposition?.attached_pic && item.width && item.height)) {
        throw new Error("拆分后存在没有画面的片段，请减少段数或增加每段时长");
      }
    }
    results.push({ ...result, label: clip.label });
  }
  return results;
}

function checkReverseSize(job: VideoJob, frames: number) {
  // ACT: reverse 在滤镜内缓存全部解码帧。按约 3 亿像素限制站点单次倒放，长片需先分段。
  if (!job.workspace && job.width * job.height * frames > 300_000_000) throw new Error("倒放需要缓存画面，请先截取较短的片段");
}

export async function runTimeline(id: string, job: VideoJob) {
  const { n, s, duration, filter, mp4, command, audio } = job;
  switch (id) {
    case "merge-video":
    case "add-intro-image-to-video":
      return concatenate(job, id === "add-intro-image-to-video");
    case "reverse-video":
      checkReverseSize(job, Math.max(Number(job.video?.nb_frames) || 0, duration * (videoFrameRate(job.video)?.fps ?? 30)));
      return mp4(command(), ["[0:v:0]reverse[v]", ...(audio && s("sound") === "reverse" ? ["[0:a:0]areverse[a]"] : [])], audio && s("sound") === "reverse" ? "[a]" : "");
    case "boomerang-video": {
      const from = n("start"), to = Math.min(duration, n("end")), repeats = n("repeats");
      const length = to - from;
      if (from >= duration || length <= 0 || length > 10.001) throw new Error("请选择视频内最长 10 秒的片段");
      const frames = Math.round(length * 24 / n("speed"));
      checkReverseSize(job, frames);
      if (frames < 1) throw new Error("选区太短，请延长片段或降低播放倍速");
      const graph = [`[0:${job.video!.index}]trim=duration=${length},setpts=(PTS-STARTPTS)/${n("speed")},fps=24:round=up,split[f][r]`,
        "[r]reverse,setpts=PTS-STARTPTS[b]", "[f][b]concat=n=2:v=1:a=0[v]"];
      const cycle = await mp4(command().seekInput(from), graph, "", repeats === 1 ? "result.mp4" : "cycle.mp4");
      if (repeats === 1) return cycle;
      const loop = command(cycle[0]!.path).inputOptions("-stream_loop", String(repeats - 1)).noAudio().videoCodec("copy")
        .outputOptions("-map", "0:v:0", "-movflags", "+faststart");
      return job.output(loop, "result.mp4", "video/mp4");
    }
    case "split-video": return splitClips(job);
    case "stop-motion":
      return mp4(command().duration(duration), [`[0:${job.video!.index}]setpts=PTS-STARTPTS,fps=${n("cadence")}:round=up,tpad=stop_mode=clone:stop_duration=1,fps=24[v]`]);
    case "fade-video": {
      const both = s("mode") === "both";
      const len = Math.min(n("seconds"), duration / (both ? 2 : 1));
      const fades = [];
      if (both || s("mode") === "in") fades.push(`fade=t=in:st=0:d=${len}`);
      if (both || s("mode") === "out") fades.push(`fade=t=out:st=${duration - len}:d=${len}`);
      return filter(fades.join(","), fades.map(f => `a${f}`).join(","));
    }
    case "speed-video": {
      const speed = n("speed");
      const cmd = command().duration(duration / speed);
      if (audio) cmd.audioFilters(tempo(speed));
      return mp4(cmd, [`[0:v:0]setpts=(PTS-STARTPTS)/${speed}[v]`]);
    }
    case "loop-video":
      return mp4(command().inputOptions("-stream_loop", String(n("count") - 1)).duration(duration * n("count")));
    case "freeze-video": {
      const at = n("start"), hold = n("seconds");
      if (at >= duration) throw new Error("定格时间点必须在视频内");
      const graph = at === 0 ? [`[0:v:0]tpad=start_mode=clone:start_duration=${hold}[v]`] : [
        `[0:v:0]trim=end=${at},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${hold}[head]`,
        `[0:v:0]trim=start=${at},setpts=PTS-STARTPTS[tail]`, "[head][tail]concat=n=2:v=1:a=0[v]"];
      if (audio) {
        graph.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${hold}[pause]`, `[0:a:0]atrim=start=${at},asetpts=PTS-STARTPTS[after]`);
        if (at > 0) graph.push(`[0:a:0]atrim=end=${at},asetpts=PTS-STARTPTS[before]`);
        graph.push(`${at > 0 ? "[before]" : ""}[pause][after]concat=n=${at > 0 ? 3 : 2}:v=0:a=1[a]`);
      }
      return mp4(command(), graph, audio ? "[a]" : "");
    }
    default: throw new Error("未知的时间线操作");
  }
}
