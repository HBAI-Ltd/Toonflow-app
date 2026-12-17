import { Router } from "express";
import { marketOwnListSchema, listOwnWorks } from "../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

// 成员的“我的投稿”：本人投稿的状态与驳回或下架的原因，分页。
export default Router().get("/", (req, res, next) => validateFields(marketOwnListSchema.shape, "query")(req, res, next), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await listOwnWorks(req, marketOwnListSchema.parse(req.query))));
});
