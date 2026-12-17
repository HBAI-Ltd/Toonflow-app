import { Router } from "express";
import { driverSettingSchema } from "@/utils/multiTenant/startup";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

// 迁移：在后台把全部数据复制到空的目标库，核对后把它写进启动配置，重新启动后生效。期间写操作暂停，进度随 /api/multiTenant/database/get 返回。
export default Router().post("/", validateFields({ settings: driverSettingSchema }), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await u.databaseSettings.startDatabaseMigration(req, driverSettingSchema.parse(req.body.settings))));
});
