import { Router } from "express";
import { paymentSaveSchema } from "../../../config";
import { savePayment } from "../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

// 保存一种支付方式的配置并启用，或只切换启用状态；按版本号条件保存。
export default Router().put("/", validateFields(paymentSaveSchema.shape), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await savePayment(req, paymentSaveSchema.parse(req.body))));
});
