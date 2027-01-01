import { ElMessageBox } from "element-plus";
import { assetFolders, saveAsset, type Asset, type AssetImage, type Character } from "./assets";
import { notify } from "./notify";
import type { StudioContext } from "./studioTypes";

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

export function replaceDroppedImage(ctx: StudioContext, file: File, asset: Asset, role?: Character) {
  return ctx.run(async job => {
    const linked = job.episodes.filter(episode => episode.assetIds.includes(asset.id));
    if (linked.length > 1) {
      const name = role ? role.name + " · " + asset.name : asset.name;
      const scope = linked.slice(0, 3).map(episode => episode.name).join("、") + (linked.length > 3 ? "等" : "");
      const confirmed = await ElMessageBox.confirm(
        `替换「${name}」的图片会同时影响${scope}（共 ${linked.length} 集）。确定替换吗？`,
        "替换共享图片", { confirmButtonText: "确认替换", cancelButtonText: "取消", type: "warning", autofocus: false },
      ).then(() => true, () => false);
      if (!confirmed) return;
    }
    job.signal.throwIfAborted();
    const image = await uploadAssetFile(job, file, assetFolders[asset.kind]);
    job.signal.throwIfAborted();
    await saveAsset(job, { ...asset, ...image, imageError: undefined }, role);
    notify("success", "图片已替换");
  });
}
