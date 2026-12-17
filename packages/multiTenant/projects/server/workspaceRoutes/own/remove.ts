import { Router } from "express";
import { projectIdSchema } from "../../../index";
import * as workspace from "../../workspace";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

// 成员删除自己的项目：移入回收站，文件保留，管理员可以恢复。
export default Router().post("/", validateFields({ id: projectIdSchema }), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await workspace.removeOwnProject(req, req.body.id)));
});
