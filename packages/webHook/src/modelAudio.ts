import { sampleRate, separateVocalChunks, stride } from "@toonflow/node-audio/vocalChunks";
import { getPcmOptions, pcmFormats, pcmToWav } from "@toonflow/node-shared/pcmPreview";
import { packLocalTensor, unpackLocalTensor, type LocalModelClient, type LocalModelTensor } from "@toonflow/plugin-server/localModelClient";
import { z } from "zod";

const pcm = z.strictObject({
  sampleRate: z.int(), channels: z.int(), format: z.enum(pcmFormats.map(item => item.value)),
}).refine(value => !!getPcmOptions(value), "PCM 采样率、声道数或采样格式无效").optional();
const audioOptions = z.discriminatedUnion("operation", [
  z.strictObject({ operation: z.literal("separateVocals"), pcm }),
  z.strictObject({ operation: z.literal("tightenSpeech"), pauseMs: z.int().min(200).max(2500), pcm }),
]);
type Progress = (completed: number, total: number) => void;

async function mix(audio: AudioBuffer, channels: number, rate: number) {
  const context = new OfflineAudioContext(channels, Math.ceil(audio.length * rate / audio.sampleRate), rate);
  const source = context.createBufferSource();
  source.buffer = audio;
  source.connect(context.destination);
  source.start();
  return context.startRendering();
}

function stereo(audio: AudioBuffer, start: number, end: number) {
  const left = audio.getChannelData(0);
  const right = audio.numberOfChannels > 1 ? audio.getChannelData(1) : left;
  const samples = new Float32Array((end - start) * 2);
  for (let i = start, j = 0; i < end; i++) {
    samples[j++] = left[i]!;
    samples[j++] = right[i]!;
  }
  return samples;
}

// 分段均由 pcmToWav 生成，只有 44 字节标准头。保留第一段的格式，只拼接音频数据。
async function joinWaves(chunks: Blob[]) {
  if (chunks.length === 1) return chunks[0]!;
  const header = new DataView(await chunks[0]!.slice(0, 44).arrayBuffer());
  const data = new Blob(chunks.map(chunk => chunk.slice(44)));
  header.setUint32(4, 36 + data.size, true);
  header.setUint32(40, data.size, true);
  return new Blob([header, data], { type: "audio/wav" });
}

async function separate(audio: AudioBuffer, run: LocalModelClient["run"], signal: AbortSignal, progress: Progress) {
  const count = Math.ceil(audio.length / stride);
  const read = (i: number) => Promise.resolve(stereo(audio, i * stride, Math.min(audio.length, (i + 1) * stride)));
  const voice: Blob[] = [], music: Blob[] = [];
  progress(0, count);
  for await (const chunk of separateVocalChunks(count, read, run, signal)) {
    voice.push(chunk.voice);
    music.push(chunk.music);
    progress(voice.length, count);
  }
  return Promise.all([joinWaves(voice), joinWaves(music)]);
}

function voiceState(tensor?: LocalModelTensor) {
  if (tensor?.type !== "float32" || tensor.dims.join(",") !== "1,1,128") throw new Error("语音检测模型返回的状态无效");
  return tensor;
}

async function tighten(audio: AudioBuffer, pauseMs: number, run: LocalModelClient["run"], signal: AbortSignal, progress: Progress) {
  const mono = (await mix(audio, 1, 16000)).getChannelData(0);
  const frames = Math.ceil(mono.length / 512);
  const clips: Blob[] = [];
  let hidden = packLocalTensor("float32", [1, 1, 128], new Float32Array(128)), cell = hidden;
  let start = -1, quiet = -1;
  function closeSpeech(end: number) {
    // 复用服务端的五帧最短人声、两端各三帧余量。检测用 16 kHz，裁切原声用 48 kHz。
    if (end - start >= 5) {
      const to = Math.min(audio.length, (end + 3) * 512 * 3);
      for (let from = Math.max(0, start - 3) * 512 * 3; from < to; from += stride) {
        const samples = stereo(audio, from, Math.min(to, from + stride));
        clips.push(pcmToWav(samples.buffer, { sampleRate: 48000, channels: 2, format: "f32le" }));
      }
    }
    start = quiet = -1;
  }
  // Silero 每帧 512 个采样，另带前一帧末尾的 64 个采样；两次推理之间传递循环状态。
  for (let first = 0; first < frames; first += 512) {
    signal.throwIfAborted();
    const count = Math.min(512, frames - first);
    const block = new Float32Array(count * 576);
    for (let i = 0; i < count; i++) {
      const offset = (first + i) * 512;
      block.set(mono.subarray(Math.max(0, offset - 64), offset + 512), i * 576 + (offset ? 0 : 64));
    }
    const { outputs } = await run({ id: "sileroVad", device: "cpu", inputs: {
      input: packLocalTensor("float32", [count, 576], block), h: hidden, c: cell,
    }, outputs: ["speech_probs", "hn", "cn"] }, signal);
    signal.throwIfAborted();
    hidden = voiceState(outputs.hn);
    cell = voiceState(outputs.cn);
    const scores = outputs.speech_probs;
    if (scores?.type !== "float32" || scores.dims.reduce((a, b) => a * b, 1) !== count) throw new Error("语音检测模型返回的片段数无效");
    const values = new Float32Array(unpackLocalTensor(scores).buffer);
    for (let i = 0; i < count; i++) {
      const pos = first + i, value = values[i]!;
      if (value >= 0.5) {
        if (start < 0) start = pos;
        quiet = -1;
      } else if (start >= 0 && value < 0.35) {
        if (quiet < 0) quiet = pos;
        if ((pos - quiet + 1) * 32 >= pauseMs) closeSpeech(quiet);
      }
    }
    progress(first + count, frames);
  }
  if (start >= 0) closeSpeech(quiet < 0 ? frames : quiet);
  if (!clips.length) throw new Error("未检测到可保留的对白");
  return [await joinWaves(clips)];
}

export async function processAudio(file: File, options: unknown, model: LocalModelClient, signal: AbortSignal, progress: Progress): Promise<Blob[]> {
  const settings = audioOptions.parse(options);
  signal.throwIfAborted();
  if (!file.size || file.size > 100 * 1024 * 1024) throw new Error("请选择不超过 100 MB 的音频文件");
  const content = settings.pcm ? pcmToWav(await file.arrayBuffer(), settings.pcm) : file;
  const rate = settings.operation === "separateVocals" ? sampleRate : 48000;
  const context = new OfflineAudioContext(2, 1, rate);
  const decoded = await context.decodeAudioData(await content.arrayBuffer()).catch(cause => {
    throw new Error("浏览器无法解码这段音频", { cause });
  });
  signal.throwIfAborted();
  // ACT: Web Audio 整段解码，沿用服务端的分轨 5 分钟、剪对白 8 分钟上限。
  const minutes = settings.operation === "separateVocals" ? 5 : 8;
  if (decoded.length > minutes * 60 * rate) throw new Error(`此操作最多支持 ${minutes} 分钟音频，请先剪短音频`);
  const audio = decoded.numberOfChannels > 2 ? await mix(decoded, 2, rate) : decoded;
  if (settings.operation === "separateVocals") return separate(audio, model.run, signal, progress);
  return tighten(audio, settings.pauseMs, model.run, signal, progress);
}
