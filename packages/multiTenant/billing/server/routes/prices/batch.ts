import { Router } from "express";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";
import { batchPriceSchema } from "../../../priceConfig";
import { saveBatch } from "../../index";

export default Router().put("/", validateFields(batchPriceSchema.shape), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await saveBatch(req, req.body)));
});
