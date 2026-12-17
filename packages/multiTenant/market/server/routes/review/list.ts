import { Router } from "express";
import { marketListSchema, listMarketForReview } from "../../index";
import { requireAdmin } from "@toonflow/multi-tenant-scaffold/host/control";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

// 管理员查看本站插件或社区作品：按状态筛选、按名称搜索、分页。
export default Router().get("/", (req, res, next) => validateFields(marketListSchema.shape, "query")(req, res, next), async (req, res) => {
  requireAdmin(req);
  res.set("Cache-Control", "no-store").json(success(await listMarketForReview(marketListSchema.parse(req.query))));
});
