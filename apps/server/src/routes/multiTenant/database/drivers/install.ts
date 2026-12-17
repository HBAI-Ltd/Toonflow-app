import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const fields = {
  source: z.string().min(1).max(20 * 1024 * 1024),
  force: z.boolean().optional(),
};

// 安装一个数据库驱动（一个 TypeScript 文件的内容），文件名取驱动自己的名称；同名的外部驱动已存在时需要带 force 才覆盖。
export default Router().post("/", validateFields(fields), async (req, res) => {
  const input = z.object(fields).parse(req.body);
  res.set("Cache-Control", "no-store").json(success(await u.databaseSettings.installDatabaseDriver(req, input), "驱动已安装"));
});
