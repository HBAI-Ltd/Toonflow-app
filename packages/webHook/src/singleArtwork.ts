import { Buffer } from "node:buffer";
import { readFile } from "@toonflow/file";

// 只处理随应用发布的插图，不改变用户素材和常规构建。
export async function singleArtwork(path: string) {
  const { default: sharp } = await import("sharp");
  const source = await readFile(path);
  const image = sharp(source, { animated: true });
  const { delay, loop } = await image.metadata();
  // 欢迎页按原图坐标裁切胶片，保留全部画格和分辨率。
  if (path.endsWith(".png")) return image.webp({ quality: 86 }).toBuffer();
  if (!delay || delay.length < 2) {
    const preview = await image.resize({ width: 640, withoutEnlargement: true }).webp({ quality: 75 }).toBuffer();
    return preview.length < source.length ? preview : source;
  }

  // 更新说明中的录屏合并连续短帧，保留停顿、末帧和总时长。
  const { data, info } = await image.resize({ width: 480, withoutEnlargement: true }).raw().toBuffer({ resolveWithObject: true });
  const { width, channels, pageHeight } = info;
  if (!pageHeight || info.pages !== delay.length) throw new Error("更新说明动图帧数不一致：" + path);
  const size = width * channels * pageHeight;
  const frames: Buffer[] = [];
  const times: number[] = [];
  for (const [index, duration] of delay.entries()) {
    const last = times.length - 1;
    if (last >= 0 && times[last] < 300 && duration < 300 && index < delay.length - 1) {
      times[last] += duration;
    } else {
      frames.push(data.subarray(index * size, (index + 1) * size));
      times.push(duration);
    }
  }
  const raw = { width, channels, pageHeight, height: pageHeight * frames.length };
  return sharp(Buffer.concat(frames), { raw }).webp({ quality: 68, loop, delay: times, minSize: true }).toBuffer();
}
