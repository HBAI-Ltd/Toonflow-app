import { Router } from "express";
import type { RequestHandler } from "express";
import { paymentDriverNameSchema } from "../../../../config";
import { handlePaymentNotice } from "../../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";

const params = validateFields({ driver: paymentDriverNameSchema }, "params");
const notice: RequestHandler = async (req, res) => {
  const headers = Object.fromEntries(Object.entries(req.headers).map(([name, value]) => [name, Array.isArray(value) ? value.join(", ") : value ?? ""]));
  const query = req.originalUrl.includes("?") ? req.originalUrl.slice(req.originalUrl.indexOf("?") + 1) : "";
  const reply = await handlePaymentNotice(paymentDriverNameSchema.parse(req.params.driver), {
    method: req.method, query, headers, body: typeof req.body === "string" ? req.body : "",
  });
  res.set("Cache-Control", "no-store").status(reply.status);
  if (reply.contentType) res.type(reply.contentType);
  res.send(reply.body ?? "");
};

// 支付服务收款后的通知，地址的最后一段是下单时用的支付驱动。有的服务用 POST 发原文（微信支付、Stripe、PayPal），
// 有的用 GET 把参数放在网址里（易支付），驱动约定的通知只有这两种方法，所以只注册 GET 和 POST（与访问规则一致）：
// 其他方法即使带着管理员会话也进不到驱动。不要求登录，由驱动用原文验签（app.ts 给这个路径保留了请求体原文）；
// 回复的状态码与内容由驱动决定，重复通知只到账一次。
export default Router({ mergeParams: true }).get("/", params, notice).post("/", params, notice);
