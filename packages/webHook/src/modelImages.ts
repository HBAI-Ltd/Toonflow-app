import { makeHandPosePixels } from "@toonflow/node-image/handPose";
import { predictParts, renderParts } from "@toonflow/node-image/imageParts";
import { makeNormalPixels } from "@toonflow/node-image/materialNormals";
import { fitsUpscaleSize, predictUpscaleTile, upscaleTiles } from "@toonflow/node-image/upscaleTiles";
import type { LocalModelClient } from "@toonflow/plugin-server/localModelClient";
import { z } from "zod";

const imageOptions = z.discriminatedUnion("operation", [
  z.strictObject({ operation: z.literal("upscale"), scale: z.literal([2, 3, 4]) }),
  z.strictObject({ operation: z.literal("normalMap"), convention: z.enum(["openGl", "directX"]), strength: z.number().min(0.1).max(2) }),
  z.strictObject({ operation: z.literal("lineArt"), ink: z.enum(["black", "white"]) }),
  z.strictObject({ operation: z.literal("animeMask"), part: z.int().min(0).max(6) }),
  z.strictObject({ operation: z.literal("handPose") }),
]);
type Progress = (completed: number, total: number) => void;

async function upscale(context: OffscreenCanvasRenderingContext2D, bitmap: ImageBitmap, rgba: Uint8Array,
  scale: number, run: LocalModelClient["run"], signal: AbortSignal, progress: Progress) {
  const { width, height } = bitmap;
  const { canvas } = context;
  canvas.width = width * scale;
  canvas.height = height * scale;
  const infer = (input: Float32Array) => predictUpscaleTile(input, run, signal);
  progress(0, 1);
  for await (const tile of upscaleTiles(rgba, width, height, { channels: 4, scale, signal, infer })) {
    const patch = context.createImageData(tile.width, tile.height);
    for (let i = 0; i < tile.width * tile.height; i++) {
      patch.data[i * 4] = tile.rgb[i * 3]!;
      patch.data[i * 4 + 1] = tile.rgb[i * 3 + 1]!;
      patch.data[i * 4 + 2] = tile.rgb[i * 3 + 2]!;
      patch.data[i * 4 + 3] = 255;
    }
    context.putImageData(patch, tile.x, tile.y);
    progress(tile.completed, tile.total);
  }
  // 超分模型只输出 RGB，沿用图片节点预览的透明通道缩放方式。
  context.globalCompositeOperation = "destination-in";
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
}

export async function processImage(file: File, options: unknown, model: LocalModelClient, signal: AbortSignal, progress: Progress): Promise<Blob> {
  const settings = imageOptions.parse(options);
  const scale = settings.operation === "upscale" ? settings.scale : 1;
  if (!file.size || file.size > 256 * 1024 * 1024) throw new Error("请选择不超过 256 MB 的图片文件");
  const signature = await file.slice(0, 6).text();
  if (signature === "GIF87a" || signature === "GIF89a") throw new Error("请选择静态图片，GIF 不能用于此工具");
  signal.throwIfAborted();
  const bitmap = await createImageBitmap(file).catch(cause => { throw new Error("无法解码这张图片", { cause }); });
  const { width, height } = bitmap;
  const canvas = new OffscreenCanvas(0, 0);
  try {
    signal.throwIfAborted();
    if (!fitsUpscaleSize(width, height, scale)) throw new Error("输出尺寸超过上限，请降低倍率或裁剪原图");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("无法创建图片画布");
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, width, height);
    const rgba = new Uint8Array(pixels.data.buffer);
    if (settings.operation === "upscale") {
      await upscale(context, bitmap, rgba, scale, model.run, signal, progress);
    } else {
      const image = { width, height, rgba };
      if (settings.operation === "normalMap") {
        rgba.set(await makeNormalPixels(image, settings, model.run, progress, signal));
      } else if (settings.operation === "handPose") {
        rgba.set(await makeHandPosePixels(image, model.run, progress, signal));
      } else {
        progress(0, 2);
        const prediction = await predictParts(image, settings.operation === "lineArt", model.run, signal);
        signal.throwIfAborted();
        progress(1, 2);
        rgba.set(renderParts(image, settings, prediction));
      }
      context.putImageData(pixels, 0, 0);
    }
    signal.throwIfAborted();
    return await canvas.convertToBlob({ type: "image/png" });
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 0;
  }
}
