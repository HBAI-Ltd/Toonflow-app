import { createHash } from "node:crypto";
import { extname } from "node:path";
import { readFile, rename, stat, unlink, writeFile } from "@toonflow/file";
import { generateMedia } from "@/utils/media/generation";
import { lockWorkspaceFiles, resolveWorkspacePath } from "@/utils/workspace/files";
import { defaultSpeechSpeed, normalizeSpeechSpeed } from "./composeTimeline";

export { defaultSpeechSpeed, normalizeSpeechSpeed };

// ACT: 对白 TTS 逐镜合成并按文本/模型/音色缓存到 assets/tts。
// 同一句对白重复导出不会重复计费；缓存命中只复用真实存在的文件。

export interface DialogueTtsOptions {
  providerId: string;
  modelId: string;
  voice?: string;
  language?: string;
  /** 语速倍率；默认 1.0（自然语速），限制在 0.85-1.15 避免过快或过慢。 */
  speed?: number;
  signal?: AbortSignal;
}

export interface DialogueTtsClip {
  shotId: string;
  path: string;
}

export interface DialogueTtsInput {
  shotId: string;
  text: string;
}

export type DialogueTtsKind = "dialogue" | "narration";

const audioExtensions = [".mp3", ".m4a", ".wav", ".ogg", ".flac", ".aac", ".opus"];

function cacheBase(shotId: string, text: string, options: DialogueTtsOptions) {
  const speed = normalizeSpeechSpeed(options.speed);
  const parts = [options.providerId, options.modelId, options.voice ?? "", options.language ?? ""];
  // 默认 1.0 倍速不写入缓存键，兼容既有自然语速缓存。
  if (speed !== defaultSpeechSpeed) parts.push(String(speed));
  parts.push(text);
  const hash = createHash("sha1")
    .update(parts.join("\u0000"))
    .digest("hex")
    .slice(0, 12);
  const safeShotId = shotId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 60) || "shot";
  return `assets/tts/${safeShotId}-${hash}`;
}

async function isFile(path: string) {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

async function findCached(directory: string, base: string) {
  for (const extension of audioExtensions) {
    const relativePath = `${base}${extension}`;
    const { path } = await resolveWorkspacePath(directory, relativePath, true);
    if (await isFile(path)) return { relativePath, absolutePath: path };
  }
  return null;
}

export async function synthesizeDialogue(
  directory: string,
  items: DialogueTtsInput[],
  options: DialogueTtsOptions,
  kind: DialogueTtsKind = "dialogue",
): Promise<DialogueTtsClip[]> {
  const clips: DialogueTtsClip[] = [];
  for (const item of items) {
    options.signal?.throwIfAborted();
    const base = cacheBase(item.shotId, item.text, options);
    const cached = await findCached(directory, base);
    if (cached) {
      clips.push({ shotId: item.shotId, path: cached.relativePath });
      continue;
    }
    try {
      const generated = await generateMedia(directory, "audio", {
        providerId: options.providerId,
        modelId: options.modelId,
        prompt: item.text,
        speed: normalizeSpeechSpeed(options.speed),
        ...(options.voice ? { voice: options.voice } : {}),
        ...(options.language ? { language: options.language } : {}),
        outputDirectory: "assets/tts",
        format: "mp3",
      }, options.signal);
      const result = generated[0];
      if (!result?.path) throw new Error("供应商未返回音频文件");
      const extension = extname(result.path).toLowerCase();
      const relativePath = `${base}${audioExtensions.includes(extension) ? extension : ".mp3"}`;
      const source = await resolveWorkspacePath(directory, result.path);
      const target = await resolveWorkspacePath(directory, relativePath, true);
      if (source.path !== target.path) {
        const release = lockWorkspaceFiles([target.path]);
        try {
          try {
            await rename(source.path, target.path);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
            await writeFile(target.path, await readFile(source.path));
            await unlink(source.path).catch(() => undefined);
          }
        } finally {
          release();
        }
      }
      clips.push({ shotId: item.shotId, path: relativePath });
    } catch (cause) {
      options.signal?.throwIfAborted();
      const label = kind === "narration" ? "旁白" : "对白";
      throw Object.assign(new Error(`镜头 ${item.shotId} ${label}合成失败：${cause instanceof Error ? cause.message : String(cause)}`), {
        code: "EXPORT_TTS_FAILED",
        shotId: item.shotId,
        kind,
      });
    }
  }
  return clips;
}
