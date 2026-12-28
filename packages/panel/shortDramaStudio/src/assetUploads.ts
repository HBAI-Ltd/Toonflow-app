import type { StudioContext } from "./studioTypes";
import type { AssetImage } from "./assets";

export const imageTypes = "image/png,image/jpeg,image/webp";
export const audioTypes = "audio/mpeg,audio/wav,audio/x-wav,audio/mp4,.mp3,.wav,.m4a";
const imageFormats: Record<string, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };
const audioFormats: Record<string, string> = { mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4" };

export async function uploadAssetFile(ctx: StudioContext, file: File, folder: "characters" | "scenes" | "props" | "references" | "voices"): Promise<AssetImage> {
  const voice = folder === "voices";
  const extension = file.name.split(".").at(-1)?.toLowerCase().replace(/^jpeg$/, "jpg") || "";
  const formats = voice ? audioFormats : imageFormats;
  if (!file.size || !Object.hasOwn(formats, extension)) {
    throw new Error(voice ? "请选择 MP3、WAV 或 M4A 音频" : "请选择 JPG、PNG 或 WebP 图片");
  }
  if (voice) {
    const decoder = new OfflineAudioContext(1, 1, 24000);
    const buffer = await decoder.decodeAudioData(await file.arrayBuffer()).catch(() => { throw new Error("无法读取音频，请检查文件"); });
    if (buffer.duration < 2) throw new Error("音色参考音频不能短于 2 秒");
  } else {
    const url = URL.createObjectURL(file);
    const image = new Image();
    try {
      image.src = url;
      await image.decode();
    } catch { throw new Error("无法读取图片，请检查文件"); }
    finally { URL.revokeObjectURL(url); }
  }
  ctx.signal.throwIfAborted();
  const path = `assets/${folder}/${crypto.randomUUID()}.${extension}`;
  await ctx.files.write(path, file, true);
  return { path, mimeType: formats[extension] };
}
