import { Router } from "express";
import { driverSettingSchema } from "@/utils/multiTenant/startup";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

// 只换连接：目标库里要已经有数据。保存只写本机启动配置，重新启动后才生效；驱动自己的配置项由驱动校验。
export default Router().put("/", validateFields({ settings: driverSettingSchema }), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await u.databaseSettings.saveDatabaseSettings(req, driverSettingSchema.parse(req.body.settings))));
});
