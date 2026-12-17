import { Router } from "express";
import { redeemCodeDisableSchema } from "../../../config";
import { disableRedeemCodes } from "../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router().post("/", validateFields(redeemCodeDisableSchema.shape), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await disableRedeemCodes(req, redeemCodeDisableSchema.parse(req.body).ids)));
});
