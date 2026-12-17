import { Router } from "express";
import { z } from "zod";
import { inspectModelProvider } from "../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router().post("/", validateFields({
  kind: z.enum(["text", "media"]), source: z.string().min(1).max(2 * 1024 * 1024),
  config: z.record(z.string(), z.json()), models: z.array(z.record(z.string(), z.json())).max(1000).optional(),
}), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await inspectModelProvider(req, req.body.kind, req.body.source, req.body.config, req.body.models)));
});
