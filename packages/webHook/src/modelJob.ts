import { withFileAccess, writeAtomic } from "@toonflow/file";
import type { LocalModelClient } from "@toonflow/plugin-server/localModelClient";
import type { Express } from "express";
import { z } from "zod";
import { getBrowserFile } from "./fileHook";
import { processAudio } from "./modelAudio";
import { processImage } from "./modelImages";
import { processVideo } from "./modelVideo";
import { pathField, success, workspaceDirectory } from "./workspace";

const jobFields = z.object({
  requestId: z.uuid(), cancel: z.boolean().default(false), directory: z.string().min(1).max(4096),
  source: pathField, output: pathField, options: z.looseObject({ operation: z.string().regex(/^[a-zA-Z]+$/) }),
});

function outputNames(path: string, options: z.infer<typeof jobFields>["options"]) {
  const { operation } = options;
  if (path.endsWith("/processImage")) return [(operation === "upscale" ? "realEsrgan" : operation) + ".png"];
  if (path.endsWith("/processAudio")) return operation === "separateVocals" ? ["voice.wav", "music.wav"] : ["dialogue.wav"];
  if (operation === "readSubtitles") return ["result.vtt"];
  return [operation === "portraitMatting" && options.outputMode === "transparent" ? "result.webm" : "result.mp4"];
}

export function registerModelJobs(app: Express, model: LocalModelClient) {
  const jobs = new Map<string, { controller: AbortController; finished: Promise<void> }>();
  app.post(["/api/localModels/processImage", "/api/localModels/processAudio", "/api/localModels/processVideo"], async (req, res) => {
    const input = jobFields.parse(req.body);
    const key = JSON.stringify([req.path, input.directory, input.requestId]);
    const active = jobs.get(key);
    if (input.cancel) {
      active?.controller.abort();
      await active?.finished;
      return res.json(success());
    }
    if (active) throw Object.assign(new Error("请求已在执行"), { status: 409 });
    const names = outputNames(req.path, input.options);
    const [root, folder, fileName, extra] = input.output.split("/");
    if (root !== "assets" || !z.uuid().safeParse(folder).success || fileName !== names[0] || extra) {
      throw Object.assign(new Error("模型输出路径无效"), { status: 400 });
    }
    const controller = new AbortController();
    const { signal } = controller;
    const finished = Promise.withResolvers<void>();
    jobs.set(key, { controller, finished: finished.promise });
    res.once("close", () => controller.abort());
    res.type("text/event-stream").flushHeaders();
    const send = (event: string, data: object) => {
      if (!res.destroyed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const progress = (completed: number, total: number) => send("progress", { completed, total });
    try {
      const directory = await workspaceDirectory(input.directory);
      const source = directory + "/" + input.source;
      const file = await withFileAccess([source], "read", () => getBrowserFile(source), signal);
      const process = req.path.endsWith("/processImage") ? processImage : req.path.endsWith("/processAudio") ? processAudio : processVideo;
      const output = await process(file, input.options, model, signal, progress);
      const results = Array.isArray(output) ? output : [output];
      if (results.length !== names.length) throw new Error("模型返回的结果文件数量不符");
      await withFileAccess(["workspace:" + directory], "write", async () => {
        for (const [index, result] of results.entries()) {
          const bytes = new Uint8Array(await result.arrayBuffer());
          signal.throwIfAborted();
          await writeAtomic(directory + "/assets/" + folder + "/" + names[index], bytes, { exclusive: true });
        }
      }, signal);
      send("done", {});
    } catch (cause) {
      send("error", { message: cause instanceof z.ZodError ? "模型参数无效" : cause instanceof Error ? cause.message : "素材处理失败" });
    } finally {
      jobs.delete(key);
      finished.resolve();
      res.end();
    }
  });
}
