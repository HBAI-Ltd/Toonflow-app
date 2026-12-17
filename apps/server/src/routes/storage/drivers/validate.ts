import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const fields = { source: z.string().min(1).max(20 * 1024 * 1024) };

// 静态检查一份驱动源码（语法、默认导出、引用），不执行、不安装。
export default Router().post("/", validateFields(fields), (req, res) => {
  res.set("Cache-Control", "no-store").json(success(u.storageSettings.validateStorageDriver(req, z.object(fields).parse(req.body).source)));
});
