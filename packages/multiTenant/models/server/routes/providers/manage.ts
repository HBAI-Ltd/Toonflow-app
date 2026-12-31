import { Router } from "express";
import { requireAdmin } from "@toonflow/multi-tenant-scaffold/host/control";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";
import { providerActionSchema } from "../../../config";
import { modelGateway } from "../../gateway";

export default Router().post("/", validateFields(providerActionSchema.shape), async (req, res) => {
  requireAdmin(req);
  const result = await modelGateway.manageProvider(providerActionSchema.parse(req.body));
  res.set("Cache-Control", "no-store").json(success(result));
});
