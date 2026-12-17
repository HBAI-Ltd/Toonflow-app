import { Router } from "express";
import { maintenanceSchema } from "../../index";
import { setMaintenance } from "../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

// 管理员一键开启或结束创作端维护，并可写一段给成员看的说明。
export default Router().put("/", validateFields(maintenanceSchema.shape), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await setMaintenance(req, maintenanceSchema.parse(req.body))));
});
