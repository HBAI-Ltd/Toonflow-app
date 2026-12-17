import { Router } from "express";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

export default Router().post("/", validateFields(u.multiTenant.hostPreviewSchema.shape), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await u.multiTenant.previewHost(req, req.body)));
});
