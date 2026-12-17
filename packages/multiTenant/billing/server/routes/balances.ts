import { Router } from "express";
import { balanceListSchema } from "../../index";
import { listBalances } from "../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

// 后台“账户余额”列表里的余额几列：这一页账号的钱包（只读；账号编号较多，所以用 POST 提交）。
export default Router().post("/", validateFields(balanceListSchema.shape), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await listBalances(req, req.body.userIds)));
});
