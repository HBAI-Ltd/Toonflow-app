import type { BrowserFfmpegRequest } from "@toonflow/ffmpeg/types";

type MapPath = (path: string) => string;

// ACT: 只翻译画布节点使用的 fluent 参数。不能把任意位置参数、协议、脚本或滤镜中的文件名直送给 FFmpeg。
const flags = new Set(["-shortest", "-copyts", "-start_at_zero", "-noaccurate_seek", "-an", "-vn", "-sn", "-dn", "-xerror"]);
const options = new Set([
  "-ss", "-t", "-to", "-framerate", "-start_number", "-stream_loop", "-loop", "-sample_rate", "-channels", "-ar", "-ac",
  "-map", "-c", "-c:a", "-c:v", "-c:s", "-b:a", "-b:v", "-q:v", "-q:a", "-frames:v", "-r", "-pix_fmt", "-movflags",
  "-preset", "-crf", "-fps_mode", "-fps_mode:v", "-update", "-segment_time", "-reset_timestamps", "-loglevel",
]);
const formats = new Set([
  "mp4", "mov", "matroska", "webm", "mp3", "wav", "aac", "flac", "ogg", "image2", "gif", "rawvideo", "webvtt", "srt",
  "s16le", "s24le", "s32le", "f32le", "s16be", "s24be", "s32be", "f32be", "u8", "segment", "null",
]);
const filters = new Set([
  "acompressor", "adelay", "aecho", "afade", "afftdn", "aformat", "alimiter", "amix", "anullsrc", "apad", "aresample",
  "areverse", "asegment", "asetnsamples", "asetpts", "asetrate", "asplit", "atempo", "atrim", "bass", "equalizer", "highpass",
  "loudnorm", "lowpass", "sidechaincompress", "silencedetect", "treble", "volume", "chromakey", "color", "colorbalance",
  "concat", "crop", "deflicker", "delogo", "despill", "drawbox", "eq", "fade", "format", "fps", "gblur", "geq", "hflip",
  "hstack", "interleave", "null", "overlay", "pad", "reverse", "scale", "select", "setpts", "setsar", "showinfo", "showwaves", "split", "tmedian",
  "tpad", "transpose", "trim", "unsharp", "vflip", "vstack", "xfade",
]);

function value(arg: unknown) {
  if (typeof arg === "number" && Number.isFinite(arg)) return String(arg);
  if (typeof arg !== "string" || !arg || /[\x00-\x1f]/.test(arg)) throw new Error("FFmpeg 参数无效");
  return arg;
}

function fileName(path: unknown, map: MapPath) {
  if (typeof path !== "string" || /[\\:\x00-\x1f]/.test(path) || path.split("/").some(part => !part || part === "." || part === "..")) {
    throw new Error("FFmpeg 只能使用工作区相对路径");
  }
  const name = map(path);
  if (!/^\/?[\w%][\w%./-]*$/.test(name) || name.includes("..")) throw new Error("FFmpeg 临时文件路径无效");
  return name;
}

