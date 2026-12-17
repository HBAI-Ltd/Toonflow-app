import { Router } from "express";
import { redeemSchema } from "../../../config";
import { redeemOwnCode } from "../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router().post("/", validateFields(redeemSchema.shape), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await redeemOwnCode(req, redeemSchema.parse(req.body).code)));
});
