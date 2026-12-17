import { Router } from "express";
import { readPayments } from "../../index";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

// 后台的支付方式：每个安装的支付驱动、是否启用和保存过的配置（不含密钥）。
export default Router().get("/", async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await readPayments(req)));
});
