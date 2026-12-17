export const mediaMimeTypes: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif",
  avif: "image/avif", apng: "image/apng", bmp: "image/bmp", svg: "image/svg+xml", ico: "image/x-icon",
  tif: "image/tiff", tiff: "image/tiff", heic: "image/heic", heif: "image/heif",
  mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", mov: "video/quicktime", mkv: "video/x-matroska", avi: "video/x-msvideo", ts: "video/mp2t", ogv: "video/ogg",
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", opus: "audio/ogg", flac: "audio/flac", m4a: "audio/mp4", aac: "audio/aac", pcm: "audio/pcm",
};

/**
 * 画布缩略图的档位（最长边像素）。缩略图与原文件放在同一目录，文件名是「原文件名.档位.webp」；视频的缩略图是它的封面帧。
 * 图片的缩略图由服务端在首次读取时生成；视频最大的一档由播放器截取首帧后写入，其余档位由服务端从它缩小。
 */
export const thumbnailSizes = [256, 512, 1024];

export function thumbnailPath(path: string, size: number) {
  return `${path}.${size}.webp`;
}

/** 可以有缩略图的文件：静态位图和视频。动图与矢量图保留原样；.ts 多为源码，不按视频分片处理。 */
export function thumbnailKind(name: string) {
  const extension = name.split(".").at(-1)?.toLowerCase() ?? "";
  const type = mediaMimeTypes[extension] ?? "";
  if (type.startsWith("video/")) return extension === "ts" ? undefined : "video";
  return type.startsWith("image/") && !["gif", "apng", "svg", "ico"].includes(extension) ? "image" : undefined;
}

/** 文件名是否属于缩略图；列举媒体文件（生成历史、项目封面）时据此排除。 */
export function isThumbnailName(name: string) {
  const match = /^(.+)\.(\d+)\.webp$/i.exec(name);
  return !!match && thumbnailSizes.includes(Number(match[2])) && !!thumbnailKind(match[1]!);
}

export function getMediaMimeType(file: Pick<File, "name" | "type">) {
  const type = file.type.split(";")[0]?.trim().toLowerCase() ?? "";
  return !type || type === "application/octet-stream" ? mediaMimeTypes[file.name.split(".").at(-1)?.toLowerCase() ?? ""] ?? type : type;
}

export function acceptsMediaFile(accept: string, file: Pick<File, "name" | "type">) {
  const mime = getMediaMimeType(file);
  const name = file.name.toLowerCase();
  return accept.toLowerCase().split(",").some(part => {
    const value = part.trim();
    if (value.startsWith(".")) return name.endsWith(value);
    if (value.endsWith("/*")) return mime.startsWith(value.slice(0, -1));
    return value !== "" && value === mime;
  });
}
