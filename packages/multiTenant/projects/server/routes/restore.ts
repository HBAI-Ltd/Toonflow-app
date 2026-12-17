import { Router } from "express";
import { projectIdSchema } from "../../index";
import { restoreProject } from "../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router().post("/", validateFields({ id: projectIdSchema }), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await restoreProject(req, req.body.id)));
});
