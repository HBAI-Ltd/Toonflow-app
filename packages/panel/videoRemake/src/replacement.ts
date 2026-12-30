import type { PanelFiles } from "@toonflow/panel-scaffold/runtime";

const maxAssetBytes = 100 * 1024 * 1024;

export function sourcePath(file: File, maxSourceBytes = maxAssetBytes) {
  // 原片可以由宿主解码，不能用当前浏览器是否支持播放来限制 MOV、MKV 等输入。
  const extension = file instanceof File && /\.(mp4|m4v|mov|webm|mkv|avi|ts)$/i.exec(file.name)?.[1]?.toLowerCase();
  if (!extension || !file.size) throw new Error("请选择有效的 MP4、MOV、M4V、WebM、MKV、AVI 或 TS 视频");
  if (file.size > maxSourceBytes) throw new Error(`原视频不能超过 ${maxSourceBytes / 1024 / 1024} MB`);
  return "assets/source/" + crypto.randomUUID() + "." + extension;
}

async function checkVideo(url: string, signal: AbortSignal) {
  const video = document.createElement("video");
  const listener = new AbortController();
  try {
    video.muted = true;
    video.preload = "metadata";
    const active = AbortSignal.any([signal, AbortSignal.timeout(20000)]);
    await new Promise<void>((resolve, reject) => {
      active.throwIfAborted();
      active.addEventListener("abort", () => reject(signal.aborted ? signal.reason : new Error("读取目标视频超时")), { signal: listener.signal });
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error("无法解码目标视频，请使用兼容当前设备的 MP4 视频"));
      video.src = url;
    });
    if (!video.videoWidth || !video.videoHeight || !Number.isFinite(video.duration) || video.duration <= 0) {
      throw new Error("无法获取目标视频的有效画面和时长");
    }
  } finally {
    listener.abort();
    video.onloadedmetadata = video.onerror = null;
    video.removeAttribute("src");
    video.load();
  }
}

export async function replacementPath(file: File, video: boolean, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!(file instanceof File) || !file.size || file.size > maxAssetBytes) throw new Error("请上传非空且不超过 100 MB 的素材");
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const bytes = String.fromCharCode(...header);
  let extension: string;
  if (video) {
    if (!/\.mp4$/i.test(file.name) || bytes.slice(4, 8) !== "ftyp") throw new Error("请选择 MP4 目标视频");
    extension = "mp4";
  } else if (header[0] === 255 && header[1] === 216 && header[2] === 255) extension = "jpg";
  else if (bytes.startsWith("\x89PNG\r\n\x1a\n")) extension = "png";
  else if (bytes.startsWith("RIFF") && bytes.slice(8) === "WEBP") extension = "webp";
  else throw new Error("请选择 JPG、PNG 或 WebP 替换图");

  signal.throwIfAborted();
  const url = URL.createObjectURL(file);
  try {
    if (video) await checkVideo(url, signal);
    else {
      const image = new Image();
      image.src = url;
      await image.decode().catch(() => { throw new Error("无法读取替换图，请检查图片内容"); });
    }
  } finally { URL.revokeObjectURL(url); }
  signal.throwIfAborted();
  return "assets/replacements/" + crypto.randomUUID() + "." + extension;
}

export async function saveReplacement(files: PanelFiles, file: File, video: boolean, signal: AbortSignal) {
  const path = await replacementPath(file, video, signal);
  await files.write(path, file, true, signal);
  return path;
}
