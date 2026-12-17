import { Router } from "express";
import { storageInputSchema } from "@/utils/storage/config";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

// 迁移：在后台把现有文件复制到新的存储位置（不删除原位置的文件），完成后把设置换成新位置，重新启动后生效。进度随 /api/storage/get 返回。
export default Router().post("/", validateFields({ settings: storageInputSchema }), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await u.storageSettings.startStorageMigration(req, storageInputSchema.parse(req.body.settings))));
});
