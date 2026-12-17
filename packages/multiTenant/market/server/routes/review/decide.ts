import { Router } from "express";
import { marketReviewSchema, reviewMarketItem } from "../../index";
import { requireAdmin } from "@toonflow/multi-tenant-scaffold/host/control";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

// 管理员审核：通过（或重新上架）、驳回（或下架），驳回和下架都要写原因。
export default Router().post("/", (req, res, next) => validateFields(marketReviewSchema.shape)(req, res, next), async (req, res) => {
  requireAdmin(req);
  res.set("Cache-Control", "no-store").json(success(await reviewMarketItem(marketReviewSchema.parse(req.body))));
});
