import type { PanelFiles } from "@toonflow/panel-scaffold/runtime";

const maxAssetBytes = 100 * 1024 * 1024;

export function sourcePath(file: File, maxSourceBytes = maxAssetBytes) {
  // 原片可以由宿主解码，不能用当前浏览器是否支持播放来限制 MOV、MKV 等输入。
  const extension = file instanceof File && /\.(mp4|m4v|mov|webm|mkv|avi|ts)$/i.exec(file.name)?.[1]?.toLowerCase();
  if (!extension || !file.size) throw new Error("请选择有效的 MP4、MOV、M4V、WebM、MKV、AVI 或 TS 视频");
  if (file.size > maxSourceBytes) throw new Error(`原视频不能超过 ${maxSourceBytes / 1024 / 1024} MB`);
  return "assets/source/" + crypto.randomUUID() + "." + extension;
}

export async function saveReplacement(files: PanelFiles, file: File, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!(file instanceof File) || !file.size || file.size > maxAssetBytes) throw new Error("请上传非空且不超过 100 MB 的素材");
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const bytes = String.fromCharCode(...header);
  let extension: string;
  if (header[0] === 255 && header[1] === 216 && header[2] === 255) extension = "jpg";
  else if (bytes.startsWith("\x89PNG\r\n\x1a\n")) extension = "png";
  else if (bytes.startsWith("RIFF") && bytes.slice(8) === "WEBP") extension = "webp";
  else throw new Error("请选择 JPG、PNG 或 WebP 替换图");

  signal.throwIfAborted();
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode().catch(() => { throw new Error("无法读取替换图，请检查图片内容"); });
  } finally { URL.revokeObjectURL(url); }
  signal.throwIfAborted();
  const path = "assets/replacements/" + crypto.randomUUID() + "." + extension;
  await files.write(path, file, true, signal);
  return path;
}
