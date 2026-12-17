import { Router } from "express";
import { driverSettingSchema } from "@/utils/storage/config";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

// 用填写的驱动配置试一次读和写，不保存。
export default Router().post("/", validateFields({ settings: driverSettingSchema }), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await u.storageSettings.testStorageSettings(req, driverSettingSchema.parse(req.body.settings))));
});
