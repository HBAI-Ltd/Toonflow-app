import { Router } from "express";
import { storageLimitListSchema } from "../../../index";
import { listUserStorageLimits } from "../../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

// 后台“空间管理”列表里的“空间上限”一列：默认上限，以及这一页账号里单独设置过上限的（只读；账号编号较多，所以用 POST 提交）。
export default Router().post("/", validateFields(storageLimitListSchema.shape), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await listUserStorageLimits(req, req.body.userIds)));
});
