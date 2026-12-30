import { Router } from "express";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";
import { paymentDriverNameSchema } from "../../../../config";
import { getPaymentDriverSource } from "../../../index";

export default Router().get("/", validateFields({ name: paymentDriverNameSchema }, "query"), async (req, res) => {
  const source = await getPaymentDriverSource(req, paymentDriverNameSchema.parse(req.query.name));
  res.set("Cache-Control", "no-store").json(success(source));
});
