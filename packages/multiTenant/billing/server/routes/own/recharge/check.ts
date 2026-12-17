import { Router } from "express";
import { z } from "zod";
import { checkOwnRechargeOrder } from "../../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

// 成员查自己的一笔充值订单：还没到账时向支付服务查单，已付款的随即到账。
export default Router().post("/", validateFields({ orderId: z.uuid() }), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await checkOwnRechargeOrder(req, req.body.orderId)));
});
