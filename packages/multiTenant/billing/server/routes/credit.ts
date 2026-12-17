import { Router } from "express";
import { billingCreditSchema } from "../../config";
import { creditUserBalance } from "../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router().post("/", validateFields(billingCreditSchema.shape), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await creditUserBalance(req, billingCreditSchema.parse(req.body))));
});
