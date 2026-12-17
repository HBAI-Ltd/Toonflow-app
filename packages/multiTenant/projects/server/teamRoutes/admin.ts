import { Router } from "express";
import { groupAdminSchema } from "../../groups";
import { listAdminGroups } from "../team";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router().get("/", async (req, res) => {
  const query = groupAdminSchema.parse(req.query);
  res.set("Cache-Control", "no-store").json(success(await listAdminGroups(req, query)));
});
