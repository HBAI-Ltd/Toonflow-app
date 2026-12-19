import { join } from "node:path";
import { open, writeFile } from "@toonflow/file";
import { canDetectSpeech } from "@/utils/localModel";
import { runLocalModel } from "@/utils/localModel/inference";
import { isEnabled } from "@/utils/multiTenant/mode";
import { readSamples, speechRanges } from "./speech";
import { sampleRate, subtitleLimit } from "./whisperRunner";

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

function milliseconds(value: string) {
  const [hour, minute, second, millis] = value.split(/[:,]/).map(Number);
  return ((hour! * 60 + minute!) * 60 + second!) * 1000 + millis!;
}

function timestamp(ms: number) {
  const pad = (n: number) => String(Math.floor(n)).padStart(2, "0");
  return [pad(ms / 3600000), pad(ms / 60000 % 60), pad(ms / 1000 % 60)].join(":") + "," + String(ms % 1000).padStart(3, "0");
}

function appendCues(cues: string[], raw: string, from: number, to: number) {
  // Whisper 的末句可能超出实际音频。按累计采样数限定片段，避免越过下一段或音轨结尾。
  const offset = Math.floor(from * 1000 / (2 * sampleRate));
  const segmentEnd = Math.floor(to * 1000 / (2 * sampleRate));
  for (const block of raw ? raw.split(/\r?\n\s*\r?\n/) : []) {
    const cue = /^\d+\s*\r?\n(\d+:\d\d:\d\d,\d{3}) --> (\d+:\d\d:\d\d,\d{3})\s*\r?\n([\s\S]+)$/.exec(block);
    if (!cue) throw new Error("语音模型返回的字幕时间码无效");
    const start = offset + milliseconds(cue[1]!);
    const end = Math.min(segmentEnd, offset + milliseconds(cue[2]!));
    if (end <= start) continue;
    cues.push([cues.length + 1, timestamp(start) + " --> " + timestamp(end), cue[3]!.trim(), ""].join("\n"));
  }
}

export async function transcribeSpeech(temporary: string, selected: string,
  progress: (completed: number, total: number) => void, signal: AbortSignal) {
  const file = await open(join(temporary, "speech.pcm"), "r");
  const target = join(temporary, "subtitles.srt");
  try {
    const { size } = await file.stat();
    if (!size || size % 2) throw new Error("音频中没有可识别的采样");
    const language = Buffer.from(selected), cues: string[] = [];
    const chunk = 5 * 60 * sampleRate * 2;
    progress(0, size);
    // 已安装对白检测时，跳过开头的背景声，长停顿两侧独立识别，保留原始时间。
    const ranges: [number, number][] = await canDetectSpeech() ? await speechRanges(file, "s16le", 1200, signal) : [[0, size / 2]];
    for (const [from, to] of ranges) {
      const limit = to * 2;
      for (let pos = from * 2; pos < limit;) {
        signal.throwIfAborted();
        const samples = await readSamples(file, pos, Math.min(chunk, limit - pos));
        const audio = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
        const segment = pos + audio.length === limit ? audio : audio.subarray(0, chooseCut(audio));
        const result = await runLocalModel({ id: "whisper", inputs: {
          language: { type: "uint8", dims: [language.length], data: language.toString("base64") },
          audio: { type: "int16", dims: [segment.length / 2], data: segment.toString("base64") },
        }, outputs: ["srt"] }, signal);
        const srt = result.outputs.srt;
        if (srt?.type !== "uint8" || srt.dims.length !== 1 || isEnabled() && srt.dims[0]! > subtitleLimit) throw new Error("字幕模型返回了无效的结果");
        appendCues(cues, Buffer.from(srt.data, "base64").toString("utf8").trim(), pos, pos + segment.length);
        pos += segment.length;
        progress(pos, size);
      }
    }
    if (!cues.length) throw new Error("未识别到对白，可尝试指定对白语言");
    await writeFile(target, cues.join("\n"), { flag: "wx" });
    return [target];
  } finally { await file.close(); }
}
