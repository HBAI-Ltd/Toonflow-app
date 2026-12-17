import { Router } from "express";
import { marketWithdrawSchema, withdrawOwnWork } from "../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

// 成员撤回本人待审核的投稿：只改状态，记录和文件都留着。
export default Router().post("/", (req, res, next) => validateFields(marketWithdrawSchema.shape)(req, res, next), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await withdrawOwnWork(req, req.body.id)));
});
