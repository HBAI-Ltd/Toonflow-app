import { Router } from "express";
import { paymentTestSchema } from "../../../config";
import { testPayment } from "../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

// 测试连接：用填写的配置向支付服务查一笔不存在的订单，不保存。
export default Router().post("/", validateFields(paymentTestSchema.shape), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await testPayment(req, paymentTestSchema.parse(req.body))));
});
