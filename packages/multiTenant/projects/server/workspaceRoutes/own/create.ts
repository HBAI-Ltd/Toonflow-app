import { Router } from "express";
import { projectNameSchema } from "../../../index";
import * as workspace from "../../workspace";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

// 新建项目：name 是想用的名称（页面传入当前语言的“未命名项目”），被占用时自动加编号；不传时用“未命名项目”。
export default Router().post("/", validateFields({ name: projectNameSchema.optional() }), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await workspace.createOwnProject(req, req.body.name)));
});
