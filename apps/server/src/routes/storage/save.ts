import { Router } from "express";
import { storageInputSchema } from "@/utils/storage/config";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

// 保存只写本机启动配置，重新启动后才生效。驱动自己的配置项由驱动校验。
export default Router().put("/", validateFields({ settings: storageInputSchema }), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await u.storageSettings.saveStorageSettings(req, storageInputSchema.parse(req.body.settings))));
});
