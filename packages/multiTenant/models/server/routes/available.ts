import { Router } from "express";
import { z } from "zod";
import { getAvailableModels, getPricingCatalog } from "../index";
import { modelRoutingRevisionSchema } from "../../config";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

const query = z.object({ purpose: z.enum(["providerAssistant", "providerManagement", "pricing"]).optional() });
const pricingQuery = z.object({
  expectedRevision: z.string().regex(/^(?:0|[1-9]\d{0,9})$/).transform(Number).pipe(modelRoutingRevisionSchema),
  refreshCloud: z.enum(["0", "1"]),
});

export default Router().get("/", validateFields(query.shape, "query"), async (req, res) => {
  const { purpose } = query.parse(req.query);
  res.set("Cache-Control", "no-store");
  if (purpose !== "pricing") {
    res.json(success(await getAvailableModels(req, purpose)));
    return;
  }
  const { expectedRevision, refreshCloud } = pricingQuery.parse(req.query);
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.once("close", abort);
  try {
    const catalog = await getPricingCatalog(req, expectedRevision, refreshCloud === "1", controller.signal);
    if (!res.destroyed) res.json(success(catalog));
  } finally { res.off("close", abort); }
});
