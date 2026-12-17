import { join } from "node:path";
import { open, writeFile } from "@toonflow/file";
import { runLocalModel } from "@/utils/localModel/inference";
import { runAudioCommand } from "./command";
import { sampleRate } from "./whisperRunner";

export { runWhisper } from "./whisperRunner";

// 在传输上限内分段；长录音优先在边界前两秒最安静的 50 毫秒处切开。
function chooseCut(audio: Buffer) {
  const window = sampleRate / 20 * 2;
  let cut = audio.length, lowest = Infinity;
  for (let at = audio.length - sampleRate * 4; at + window <= audio.length; at += window) {
    let energy = 0;
    for (let i = at; i < at + window; i += 2) energy += Math.abs(audio.readInt16LE(i));
    if (energy <= lowest) { lowest = energy; cut = at + window / 2; }
  }
  return cut;
}

function timestamp(value: string, offset: number) {
  const [hour, minute, second, millis] = value.split(/[:,]/).map(Number);
  const ms = ((hour! * 60 + minute!) * 60 + second!) * 1000 + millis! + offset;
  const pad = (n: number) => String(Math.floor(n)).padStart(2, "0");
  return [pad(ms / 3600000), pad(ms / 60000 % 60), pad(ms / 1000 % 60)].join(":") + "," + String(ms % 1000).padStart(3, "0");
}

export async function transcribeSpeech(ffmpeg: string, source: string, temporary: string,
  options: { language: string; pcm?: { format: string; sampleRate: number; channels: number } },
  progress: (completed: number, total: number) => void, signal: AbortSignal) {
  const pcm = options.pcm;
  const formats = "aac,ac3,eac3,mp3,wav,aiff,flac,ogg,ape,wv,amr,au,caf,tta,dsf,dsdiff,asf,mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,flv,mpeg,mpegts,mxf,rm,nut";
  await runAudioCommand(ffmpeg, ["-hide_banner", "-loglevel", "error", "-nostdin", "-n", "-protocol_whitelist", "file", "-format_whitelist", pcm?.format ?? formats,
    ...(pcm ? ["-f", pcm.format, "-ar", String(pcm.sampleRate), "-ac", String(pcm.channels)] : []), "-i", source,
    "-map", "0:a:0", "-ac", "1", "-ar", String(sampleRate), "-f", "s16le", "speech.pcm"], temporary, signal);
  const file = await open(join(temporary, "speech.pcm"), "r");
  const target = join(temporary, "subtitles.srt");
  try {
    const { size } = await file.stat();
    if (!size || size % 2) throw new Error("音频中没有可识别的采样");
    const language = Buffer.from(options.language), cues: string[] = [];
    const chunk = 5 * 60 * sampleRate * 2;
    progress(0, size);
    for (let pos = 0; pos < size;) {
      signal.throwIfAborted();
      const audio = Buffer.alloc(Math.min(chunk, size - pos));
      for (let at = 0; at < audio.length;) {
        const { bytesRead } = await file.read(audio, at, audio.length - at, pos + at);
        if (!bytesRead) throw new Error("读取音频片段失败");
        at += bytesRead;
      }
      const segment = pos + audio.length === size ? audio : audio.subarray(0, chooseCut(audio));
      const result = await runLocalModel({ id: "whisper", inputs: {
        language: { type: "uint8", dims: [language.length], data: language.toString("base64") },
        audio: { type: "int16", dims: [segment.length / 2], data: segment.toString("base64") },
      }, outputs: ["srt"] }, signal);
      const srt = result.outputs.srt;
      if (srt?.type !== "uint8" || srt.dims.length !== 1) throw new Error("字幕模型返回了无效的结果");
      const offset = Math.round(pos * 1000 / (2 * sampleRate));
      const raw = Buffer.from(srt.data, "base64").toString("utf8").trim();
      for (const block of raw ? raw.split(/\r?\n\s*\r?\n/) : []) {
        const cue = /^\d+\s*\r?\n(\d+:\d\d:\d\d,\d{3}) --> (\d+:\d\d:\d\d,\d{3})\s*\r?\n([\s\S]+)$/.exec(block);
        if (!cue) throw new Error("语音模型返回的字幕时间码无效");
        cues.push([cues.length + 1, timestamp(cue[1]!, offset) + " --> " + timestamp(cue[2]!, offset), cue[3]!.trim(), ""].join("\n"));
      }
      pos += segment.length;
      progress(pos, size);
    }
    if (!cues.length) throw new Error("未识别到对白，可尝试指定对白语言");
    await writeFile(target, cues.join("\n"), { flag: "wx" });
    return [target];
  } finally { await file.close(); }
}
