import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { mkdtemp, readFile, rm, writeFile } from "@toonflow/file";
import { unzipSync } from "fflate";
import { pcmToWav } from "@toonflow/node-shared/pcmPreview";
import type { ModelRunner } from "@/types/localModels";
import { resolveInstalledModel } from "@/utils/localModel";
import { readAudioResult, runAudioCommand } from "@/utils/localModel/audio/command";

export const sampleRate = 16000;
export const subtitleLimit = 2 * 1024 * 1024;
let activeRuns = 0;

async function whisperCommand(directory: string) {
  const system = Bun.which("whisper-cli");
  if (system) return system;
  if (process.platform !== "win32" || process.arch !== "x64") throw new Error("请安装 whisper.cpp 的 whisper-cli 并加入 PATH");
  const archive = await resolveInstalledModel("whisperRuntime");
  const bytes = await readFile(archive.path);
  if (bytes.length !== archive.size || createHash("sha256").update(bytes).digest("hex") !== archive.sha256) throw new Error("运行库校验失败，请使用当前平台和版本的文件");
  const allowed = new Set(["whisper-cli.exe", "whisper.dll", "ggml.dll", "ggml-base.dll", "ggml-cpu.dll", "SDL2.dll"]);
  const files = unzipSync(bytes, { filter: item => item.name.startsWith("Release/") && allowed.has(item.name.slice(8)) });
  for (const [name, content] of Object.entries(files)) await writeFile(join(directory, name.slice(8)), content, { flag: "wx" });
  return join(directory, "whisper-cli.exe");
}

export const runWhisper: ModelRunner = async (request, signal) => {
  const { audio, language } = request.inputs;
  if (audio?.type !== "int16" || audio.dims.length !== 1 || !audio.dims[0] || language?.type !== "uint8") throw new Error("需要 16 kHz 单声道音频和字幕语言");
  const selected = Buffer.from(language.data, "base64").toString("utf8");
  if (!["auto", "zh", "en", "ja", "ko"].includes(selected)) throw new Error("字幕语言无效");
  if (activeRuns >= 2) throw Object.assign(new Error("本地模型正在运行，请稍后再试"), { status: 429 });
  activeRuns++;
  let dir: string | undefined;
  try {
    const model = await resolveInstalledModel("whisper");
    dir = await mkdtemp(join(tmpdir(), "toonflowWhisper"));
    const command = await whisperCommand(dir);
    const pcm = Buffer.from(audio.data, "base64");
    const wave = pcmToWav(Uint8Array.from(pcm).buffer, { sampleRate, channels: 1, format: "s16le" });
    await writeFile(join(dir, "audio.wav"), new Uint8Array(await wave.arrayBuffer()), { flag: "wx" });
    await runAudioCommand(command, ["-m", model.path, "-l", selected, "-f", "audio.wav", "-osrt", "-of", "subtitles", "-np"], dir, signal);
    const text = await readAudioResult(join(dir, "subtitles.srt"), subtitleLimit);
    return { provider: "whisper.cpp", outputs: { srt: { type: "uint8", dims: [text.length], data: text.toString("base64") } } };
  } finally {
    activeRuns--;
    if (dir) await rm(dir, { recursive: true, force: true });
  }
};
