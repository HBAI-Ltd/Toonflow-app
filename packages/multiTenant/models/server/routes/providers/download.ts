import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "@toonflow/multi-tenant-scaffold/host/control";
import { downloadSource } from "@toonflow/multi-tenant-scaffold/host/utils/media/builtin";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router().post("/", validateFields({ url: z.string().trim().min(1).max(16384) }), async (req, res) => {
  requireAdmin(req);
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.once("close", abort);
  try {
    const source = await downloadSource(req.body.url, controller.signal);
    res.set("Cache-Control", "no-store").json(success({ source }));
  } finally { res.off("close", abort); }
});
