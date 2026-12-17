import { Router } from "express";
import { groupMembersSchema } from "../../groups";
import { listAdminMembers } from "../team";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router().get("/", async (req, res) => {
  const query = groupMembersSchema.parse(req.query);
  res.set("Cache-Control", "no-store").json(success(await listAdminMembers(req, query)));
});
