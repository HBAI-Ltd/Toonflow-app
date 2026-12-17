import { Router } from "express";
import { requireAdmin } from "@toonflow/multi-tenant-scaffold/host/control";
import { listSchema } from "@toonflow/multi-tenant-scaffold/host/utils/media/builtin";
import { getChannel } from "@toonflow/multi-tenant-scaffold/host/utils/channel";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

const inputSchema = listSchema;

export default Router().get("/", validateFields(inputSchema.shape, "query"), async (req, res) => {
  requireAdmin(req);
  const { kind } = inputSchema.parse(req.query);
  const controller = new AbortController();
  res.set("Cache-Control", "no-store");
  const abort = () => controller.abort();
  res.on("close", abort);
  try {
    const data = await getChannel().getVendors(kind, { signal: controller.signal });
    res.json(success(data));
  } finally { res.off("close", abort); }
});
