import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const router = Router();

export default router.delete("/", validateFields({ name: z.string().min(1).max(255) }), async (req, res) => {
  u.mcpControl.assertAppRequest(req);
  u.assets.removeAssetRemote(req.body.name);
  res.json(success());
});
