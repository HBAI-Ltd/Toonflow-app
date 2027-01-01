import { Router } from "express";
import { z } from "zod";
import { installPaymentDriver } from "../../../index";
import { paymentDriverNameSchema } from "../../../../config";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

const fields = {
  source: z.string().min(1).max(20 * 1024 * 1024),
  force: z.boolean().optional(),
  editing: z.strictObject({ name: paymentDriverNameSchema, digest: z.string().regex(/^[a-f0-9]{64}$/) }).optional(),
};

// 安装一个支付驱动（一个 TypeScript 文件的内容），文件名取驱动自己的名称；同名的驱动已存在时需要带 force 才覆盖。
export default Router().post("/", validateFields(fields), async (req, res) => {
  const input = z.object(fields).parse(req.body);
  res.set("Cache-Control", "no-store").json(success(await installPaymentDriver(req, input), "驱动已安装"));
});
