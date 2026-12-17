import { Router } from "express";
import * as workspace from "../../workspace";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router().get("/", async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await workspace.listProjects(req)));
});
