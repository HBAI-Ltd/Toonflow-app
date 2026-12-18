import { Router } from "express";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

export default Router().get("/", async (_req, res) => {
  const models = await u.mediaGeneration.listMediaModels((type, reason) => res.set(`X-Toonflow-Empty-${type}`, reason));
  res.set("Cache-Control", "no-store").json(success(models));
});
