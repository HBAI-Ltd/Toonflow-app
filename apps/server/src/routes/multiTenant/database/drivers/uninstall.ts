import { Router } from "express";
import { driverNameSchema } from "@/utils/multiTenant/startup";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

// 卸载界面安装的数据库驱动；内置驱动和正在使用的驱动不能卸载。
export default Router().delete("/", validateFields({ name: driverNameSchema }), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await u.databaseSettings.uninstallDatabaseDriver(req, driverNameSchema.parse(req.body.name)), "驱动已卸载"));
});
