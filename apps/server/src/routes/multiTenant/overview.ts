import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

// since 是统计“今日”的起点，由后台页面按管理员所在时区传入。
export default Router().get("/", validateFields({ since: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER) }, "query"), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await u.multiTenant.readOverview(req, Number(req.query.since))));
});
