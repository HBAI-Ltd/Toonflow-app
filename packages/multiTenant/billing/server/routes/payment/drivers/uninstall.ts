import { Router } from "express";
import { paymentDriverNameSchema } from "../../../../config";
import { uninstallPaymentDriver } from "../../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

// 卸载支付驱动；启用中的、还有待支付订单的不能卸载。
export default Router().delete("/", validateFields({ name: paymentDriverNameSchema }), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await uninstallPaymentDriver(req, paymentDriverNameSchema.parse(req.body.name)), "驱动已卸载"));
});
