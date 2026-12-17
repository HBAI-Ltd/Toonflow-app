import { Router } from "express";
import { readSourceMapping } from "../../index";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

export default Router().get("/", async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await readSourceMapping(req)));
});