function filterGraph(graph: string, cwd: string | undefined, inputPath: MapPath) {
  // 逗号也可能出现在引号内的数学表达式中。拒绝转义字符和未知语法，避免漏掉下一段滤镜。
  const plain = graph.replace(/'[\w.,()+*/ -]+'/g, "0");
  if (!/^[\w +*/.(),;:=|\[\]-]+$/.test(plain) || plain.includes("..")) throw new Error("网页版不支持此滤镜表达式");
  for (const step of plain.split(/[,;]/)) {
    const part = step.trim().replace(/^(?:\[[\w:]+\])+/, "");
    const name = /^(\w+)(?=[=\[]|$)/.exec(part)?.[1];
    if (name && filters.has(name)) continue;
    if (/^deshake=rx=\d+:ry=\d+:edge=mirror(?:\[\w+\])?$/.test(part)) continue;
    if (/^subtitles=captions\.(?:srt|vtt|ass|ssa)(?:\[\w+\])?$/.test(part)) continue;
    throw new Error("网页版不支持此 FFmpeg 滤镜：" + (name ?? "未知"));
  }
  return graph.replace(/subtitles=(captions\.\w+)/g, (_, name) => "subtitles=" + fileName(cwd ? cwd + "/" + name : name, inputPath));
}

function output() {
  return { path: "", options: [] as string[], audio: [] as string[], video: [] as string[] };
}

function validOption(key: string, parameter: string) {
  if (key === "-f") return formats.has(parameter);
  if (key === "-maxrate" || key === "-bufsize") return /^\d{1,5}k$/.test(parameter) && Number(parameter.slice(0, -1)) <= 30000;
  if (key === "-map_metadata") return parameter === "-1";
  if (key === "-segment_format") return parameter === "rawvideo";
  return options.has(key) && /^(?!-[a-zA-Z])[\w+?.:/\[\]-]+$/.test(parameter) && !parameter.includes("..") && !parameter.includes(":/");
}

export function translateCommand(input: BrowserFfmpegRequest, inputPath: MapPath, outputPath: MapPath): string[] {
  const inputs: { path: string; options: string[] }[] = [];
  let current = output();
  const results = [current];
  const graph: string[] = [];
  const checkFilter = (source: string) => filterGraph(source, input.options.cwd, inputPath);
  function inputOptions() {
    if (!inputs.length) throw new Error("请先指定 FFmpeg 输入文件");
    return inputs.at(-1)!.options;
  }
  function append(target: string[], args: unknown[]) {
    const words = args.length === 1 ? args.flat().flatMap(arg => value(arg).split(/ (?=\S+$)/)) : args.map(value);
    for (let i = 0; i < words.length; i++) {
      const key = words[i]!;
      if (flags.has(key)) { target.push(key); continue; }
      const parameter = value(words[++i]);
      if (key === "-vf" || key === "-af") {
        target.push(key, checkFilter(parameter));
      } else if (validOption(key, parameter)) {
        target.push(key, parameter);
      } else throw new Error("网页版不支持此 FFmpeg 参数：" + key);
    }
  }
  function addInput(path: unknown) {
    inputs.push({ path: fileName(path, inputPath), options: [] });
  }
  function addOutput(path: unknown) {
    if (typeof path !== "string" || !path) throw new Error("FFmpeg 输出必须使用工作区相对路径");
    if (current.path) results.push(current = output());
    current.path = path;
  }
  if (input.options.source !== undefined) addInput(input.options.source);
  for (const { method, args } of input.calls) {
    const first = args[0];
    switch (method) {
      case "input": case "addInput": case "mergeAdd": addInput(first); break;
      case "output": case "addOutput": addOutput(first); break;
      case "inputOptions": case "inputOption": case "addInputOptions": case "addInputOption": append(inputOptions(), args); break;
      case "outputOptions": case "outputOption": case "addOptions": case "addOption": append(current.options, args); break;
      case "inputFormat": case "fromFormat": append(inputOptions(), ["-f", first]); break;
      case "inputFps": case "inputFPS": append(inputOptions(), ["-r", first]); break;
      case "seekInput": case "setStartTime": append(inputOptions(), ["-ss", first]); break;
      case "loop":
        inputOptions().push("-loop", "1");
        if (first != null) append(current.options, ["-t", first]);
        break;
      case "noAudio": current.audio.length = 0; current.options.push("-an"); break;
      case "noVideo": current.video.length = 0; current.options.push("-vn"); break;
      case "audioCodec": case "videoCodec": append(current.options, [method === "audioCodec" ? "-c:a" : "-c:v", first]); break;
      case "audioBitrate": case "videoBitrate":
        append(current.options, [method === "audioBitrate" ? "-b:a" : "-b:v", value(first).replace(/^(\d+)$/, "$1k")]);
        break;
      case "audioFrequency": case "audioChannels": append(current.options, [method === "audioFrequency" ? "-ar" : "-ac", first]); break;
      case "audioFilters": case "audioFilter": current.audio.push(...args.flat().map(value)); break;
      case "videoFilters": case "videoFilter": current.video.push(...args.flat().map(value)); break;
      case "complexFilter": case "filterGraph":
        graph.length = 0;
        graph.push("-filter_complex", checkFilter([first].flat().map(value).join(";")));
        if (args[1] != null) for (const item of [args[1]].flat()) append(graph, ["-map", value(item).replace(/^(\w+)$/, "[$1]")]);
        break;
      case "fps": case "outputFps": append(current.options, ["-r", first]); break;
      case "frames": case "takeFrames": append(current.options, ["-frames:v", first]); break;
      case "seek": case "seekOutput": append(current.options, ["-ss", first]); break;
      case "duration": case "setDuration": append(current.options, ["-t", first]); break;
      case "map": append(current.options, ["-map", value(first).replace(/^(\w+)$/, "[$1]")]); break;
      case "format": case "outputFormat": case "toFormat": append(current.options, ["-f", first]); break;
      case "clone":
        if (current.path) results.splice(0, results.length, current = output());
        break;
      default: throw new Error("网页版不支持此 FFmpeg 配置：" + method);
    }
  }
  const { method, args } = input.operation;
  if (method === "save" || method === "saveToFile") addOutput(args[0]);
  else if (method !== "run") throw new Error("网页版不支持此 FFmpeg 操作：" + method);
  if (!inputs.length || !current.path) throw new Error("请指定 FFmpeg 输入和输出文件");
  const result = inputs.flatMap(item => ["-protocol_whitelist", "file", ...item.options, "-i", item.path]);
  result.push(...graph);
  for (const { audio, video, options, path } of results) {
    if (audio.length) result.push("-af", checkFilter(audio.join(",")));
    if (video.length) result.push("-vf", checkFilter(video.join(",")));
    // 响度和静音检测只读取日志，不产生文件。
    const format = options.lastIndexOf("-f");
    result.push(...options, format >= 0 && options[format + 1] === "null" ? "-" : fileName(path, outputPath));
  }
  return result;
}
