import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

export default Router().post("/", validateFields({
  kind: z.enum(["node", "panel", "tool", "ext"]), id: z.string().min(1).max(96),
  expectedUserId: z.uuid().optional(),
}), async (req, res) => {
  const token = await u.pluginDB.issue(req, req.body.kind, req.body.id);
  res.set("Cache-Control", "no-store").json(success(token));
});
