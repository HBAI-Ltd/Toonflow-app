import { Router } from "express";
import { marketEditSchema, editMarketItem } from "../../index";
import { requireAdmin } from "@toonflow/multi-tenant-scaffold/host/control";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

// 管理员修改社区作品的名称、说明。
export default Router().post("/", (req, res, next) => validateFields(marketEditSchema.shape)(req, res, next), async (req, res) => {
  requireAdmin(req);
  res.set("Cache-Control", "no-store").json(success(await editMarketItem(marketEditSchema.parse(req.body))));
});
