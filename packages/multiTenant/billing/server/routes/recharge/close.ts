import { Router } from "express";
import { z } from "zod";
import { closeRechargeOrder } from "../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router().post("/", validateFields({ orderId: z.uuid() }), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await closeRechargeOrder(req, req.body.orderId)));
});
