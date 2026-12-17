import { Router } from "express";
import { projectIdSchema } from "../../index";
import { purgeProject } from "../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

// 彻底删除回收站里的项目：文件与登记都会移除，不能恢复。
export default Router().post("/", validateFields({ id: projectIdSchema }), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await purgeProject(req, req.body.id)));
});
