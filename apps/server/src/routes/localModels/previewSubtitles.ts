import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import u from "@/utils";

const frame = {
  directory: z.string().min(1).max(4096), source: z.string().min(1).max(4096),
  time: z.number().min(0).max(86400),
};
const area = {
  x: z.number().min(0).lt(100), y: z.number().min(0).lt(100),
  width: z.number().min(0.01).max(100), height: z.number().min(0.01).max(100),
};
const fields = z.union([z.strictObject({ ...frame, operation: z.literal("sourceFrame") }), z.strictObject({ ...frame, ...area })]);

export default Router().post("/", validateFields(frame), async (req, res) => {
  u.mcpControl.assertAppRequest(req);
  const input = fields.parse(req.body);
  const { directory, time } = input;
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.once("close", abort);
  try {
    const root = await u.workspace.resolveWorkspace(req, directory);
    const png = await u.withModelFile(req, root, controller.signal, (path, source, signal) => {
      if ("operation" in input) return u.previewSourceFrame(path, source, time, signal);
      const { x, y, width, height } = input;
      return u.previewSubtitleFrame(path, source, time, { x, y, width, height }, signal);
    });
    res.set("Cache-Control", "no-store");
    if (!png) { res.status(204).end(); return; }
    res.type("png").send(Buffer.from(png));
  } finally { res.off("close", abort); }
});
