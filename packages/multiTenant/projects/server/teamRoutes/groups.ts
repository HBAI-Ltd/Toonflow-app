import { Router } from "express";
import { groupSchema } from "../../groups";
import { listGroups, manageGroup } from "../team";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router()
  .get("/", async (req, res) => {
    res.set("Cache-Control", "no-store").json(success(await listGroups(req)));
  })
  .post("/", async (req, res) => {
    const command = groupSchema.parse(req.body);
    res.set("Cache-Control", "no-store").json(success(await manageGroup(req, command)));
  });
