import { Router } from "express";
import { requireAdmin } from "@toonflow/multi-tenant-scaffold/host/control";
import { sourceSchema, getSource } from "@toonflow/multi-tenant-scaffold/host/utils/media/builtin";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

const inputSchema = sourceSchema;

export default Router().get("/", validateFields(inputSchema.shape, "query"), async (req, res) => {
  requireAdmin(req);
  const { id, kind } = inputSchema.parse(req.query);
  const controller = new AbortController();
  res.set("Cache-Control", "no-store");
  const abort = () => controller.abort();
  res.on("close", abort);
  try {
    const data = await getSource(id, kind, controller.signal);
    res.json(success(data));
  } finally { res.off("close", abort); }
});
