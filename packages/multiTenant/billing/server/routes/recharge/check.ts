import { Router } from "express";
import { z } from "zod";
import { checkAdminRechargeOrder } from "../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

// 只接受订单编号。付款结果由账务模块核实，管理员不能指定到账状态或金额。
export default Router().post("/", validateFields({ orderId: z.uuid() }), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await checkAdminRechargeOrder(req, req.body.orderId)));
});
