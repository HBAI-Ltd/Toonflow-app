import { Router } from "express";
import { rechargeOrderCreateSchema } from "../../../../config";
import { createOwnRechargeOrder } from "../../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router().post("/", validateFields(rechargeOrderCreateSchema.shape), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await createOwnRechargeOrder(req, rechargeOrderCreateSchema.parse(req.body))));
});
