import { Router } from "express";
import { projectIdSchema, projectNameSchema } from "../../../index";
import * as workspace from "../../workspace";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router().post("/", validateFields({ id: projectIdSchema, name: projectNameSchema }), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await workspace.renameProject(req, req.body.id, req.body.name)));
});
