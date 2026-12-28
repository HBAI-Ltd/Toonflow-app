import { withFileAccess } from "@toonflow/file";
import { restoreSubtitleWindow } from "@toonflow/node-video/subtitleRepair";
import type { LocalModelClient } from "@toonflow/plugin-server/localModelClient";
import type { Express } from "express";
import { z } from "zod";
import type { BrowserRequest } from "./expressHook/request";
import { getBrowserFile } from "./fileHook";
import { area, previewVideoFrame, rgba } from "./modelVideo";
import { pathField, workspaceDirectory } from "./workspace";

const frame = {
  directory: z.string().min(1).max(4096), source: pathField, time: z.number().min(0).max(86400),
};
const previewFields = z.union([
  z.strictObject({ ...frame, operation: z.literal("sourceFrame") }),
  z.strictObject({ ...frame, ...area }),
]);

async function sourceFile(directory: string, source: string, signal: AbortSignal) {
  const path = await workspaceDirectory(directory) + "/" + source;
  return withFileAccess([path], "read", () => getBrowserFile(path), signal);
}

async function framePng(rgb: Uint8Array, width: number, height: number) {
  const canvas = new OffscreenCanvas(width, height);
  try {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法创建视频预览画布");
    const pixels = rgba(rgb, width * height);
    const data = new Uint8ClampedArray(pixels.buffer as ArrayBuffer, pixels.byteOffset, pixels.byteLength);
    context.putImageData(new ImageData(data, width, height), 0, 0);
    const png = await canvas.convertToBlob({ type: "image/png" });
    return new Uint8Array(await png.arrayBuffer());
  } finally { canvas.width = canvas.height = 0; }
}

export function registerModelProbe(app: Express, model: LocalModelClient) {
  app.post("/api/localModels/previewSubtitles", async (req, res) => {
    const input = previewFields.parse(req.body);
    const { signal } = (req as unknown as BrowserRequest).source;
    const file = await sourceFile(input.directory, input.source, signal);
    const restore = !("operation" in input);
    const { width, height, fps, frames, index } = await previewVideoFrame(file, input.time, signal, restore);
    const original = frames[index];
    if (!original) throw new Error("无法读取视频帧");
    const rgb = restore ? await restoreSubtitleWindow(frames, index, width, height, input, fps, model.run, signal) : original;
    signal.throwIfAborted();
    if (restore && rgb === original) return res.status(204).end();
    const png = await framePng(rgb, width, height);
    signal.throwIfAborted();
    res.type("image/png").send(png);
  });
}
