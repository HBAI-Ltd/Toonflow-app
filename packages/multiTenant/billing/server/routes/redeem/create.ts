import { Router } from "express";
import { redeemCodeCreateSchema } from "../../../config";
import { createRedeemCodes } from "../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router().post("/", validateFields(redeemCodeCreateSchema.shape), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await createRedeemCodes(req, redeemCodeCreateSchema.parse(req.body))));
});
