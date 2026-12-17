import { Router } from "express";
import u from "@/utils";
import { success } from "@/lib/responseFormat";

// 数据库设置：可选的驱动、正在使用的、已保存的、是否要重新启动才生效，以及迁移进度。不返回密码。
export default Router().get("/", async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await u.databaseSettings.readDatabaseSettings(req)));
});
