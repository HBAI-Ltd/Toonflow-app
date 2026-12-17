import { Router } from "express";
import u from "@/utils";
import { success } from "@/lib/responseFormat";

// 文件存储设置：正在使用的、已保存的，以及是否要重新启动才生效。不返回访问密钥。
export default Router().get("/", async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await u.storageSettings.readStorageSettings(req)));
});
