import { Router } from "express";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

export default Router().get("/", async (req, res) => {
  const db = await u.pluginDB.access(req);
  res.set("Cache-Control", "no-store").json(success(await db.read()));
});
