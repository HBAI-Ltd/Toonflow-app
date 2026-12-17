import { Router } from "express";
import { driverSettingSchema } from "@/utils/multiTenant/startup";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

// 用填写的驱动配置连一次，返回目标库是不是空的；不保存。
export default Router().post("/", validateFields({ settings: driverSettingSchema }), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await u.databaseSettings.testDatabaseSettings(req, driverSettingSchema.parse(req.body.settings))));
});
