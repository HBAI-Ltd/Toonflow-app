import { Router } from "express";
import { savePriceSchema } from "../../../config";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";
import { savePrice } from "../../index";

export default Router().put("/", validateFields(savePriceSchema.shape), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await savePrice(req, req.body)));
});
