import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** 相册里最常见的两种后缀：HEIC（单张）、HEIF（容器）。浏览器与 ffmpeg 官方构建都解不了。 */
export function isHeicName(name: string) {
  return /\.(heic|heif)$/i.test(name);
}

type Decoder = { tool: string; args: (source: string, target: string) => string[] };

// ACT: 解 HEIC 只能靠系统里的解码器——ffmpeg 的官方构建不带 libheif，浏览器也不认这个格式。
// ACT 按「最可能装着的」顺序试：macOS 自带 sips，装了 ImageMagick 走 magick/convert，
// ACT 装了 libheif 的走 heif-convert。谁成功用谁，全失败就把缺什么讲清楚，
// ACT 不静默留一个打不开的文件让用户在素材池里对着裂图猜。
const decoders: Decoder[] = [
  { tool: "/usr/bin/sips", args: (source, target) => ["-s", "format", "jpeg", "-s", "formatOptions", "92", source, "--out", target] },
  { tool: "sips", args: (source, target) => ["-s", "format", "jpeg", "-s", "formatOptions", "92", source, "--out", target] },
  { tool: "magick", args: (source, target) => [source, "-quality", "92", target] },
  { tool: "convert", args: (source, target) => [source, "-quality", "92", target] },
  { tool: "heif-convert", args: (source, target) => [source, target] },
];

/** 把一个 HEIC/HEIF 解成 JPG 写到 target；返回实际用上的工具名，方便报给用户。 */
export async function decodeHeicToJpeg(source: string, target: string): Promise<string> {
  const failed: string[] = [];
  for (const decoder of decoders) {
    try {
      await execFileAsync(decoder.tool, decoder.args(source, target), { timeout: 60_000, windowsHide: true });
      return decoder.tool;
    } catch (error) {
      // 工具压根没装是常态，换下一个；装了但解不开才值得记下来给用户看。
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      const detail = (error as Error & { stderr?: string }).stderr || (error as Error).message;
      failed.push(`${decoder.tool}：${detail.split("\n")[0]}`);
    }
  }
  // ACT: 两种失败要分开讲——「有解码器但文件解不开」和「一个解码器都没有」，
  // ACT 前者让用户换文件，后者让用户装工具，混成一句会把人引到错的方向。
  const message = failed.length
    ? `这个 HEIC 文件解不开，可能已损坏或不是标准 HEIC。已试过 ${failed.join("｜")}`
    : "这台机器上没有能解 HEIC 的工具，图片暂时进不了素材库。macOS 自带 sips 应该可用；其它系统请安装 libheif 或 ImageMagick。";
  throw Object.assign(new Error(message), { status: 422 });
}
